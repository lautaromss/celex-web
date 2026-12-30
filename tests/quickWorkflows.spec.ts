import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { ApiProduct } from '../src/types/liveCatalog';
import { createMockCatalogPayload, mockAdminSession, mockCatalogApi } from './fixtures/catalogMock';

const PNG_FILE = 'public/assets/products/13-300x300.png';

async function expectNoAxeViolations(page: Page, contextLabel: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const summary = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.slice(0, 3).map((n) => ({
      target: n.target,
      failureSummary: n.failureSummary,
    })),
  }));
  expect(summary, `WCAG AA violations in ${contextLabel}`).toEqual([]);
}

function buildV1Fixtures() {
  const sample = createMockCatalogPayload();
  const node = (id: number, parent_id: number, slug: string, name: string) => ({
    id,
    parent_id,
    slug,
    name,
    sort_position: id,
    image_url: null,
  });
  const categories = [
    ...sample.categories.filter((c) => !c.parent_id),
    node(102, 10, 'familia-termometros', 'Termómetros'),
    node(103, 102, 'tipo-termometros-de-ambiente-y-ventana', 'De ambiente y ventana'),
    node(104, 102, 'tipo-termometros-para-refrigeracion', 'Para refrigeración'),
    node(15, 20, 'lupas', 'Lupas'),
    node(130, 15, 'tipo-lupas-cuentahilos', 'Cuentahílos'),
  ];
  const tags = [
    'analogicos',
    'digitales',
    'base-de-madera',
    'base-de-plastico',
    'con-luz-led',
    'interior',
  ].map((slug, i) => ({ id: i + 1, name: slug, slug }));
  const baseFirst = sample.products[0]!;
  const secondImgUrl = sample.products[1]!.images[0]!.url;
  const products: ApiProduct[] = [
    {
      ...baseFirst,
      published: true,
      featured: true,
      category_ids: [103],
      tag_ids: [1, 3, 6],
      images: [
        { ...baseFirst.images[0]!, sort_position: 0, is_primary: true },
        {
          id: 901,
          product_id: baseFirst.id,
          url: secondImgUrl,
          is_primary: false,
          sort_position: 1,
          name: 'Lateral',
          alt_text: 'Vista lateral',
        },
      ],
    },
    ...sample.products.slice(1).map((p, idx) => ({
      ...p,
      category_ids: [idx < 2 ? 103 : 130],
      tag_ids: [] as number[],
    })),
  ];
  return { categories, tags, products };
}

