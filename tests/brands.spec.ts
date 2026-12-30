import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { ApiBrand, ApiProduct } from '../src/types/liveCatalog';
import { createMockCatalogPayload, mockAdminSession } from './fixtures/catalogMock';

const logoFile = 'public/assets/products/13-300x300.png';
const altLogoFile = 'public/assets/products/galileo-lupa-led.jpg';

interface StatefulCatalog {
  brands: ApiBrand[];
  products: ApiProduct[];
  nextBrandId: number;
  logoUploads: number;
  patchPayloads: Record<string, unknown>[];
}

async function setupStatefulBrandsApi(
  page: Page,
  overrides?: {
    failUploadStatus?: number;
    failCreateOnce?: boolean;
  },
): Promise<StatefulCatalog> {
  const payload = createMockCatalogPayload();
  const baseUrl = `http://127.0.0.1:${process.env.PW_PORT || 4179}`;
  payload.brands[0] = {
    ...payload.brands[0]!,
    description: 'Instrumentos meteorológicos de precisión fabricados en Alemania.',
    website_url: 'https://www.tfa-dostmann.de/en/',
    image_url: `${baseUrl}/assets/products/13-300x300.png`,
  };
  payload.brands[1] = {
    ...payload.brands[1]!,
    description: 'Equipos digitales industriales.',
    website_url: 'javascript:alert(1)',
    image_url: null,
  };

  const state: StatefulCatalog = {
    brands: payload.brands,
    products: payload.products,
    nextBrandId: 100,
    logoUploads: 0,
    patchPayloads: [],
  };
  let createFailedOnce = false;

  await mockAdminSession(page);

  await page.route('**/api/images/brands', async (route) => {
    state.logoUploads++;
    if (overrides?.failUploadStatus) {
      return route.fulfill({
        status: overrides.failUploadStatus,
        json: { error: 'Upload failed' },
      });
    }
    const contentType = route.request().headers()['content-type'];
    expect(['image/png', 'image/jpeg', 'image/webp']).toContain(contentType);
    const uploadedUrl =
      contentType === 'image/jpeg'
        ? `${baseUrl}/assets/products/galileo-lupa-led.jpg`
        : `${baseUrl}/assets/products/30.3039.IT_-1-300x300.png`;
    return route.fulfill({ status: 201, json: { url: uploadedUrl } });
  });

  await page.route('**/api/products*', (route) =>
    route.fulfill({ status: 200, json: state.products }),
  );
  await page.route('**/api/categories*', (route) =>
    route.fulfill({ status: 200, json: payload.categories }),
  );
  await page.route('**/api/industries*', (route) =>
    route.fulfill({ status: 200, json: payload.industries }),
  );
  await page.route('**/api/tags*', (route) => route.fulfill({ status: 200, json: [] }));

  await page.route(/\/api\/brands(\/\d+)?(\?.*)?$/, async (route) => {
    const req = route.request();
    const method = req.method();
    const url = new URL(req.url());
    const match = url.pathname.match(/\/api\/brands\/(\d+)$/);

    if (method === 'GET') {
      const sorted = [...state.brands].sort((a, b) => a.name.localeCompare(b.name));
      return route.fulfill({ status: 200, json: sorted });
    }
    if (method === 'POST') {
      if (overrides?.failCreateOnce && !createFailedOnce) {
        createFailedOnce = true;
        return route.fulfill({ status: 409, json: { error: 'Duplicate' } });
      }
      const body = req.postDataJSON() as Omit<ApiBrand, 'id'>;
      const created: ApiBrand = {
        id: state.nextBrandId++,
        name: body.name,
        slug: body.slug,
        description: body.description ?? null,
        website_url: body.website_url ?? null,
        image_url: body.image_url ?? null,
      };
      state.brands.push(created);
      return route.fulfill({ status: 201, json: created });
    }
    if (method === 'PATCH' && match) {
      const id = Number(match[1]);
      const brand = state.brands.find((b) => b.id === id);
      if (!brand) return route.fulfill({ status: 404, json: { error: 'Not found' } });
      const body = req.postDataJSON() as Record<string, unknown>;
      state.patchPayloads.push(body);
      Object.assign(brand, body);
      return route.fulfill({ status: 200, json: brand });
    }
    if (method === 'DELETE' && match) {
      const id = Number(match[1]);
      state.brands = state.brands.filter((b) => b.id !== id);
      for (const product of state.products) {
        if (product.brand_id === id) product.brand_id = null;
      }
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fulfill({ status: 404, json: { error: 'Not found' } });
  });

  return state;
}

test.describe('Admin brand management', () => {
  test('lists brands with logos, fallback badge, safe website links, product counts, and passes Axe', async ({
    page,
  }) => {
    await setupStatefulBrandsApi(page);
    await page.goto('/admin.html');

    await expect(page.locator('#navCountBrands')).toHaveText('5');
    await expect(page.locator('#kpiBrands')).toHaveText('5');

    await page.locator('button[data-view="brands"]').click();
    await expect(page.locator('#view-brands')).toBeVisible();
    await expect(page.locator('#topbarKicker')).toContainText('04 / Catálogo · Marcas');
    await expect(page.locator('#topbarTitle')).toHaveText('Gestión de Marcas');
    await expect(page.locator('#brandsTotalBadge')).toHaveText('5 marcas');

    const tfaRow = page.locator('.brand-row[data-brand-id="1"]');
    await expect(tfaRow.locator('.brand-logo-box img')).toBeVisible();
    await expect(tfaRow).toContainText('TFA Germany');
    await expect(tfaRow).toContainText('tfa-germany');
    await expect(tfaRow).toContainText('2 productos');
    await expect(tfaRow).toContainText('Instrumentos meteorológicos de precisión');
    const siteLink = tfaRow.locator('.brand-site-link');
    await expect(siteLink).toHaveAttribute('href', 'https://www.tfa-dostmann.de/en/');
    await expect(siteLink).toHaveAttribute('rel', 'noopener noreferrer');

    // Unsafe javascript: URL is never rendered as an anchor, and missing logo shows fallback badge
    const luftRow = page.locator('.brand-row[data-brand-id="2"]');
    await expect(luftRow.locator('.brand-no-logo')).toHaveText('Sin logo');
    await expect(luftRow.locator('.brand-site-link')).toHaveCount(0);
    await expect(luftRow).toContainText('1 producto');

    const axeResults = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axeResults.violations).toEqual([]);
  });

  test('creates a brand with logo upload on save, retries without double-uploading, and refreshes dropdowns/KPIs', async ({
    page,
  }) => {
    const state = await setupStatefulBrandsApi(page, { failCreateOnce: true });
    await page.goto('/admin.html');
    await page.locator('button[data-view="brands"]').click();

    await page.click('#newBrandBtn');
    const dialog = page.getByRole('dialog', { name: 'Agregar marca al catálogo' });
    await expect(dialog).toBeVisible();
    await expect(page.locator('#brandName')).toBeFocused();

    // Axe check while brand modal is open
    const modalAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(modalAxe.violations).toEqual([]);

    // Reject unsupported file type
    await page.locator('#brandLogoFile').setInputFiles({
      name: 'vector.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg/>'),
    });
    await expect(page.locator('#brandLogoStatus')).toContainText('JPG, PNG ni WebP');

    // Preview locally without uploading, and cancel without calling upload endpoint
    await page.locator('#brandLogoFile').setInputFiles(logoFile);
    await expect(page.locator('#brandLogoPreview')).toHaveAttribute('src', /^blob:/);
    page.once('dialog', (dialog) => dialog.accept());
    await page.click('#cancelBrandModalBtn');
    await expect(page.locator('#brandModalBackdrop')).toBeHidden();
    expect(state.logoUploads).toBe(0);

    // Reopen, fill fields + logo, submit (first attempt returns 409, second succeeds without re-uploading)
    await page.click('#newBrandBtn');
    await page.fill('#brandName', 'Testo Argentina');
    await page.fill('#brandWebsite', 'https://testo.com/es-AR');
    await page.fill('#brandDescription', 'Instrumentos de medición térmica y ambiental.');
    await page.locator('#brandLogoFile').setInputFiles(logoFile);
    await expect(page.locator('#brandLogoPreview')).toHaveAttribute('src', /^blob:/);

    await page.click('#saveBrandBtn');
    await expect(page.locator('#brandFormError')).toContainText('Ya existe');
    expect(state.logoUploads).toBe(1);

    await page.click('#saveBrandBtn');
    await expect(page.locator('#brandModalBackdrop')).toBeHidden();
    expect(state.logoUploads).toBe(1);

    // Verify list, counters, and product filter/form dropdowns updated immediately
    await expect(page.locator('#navCountBrands')).toHaveText('6');
    await expect(page.locator('#kpiBrands')).toHaveText('6');
    await expect(page.locator('#brandsTotalBadge')).toHaveText('6 marcas');
    await expect(page.locator('#brandsManageList')).toContainText('Testo Argentina');
    await expect(page.locator('#brandsManageList')).toContainText('testo-argentina');
    await expect(page.locator('#brandsManageList')).toContainText('0 productos');
    await expect(page.locator('#fBrand')).toContainText('Testo Argentina');
    await expect(page.locator('#pBrand')).toContainText('Testo Argentina');
    await expect(page.locator('#toast')).toContainText('Marca creada');
  });

  test('blocks brand save and preserves preview if logo upload fails', async ({ page }) => {
    const state = await setupStatefulBrandsApi(page, { failUploadStatus: 503 });
    await page.goto('/admin.html');
    await page.locator('button[data-view="brands"]').click();

    await page.click('#newBrandBtn');
    await page.fill('#brandName', 'Marca Sin Subida');
    await page.locator('#brandLogoFile').setInputFiles(logoFile);
    await page.click('#saveBrandBtn');

    await expect(page.locator('#brandFormError')).toContainText('No se pudo subir');
    await expect(page.locator('#brandLogoPreview')).toHaveAttribute('src', /^blob:/);
    await expect(page.locator('#brandModalBackdrop')).toBeVisible();
    expect(state.brands).toHaveLength(5);
  });

  test('edits brand fields, replaces logo, and removes logo with minimal PATCHes', async ({
    page,
  }) => {
    const state = await setupStatefulBrandsApi(page);
    await page.goto('/admin.html');
    await page.locator('button[data-view="brands"]').click();

    // Edit brand 1: update name, website, description, and replace logo
    await page.locator('.brand-row[data-brand-id="1"] [data-edit-brand="1"]').click();
    await expect(page.locator('#brandName')).toHaveValue('TFA Germany');
    await expect(page.locator('#brandWebsite')).toHaveValue('https://www.tfa-dostmann.de/en/');
    await expect(page.locator('#brandLogoPreview')).toBeVisible();

    await page.fill('#brandName', 'TFA Dostmann');
    await page.fill('#brandWebsite', 'https://tfa-dostmann.de');
    await page.fill('#brandDescription', 'Nueva descripción técnica.');
    await page.locator('#brandLogoFile').setInputFiles({
      name: 'nuevo-logo.jpg',
      mimeType: 'image/jpeg',
      buffer: readFileSync(altLogoFile),
    });
    await page.click('#saveBrandBtn');

    await expect(page.locator('#brandModalBackdrop')).toBeHidden();
    expect(state.logoUploads).toBe(1);
    expect(state.patchPayloads[0]).toMatchObject({
      name: 'TFA Dostmann',
      website_url: 'https://tfa-dostmann.de/',
      description: 'Nueva descripción técnica.',
      image_url: expect.stringContaining('galileo-lupa-led.jpg'),
    });
    await expect(page.locator('.brand-row[data-brand-id="1"]')).toContainText('TFA Dostmann');

    // Edit again and remove logo
    await page.locator('.brand-row[data-brand-id="1"] [data-edit-brand="1"]').click();
    await page.click('#removeBrandLogoBtn');
    await expect(page.locator('#brandLogoPreviewWrap')).toBeHidden();
    await page.click('#saveBrandBtn');

    await expect(page.locator('#brandModalBackdrop')).toBeHidden();
    expect(state.patchPayloads[1]).toEqual({ image_url: null });
    await expect(page.locator('.brand-row[data-brand-id="1"] .brand-no-logo')).toHaveText(
      'Sin logo',
    );
  });

  test('deletes a brand after confirming product impact and updates KPI, dropdowns, and products', async ({
    page,
  }) => {
    await setupStatefulBrandsApi(page);
    await page.goto('/admin.html');

    // Select TFA Germany in product filter first to ensure deleting it cleanly resets the filter
    await page.selectOption('#fBrand', '1');
    await expect(page.locator('#productsTableBody tr')).toHaveCount(2);

    await page.locator('button[data-view="brands"]').click();

    const dialogs: string[] = [];
    page.once('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });
    await page.locator('[data-del-brand="1"]').click();
    expect(dialogs[0]).toContain('TFA Germany');
    expect(dialogs[0]).toContain('2 productos asignados');
    expect(dialogs[0]).toContain('Sin marca');
    await expect(page.locator('#navCountBrands')).toHaveText('5');

    page.once('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.accept();
    });
    await page.locator('[data-del-brand="1"]').click();

    await expect(page.locator('#navCountBrands')).toHaveText('4');
    await expect(page.locator('#kpiBrands')).toHaveText('4');
    await expect(page.locator('.brand-row[data-brand-id="1"]')).toHaveCount(0);
    await expect(page.locator('#fBrand')).toHaveValue('');
    await expect(page.locator('#fBrand')).not.toContainText('TFA Germany');
    await expect(page.locator('#pBrand')).not.toContainText('TFA Germany');

    await page.locator('button[data-view="products"]').click();
    await expect(page.locator('#productsTableBody tr').first()).toContainText('Sin marca');
  });

  test('works cleanly on mobile viewport and passes Axe', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setupStatefulBrandsApi(page);
    await page.goto('/admin.html');

    await page.click('#openRailBtn');
    await page.locator('button[data-view="brands"]').click();
    await expect(page.locator('#adminRail')).not.toHaveClass(/open/);
    await expect(page.locator('#view-brands')).toBeVisible();

    const listAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(listAxe.violations).toEqual([]);

    await page.click('#newBrandBtn');
    await expect(page.getByRole('dialog', { name: 'Agregar marca al catálogo' })).toBeVisible();
    const modalAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(modalAxe.violations).toEqual([]);
  });
});