test.describe('Quick product workflows', () => {
  test('inline Publish/Draft and Featured toggles send minimal PATCH, update UI/KPI/live links, and handle errors on desktop', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const { products } = createMockCatalogPayload();
    const state = products.map((p) => ({ ...p }));
    const patches: { id: number; body: Record<string, unknown> }[] = [];
    let failNextPatch = false;
    let delayPatchMs = 0;

    await mockCatalogApi(page, { products: state });
    await mockAdminSession(page);

    await page.route('**/api/products/*', async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      if (delayPatchMs) {
        await new Promise((resolve) => setTimeout(resolve, delayPatchMs));
      }
      const id = Number(new URL(route.request().url()).pathname.split('/').pop());
      const body = route.request().postDataJSON() as Record<string, unknown>;
      patches.push({ id, body });
      if (failNextPatch) {
        failNextPatch = false;
        return route.fulfill({ status: 500, json: { error: 'Internal Server Error' } });
      }
      const target = state.find((item) => item.id === id);
      if (target) Object.assign(target, body);
      return route.fulfill({ json: target ?? {} });
    });

    await page.goto('/admin.html', { waitUntil: 'networkidle' });
    await expect(page.locator('#kpiSplit')).toHaveText('6 publicados · 0 borradores · 3 destacados');

    const row1 = page.locator('#productsTableBody tr[data-order-id="1"]');
    const pubBtn1 = row1.locator('[data-toggle-published="1"]');
    const featBtn1 = row1.locator('[data-toggle-featured="1"]');

    await expect(pubBtn1).toHaveAttribute('aria-pressed', 'true');
    await expect(pubBtn1).toContainText('Publicado');
    await expect(featBtn1).toHaveAttribute('aria-pressed', 'true');
    await expect(featBtn1).toHaveClass(/featured-label/);
    await expect(row1.locator('a.prod-live-link')).toBeVisible();

    // 1. Unpublish product 1 (with slight delay to verify in-flight disabled state)
    delayPatchMs = 150;
    const unpubClick = pubBtn1.click();
    await expect(pubBtn1).toBeDisabled();
    await unpubClick;
    delayPatchMs = 0;

    await expect(page.locator('#toast')).toContainText('Movido a borrador');
    await expect(page.locator('#kpiSplit')).toHaveText('5 publicados · 1 borradores · 3 destacados');
    await expect(row1.locator('[data-toggle-published="1"]')).toHaveAttribute('aria-pressed', 'false');
    await expect(row1.locator('[data-toggle-published="1"]')).toHaveClass(/draft-label/);
    await expect(row1.locator('[data-toggle-published="1"]')).toContainText('Borrador');
    await expect(row1.locator('a.prod-live-link')).toHaveCount(0);
    expect(patches[0]).toEqual({ id: 1, body: { published: false } });

    // 2. Re-publish product 1
    await row1.locator('[data-toggle-published="1"]').click();
    await expect(page.locator('#toast')).toContainText('Producto publicado');
    await expect(page.locator('#kpiSplit')).toHaveText('6 publicados · 0 borradores · 3 destacados');
    await expect(row1.locator('[data-toggle-published="1"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(row1.locator('a.prod-live-link')).toBeVisible();
    expect(patches[1]).toEqual({ id: 1, body: { published: true } });

    // 3. Unfeature product 1
    await row1.locator('[data-toggle-featured="1"]').click();
    await expect(page.locator('#toast')).toContainText('Quitado de destacados');
    await expect(page.locator('#kpiSplit')).toHaveText('6 publicados · 0 borradores · 2 destacados');
    await expect(row1.locator('[data-toggle-featured="1"]')).toHaveAttribute('aria-pressed', 'false');
    await expect(row1.locator('.featured-label')).toHaveCount(0);
    expect(patches[2]).toEqual({ id: 1, body: { featured: false } });

    // 4. Feature product 3
    const row3 = page.locator('#productsTableBody tr[data-order-id="3"]');
    await row3.locator('[data-toggle-featured="3"]').click();
    await expect(page.locator('#toast')).toContainText('Producto destacado');
    await expect(page.locator('#kpiSplit')).toHaveText('6 publicados · 0 borradores · 3 destacados');
    await expect(row3.locator('[data-toggle-featured="3"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(row3.locator('.featured-label')).toContainText('Destacado');
    expect(patches[3]).toEqual({ id: 3, body: { featured: true } });

    // 5. Failed PATCH shows error toast, re-enables button, and keeps previous state
    failNextPatch = true;
    await row3.locator('[data-toggle-featured="3"]').click();
    await expect(page.locator('#toast')).toContainText('No se pudo actualizar');
    await expect(row3.locator('[data-toggle-featured="3"]')).toBeEnabled();
    await expect(row3.locator('[data-toggle-featured="3"]')).toHaveAttribute('aria-pressed', 'true');
  });

  test('inline Publish/Draft and Featured toggles work on mobile cards (390px) with zero overflow and WCAG AA compliance', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { products } = createMockCatalogPayload();
    const state = products.map((p) => ({ ...p }));
    const patches: { id: number; body: Record<string, unknown> }[] = [];

    await mockCatalogApi(page, { products: state });
    await mockAdminSession(page);

    await page.route('**/api/products/*', async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      const id = Number(new URL(route.request().url()).pathname.split('/').pop());
      const body = route.request().postDataJSON() as Record<string, unknown>;
      patches.push({ id, body });
      const target = state.find((item) => item.id === id);
      if (target) Object.assign(target, body);
      return route.fulfill({ json: target ?? {} });
    });

    await page.goto('/admin.html', { waitUntil: 'networkidle' });

    const card1 = page.locator('#mobileProductsList .m-prod-card[data-order-id="1"]');
    await expect(card1.locator('[data-toggle-published="1"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(card1.locator('[data-toggle-featured="1"]')).toHaveAttribute('aria-pressed', 'true');

    // Toggle to Draft on mobile
    await card1.locator('[data-toggle-published="1"]').click();
    await expect(page.locator('#toast')).toContainText('Movido a borrador');
    await expect(card1.locator('[data-toggle-published="1"]')).toHaveAttribute('aria-pressed', 'false');
    await expect(card1.locator('.draft-label')).toContainText('Borrador');
    await expect(card1.locator('a.prod-live-link')).toHaveCount(0);

    // Toggle Featured on card 3 on mobile
    const card3 = page.locator('#mobileProductsList .m-prod-card[data-order-id="3"]');
    await card3.locator('[data-toggle-featured="3"]').click();
    await expect(page.locator('#toast')).toContainText('Producto destacado');
    await expect(card3.locator('[data-toggle-featured="3"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(card3.locator('.featured-label')).toContainText('Destacado');

    expect(patches).toEqual([
      { id: 1, body: { published: false } },
      { id: 3, body: { featured: true } },
    ]);

    const mobileLayout = await page.evaluate(() => {
      const overflowPx = Math.round(
        document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      const clipped: string[] = [];
      document.querySelectorAll('#mobileProductsList .m-prod-card').forEach((card) => {
        const cardRect = card.getBoundingClientRect();
        card.querySelectorAll('a, button').forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.right > cardRect.right + 1 || r.left < cardRect.left - 1) {
            clipped.push((el.textContent || '').trim());
          }
        });
      });
      return { overflowPx, clipped };
    });

    expect(mobileLayout.overflowPx).toBeLessThanOrEqual(1);
    expect(mobileLayout.clipped).toEqual([]);
    await expectNoAxeViolations(page, 'mobile products list with inline toggles and Duplicar');
  });

  test('Duplicate Product opens Create drawer as draft with cleared SKU, auto-synced slug, copied V1 taxonomy/tags/images, and POSTs cleanly without re-uploading', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const { categories, tags, products } = buildV1Fixtures();
    const state = products.map((p) => ({ ...p, images: p.images.map((img) => ({ ...img })) }));
    let imageUploads = 0;
    const createdPayloads: Record<string, unknown>[] = [];

    await mockCatalogApi(page, { products: state });
    await page.route('**/api/categories?**', (route) => route.fulfill({ json: categories }));
    await page.route('**/api/tags?**', (route) => route.fulfill({ json: tags }));
    await mockAdminSession(page);

    await page.route('**/api/images', (route) => {
      imageUploads++;
      return route.fulfill({ status: 201, json: { url: 'https://example.com/unexpected.png' } });
    });

    await page.route('**/api/products', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const body = route.request().postDataJSON() as Record<string, unknown>;
      createdPayloads.push(body);
      const created: ApiProduct = {
        id: 999,
        sort_position: 99,
        legacy_id: null,
        type: 'simple',
        name: String(body.name ?? ''),
        slug: String(body.slug ?? ''),
        description: (body.description as string | null) ?? null,
        characteristics: (body.characteristics as string | null) ?? null,
        published: Boolean(body.published),
        featured: Boolean(body.featured),
        brand_id: (body.brand_id as number | null) ?? null,
        sku: (body.sku as string | null) ?? null,
        category_ids: (body.category_ids as number[]) ?? [],
        tag_ids: (body.tag_ids as number[]) ?? [],
        industry_ids: (body.industry_ids as number[]) ?? [],
        images: ((body.images as ApiProduct['images']) ?? []).map((img, i) => ({
          ...img,
          id: 500 + i,
          product_id: 999,
        })),
      };
      state.unshift(created);
      return route.fulfill({ status: 201, json: created });
    });

    await page.goto('/admin.html', { waitUntil: 'networkidle' });

    await page.locator('#productsTableBody [data-dup-prod="1"]').click();
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);

    // Header and pre-populated draft state
    await expect(page.locator('#drawerKicker')).toHaveText('Duplicando · TFA 30.3039.IT');
    await expect(page.locator('#drawerHeading')).toHaveText('Duplicar Producto');
    await expect(page.locator('#pName')).toHaveValue('KlimaLogg Pro Termohigrómetro Datalogger (copia)');
    await expect(page.locator('#pSlug')).toHaveValue('klimalogg-pro-termohigrometro-datalogger-copia');
    await expect(page.locator('#pSku')).toHaveValue('');
    await expect(page.locator('#pPublished')).not.toBeChecked();
    await expect(page.locator('#pFeatured')).not.toBeChecked();
    await expect(page.locator('#pBrand')).toHaveValue('1');
    await expect(page.locator('#pDescription')).toHaveValue(state[0]!.description!);
    await expect(page.locator('#pCharacteristics')).toHaveValue(String(state[0]!.characteristics));
    await expect(page.locator('#pLiveLink')).toBeHidden();
    await expect(page.locator('#pDraftHint')).toBeHidden();

    // V1 taxonomy & scoped filters copied
    await expect(page.locator('#pFamily')).toHaveValue('102');
    await expect(page.locator('#pLeaf')).toHaveValue('103');
    await expect(page.locator('#pFilter-lectura')).toHaveValue('1');
    await expect(page.locator('#pFilter-base')).toHaveValue('3');

    // Industries copied (100 and 102)
    await expect(page.locator('#pIndustriesGrid input[value="100"]')).toBeChecked();
    await expect(page.locator('#pIndustriesGrid input[value="102"]')).toBeChecked();
    await expect(page.locator('#pIndustriesGrid input[value="101"]')).not.toBeChecked();

    // Copied images present with preserved alt_text and primary selection
    await expect(page.locator('#imageGallery .gallery-item')).toHaveCount(2);
    await expect(page.locator('[data-index="0"] input[type="radio"]')).toBeChecked();
    await expect(page.locator('[data-index="0"] .gallery-alt-input')).toHaveValue('KlimaLogg Pro TFA');
    await expect(page.locator('[data-index="1"] .gallery-alt-input')).toHaveValue('Vista lateral');
    await expect(page.locator('#undoImgBtn')).toBeHidden();

    // Typing a new name auto-syncs slug cleanly
    await page.fill('#pName', 'KlimaLogg Pro Versión 2');
    await expect(page.locator('#pSlug')).toHaveValue('klimalogg-pro-version-2');

    // Edit alt_text on second copied image, then test Undo restores source images while keeping seed mode
    await page.locator('[data-index="1"] .gallery-alt-input').fill('Temporal');
    await expect(page.locator('#undoImgBtn')).toBeVisible();
    await page.click('#undoImgBtn');
    await expect(page.locator('[data-index="1"] .gallery-alt-input')).toHaveValue('Vista lateral');
    await expect(page.locator('#undoImgBtn')).toBeHidden();

    // Update alt_text on second image before submitting
    await page.locator('[data-index="1"] .gallery-alt-input').fill('Vista lateral v2');

    await page.click('#saveProductBtn');
    await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);
    await expect(page.locator('#toast')).toContainText('Producto creado');

    expect(imageUploads).toBe(0);
    expect(createdPayloads).toHaveLength(1);
    expect(createdPayloads[0]).toMatchObject({
      type: 'simple',
      name: 'KlimaLogg Pro Versión 2',
      slug: 'klimalogg-pro-version-2',
      sku: null,
      published: false,
      featured: false,
      brand_id: 1,
      category_ids: [103],
      tag_ids: [1, 3, 6],
      industry_ids: [100, 102],
      images: [
        {
          url: state[1]!.images[0]!.url,
          sort_position: 0,
          is_primary: true,
          name: 'KlimaLogg Pro',
          alt_text: 'KlimaLogg Pro TFA',
        },
        {
          url: state[1]!.images[1]!.url,
          sort_position: 1,
          is_primary: false,
          name: 'Lateral',
          alt_text: 'Vista lateral v2',
        },
      ],
    });
  });

  test('editing gallery alt_text preserves focus while typing, tracks dirty/Undo state, and sends updated or null alt_text on PATCH', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const { products } = createMockCatalogPayload();
    const product = products[0]!;
    product.images.push({
      id: 910,
      product_id: product.id,
      url: products[1]!.images[0]!.url,
      is_primary: false,
      sort_position: 1,
      name: 'Secundaria',
      alt_text: 'Vista lateral original',
    });

    await mockCatalogApi(page, { products });
    await mockAdminSession(page);

    const uploadedUrl = 'https://example.com/products/uploaded-alt.png';
    await page.route(uploadedUrl, (route) => route.fulfill({ path: PNG_FILE }));
    await page.route('**/api/images', (route) =>
      route.fulfill({ status: 201, json: { url: uploadedUrl } }),
    );

    const patches: Record<string, unknown>[] = [];
    await page.route('**/api/products/' + product.id, (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      const body = route.request().postDataJSON() as Record<string, unknown>;
      patches.push(body);
      if (Array.isArray(body.images)) {
        product.images = (body.images as ApiProduct['images']).map((img, i) => ({
          ...img,
          id: 700 + i,
          product_id: product.id,
        }));
      }
      return route.fulfill({ json: product });
    });

    await page.goto('/admin.html', { waitUntil: 'networkidle' });
    await page.locator('#productsTableBody [data-edit-prod="1"]').click();
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);

    const alt1 = page.locator('[data-index="0"] .gallery-alt-input');
    const alt2 = page.locator('[data-index="1"] .gallery-alt-input');
    await expect(alt1).toHaveValue('KlimaLogg Pro TFA');
    await expect(alt2).toHaveValue('Vista lateral original');
    await expect(page.locator('#undoImgBtn')).toBeHidden();

    // Type sequentially into alt1 — input must stay focused (no <ol> re-render)
    await alt1.click();
    await alt1.pressSequentially(' Pro');
    await expect(alt1).toBeFocused();
    await expect(alt1).toHaveValue('KlimaLogg Pro TFA Pro');
    await expect(page.locator('#undoImgBtn')).toBeVisible();

    // Verify dirty state triggers unsaved-changes confirmation when attempting to close
    let confirmShown = false;
    page.once('dialog', async (dialog) => {
      confirmShown = true;
      await dialog.dismiss();
    });
    await page.click('#cancelDrawerBtn');
    expect(confirmShown).toBe(true);
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);

    // Clicking Undo restores original alt_text and clears dirty state
    await page.click('#undoImgBtn');
    await expect(alt1).toHaveValue('KlimaLogg Pro TFA');
    await expect(page.locator('#undoImgBtn')).toBeHidden();

    // Edit alt1, clear alt2 to whitespace (should become null), and add a new image with custom alt_text
    await alt1.fill('  Sensor KlimaLogg frontal  ');
    await alt2.fill('   ');
    await page.setInputFiles('#pImageFile', PNG_FILE);
    const alt3 = page.locator('[data-index="2"] .gallery-alt-input');
    await expect(alt3).toHaveValue('');
    await alt3.click();
    await alt3.pressSequentially('Detalle puerto USB');
    await expect(alt3).toBeFocused();

    // Axe WCAG AA check with gallery alt inputs open
    await expectNoAxeViolations(page, 'product drawer with gallery alt_text inputs');

    await page.click('#saveProductBtn');
    await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);

    expect(patches).toHaveLength(1);
    expect(patches[0]).toEqual({
      images: [
        {
          url: product.images[0]!.url,
          sort_position: 0,
          is_primary: true,
          name: 'KlimaLogg Pro',
          alt_text: 'Sensor KlimaLogg frontal',
        },
        {
          url: product.images[1]!.url,
          sort_position: 1,
          is_primary: false,
          name: 'Secundaria',
          alt_text: null,
        },
        {
          url: uploadedUrl,
          sort_position: 2,
          is_primary: false,
          name: null,
          alt_text: 'Detalle puerto USB',
        },
      ],
    });
  });

  test('desktop (960px & 1280px) and mobile drawer (390px) have no horizontal overflow or clipped buttons and pass Axe WCAG AA', async ({
    page,
  }) => {
    const { products } = createMockCatalogPayload();
    await mockCatalogApi(page, { products });
    await mockAdminSession(page);

    for (const width of [960, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/admin.html', { waitUntil: 'networkidle' });

      const desktopLayout = await page.evaluate(() => {
        const overflowPx = Math.round(
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        const clipped: string[] = [];
        document.querySelectorAll('#productsTableBody td:last-child').forEach((cell) => {
          const cellRect = cell.getBoundingClientRect();
          cell.querySelectorAll('a, button').forEach((btn) => {
            const r = btn.getBoundingClientRect();
            if (r.right > cellRect.right + 1 || r.left < cellRect.left - 1) {
              clipped.push((btn.textContent || '').trim());
            }
          });
        });
        return { overflowPx, clipped };
      });

      expect(desktopLayout.overflowPx, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(1);
      expect(desktopLayout.clipped, `clipped action buttons at ${width}px`).toEqual([]);
    }

    await expectNoAxeViolations(page, 'desktop admin table with inline toggles and Duplicar');

    // Mobile 390px open duplicate drawer with gallery alt_text input
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#mobileProductsList [data-dup-prod="1"]').click();
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
    await expect(page.locator('[data-index="0"] .gallery-alt-input')).toBeVisible();

    const drawerOverflow = await page.evaluate(() => {
      const drawer = document.querySelector('.drawer-body') as HTMLElement | null;
      return {
        pageOverflow: Math.round(
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
        drawerOverflow: drawer
          ? Math.round(drawer.scrollWidth - drawer.clientWidth)
          : 0,
      };
    });
    expect(drawerOverflow.pageOverflow).toBeLessThanOrEqual(1);
    expect(drawerOverflow.drawerOverflow).toBeLessThanOrEqual(1);
    await expectNoAxeViolations(page, 'mobile duplicate product drawer at 390px');
  });
});
