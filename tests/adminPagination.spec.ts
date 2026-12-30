import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { ApiProduct } from '../src/types/liveCatalog';
import { createMockCatalogPayload, mockAdminSession, mockCatalogApi } from './fixtures/catalogMock';

function makeProducts(count: number, customize?: (index: number, base: ApiProduct) => ApiProduct): ApiProduct[] {
  const { products: templates } = createMockCatalogPayload();
  const baseTemplate = templates[0]!;
  return Array.from({ length: count }, (_, idx) => {
    const num = idx + 1;
    const padded = String(num).padStart(3, '0');
    const brandId = (idx % 5) + 1;
    const catId = idx < Math.ceil(count / 2) ? 11 : 21;
    const base: ApiProduct = {
      ...baseTemplate,
      id: num,
      sort_position: num,
      name: `Instrumento Técnico ${padded}`,
      slug: `instrumento-tecnico-${padded}`,
      sku: `CLX-${padded}`,
      description: `<p>Descripción del instrumento ${padded}.</p>`,
      characteristics: `Rango ${num}–${num + 50} °C`,
      published: idx % 5 !== 4,
      featured: idx % 7 === 0,
      brand_id: brandId,
      category_ids: [catId],
      industry_ids: [100],
      images: [],
    };
    return customize ? customize(idx, base) : base;
  });
}

async function setupAdmin(page: Page, products: ApiProduct[]): Promise<void> {
  await mockCatalogApi(page, { products });
  await mockAdminSession(page);
  await page.goto('/admin.html', { waitUntil: 'networkidle' });
  await page
    .locator('#productsTableBody tr:visible, #mobileProductsList .m-prod-card:visible')
    .first()
    .waitFor({ state: 'visible' });
}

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

test.describe('Admin products search debounce & client-side pagination', () => {
  test('paginates a 65-product catalog at 25 per page with Next, Previous, and page buttons', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await setupAdmin(page, makeProducts(65));

    const rows = page.locator('#productsTableBody tr');
    const nav = page.locator('#productsPagination');
    const pageBtn = (n: number) => nav.getByRole('button', { name: `Página ${n}`, exact: true });
    const summary = nav.locator('.admin-pagination-summary');
    const prevBtn = nav.locator('[data-page-nav="prev"]');
    const nextBtn = nav.locator('[data-page-nav="next"]');

    // Page 1: 25 rows, summary 1–25 of 65
    await expect(nav).toBeVisible();
    await expect(rows).toHaveCount(25);
    await expect(rows.first()).toHaveAttribute('data-order-id', '1');
    await expect(rows.last()).toHaveAttribute('data-order-id', '25');
    await expect(summary).toHaveText('Mostrando 1–25 de 65 · Página 1 de 3');
    await expect(prevBtn).toBeDisabled();
    await expect(nextBtn).toBeEnabled();
    await expect(pageBtn(1)).toHaveAttribute('aria-current', 'page');

    // Desktop Axe WCAG AA check with pagination visible
    await expectNoAxeViolations(page, 'desktop paginated products view');

    // Navigate via Next -> Page 2
    await nextBtn.click();
    await expect(rows).toHaveCount(25);
    await expect(rows.first()).toHaveAttribute('data-order-id', '26');
    await expect(rows.last()).toHaveAttribute('data-order-id', '50');
    await expect(summary).toHaveText('Mostrando 26–50 de 65 · Página 2 de 3');
    await expect(prevBtn).toBeEnabled();
    await expect(nextBtn).toBeEnabled();
    await expect(pageBtn(2)).toHaveAttribute('aria-current', 'page');
    await expect(pageBtn(1)).not.toHaveAttribute('aria-current', 'page');

    // Navigate via numbered page button -> Page 3 (15 rows)
    await pageBtn(3).click();
    await expect(rows).toHaveCount(15);
    await expect(rows.first()).toHaveAttribute('data-order-id', '51');
    await expect(rows.last()).toHaveAttribute('data-order-id', '65');
    await expect(summary).toHaveText('Mostrando 51–65 de 65 · Página 3 de 3');
    await expect(prevBtn).toBeEnabled();
    await expect(nextBtn).toBeDisabled();
    await expect(pageBtn(3)).toHaveAttribute('aria-current', 'page');

    // Navigate via Previous -> back to Page 2
    await prevBtn.click();
    await expect(rows).toHaveCount(25);
    await expect(rows.first()).toHaveAttribute('data-order-id', '26');
    await expect(summary).toHaveText('Mostrando 26–50 de 65 · Página 2 de 3');
    await expect(pageBtn(2)).toHaveAttribute('aria-current', 'page');
  });

  test('resets to page 1 on filter change and clamps cleanly to page 2 after deleting last item on page 3', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const products = makeProducts(51);
    const payload = createMockCatalogPayload();

    await mockAdminSession(page);
    await page.route(/^https?:\/\/[^/]+\/api\/(products|categories|brands|industries|tags)(\/\d+)?(\?|$)/, async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === 'DELETE' && url.pathname.startsWith('/api/products/')) {
        const deletedId = Number(url.pathname.split('/').pop());
        const idx = products.findIndex((p) => p.id === deletedId);
        if (idx !== -1) products.splice(idx, 1);
        await route.fulfill({ status: 204, body: '' });
        return;
      }
      if (url.pathname.endsWith('/api/products')) return route.fulfill({ json: products });
      if (url.pathname.endsWith('/api/categories')) return route.fulfill({ json: payload.categories });
      if (url.pathname.endsWith('/api/brands')) return route.fulfill({ json: payload.brands });
      if (url.pathname.endsWith('/api/industries')) return route.fulfill({ json: payload.industries });
      if (url.pathname.endsWith('/api/tags')) return route.fulfill({ json: [] });
      await route.fulfill({ status: 404, body: 'Not Found' });
    });

    await page.goto('/admin.html', { waitUntil: 'networkidle' });
    await page.locator('#productsTableBody tr').first().waitFor({ state: 'visible' });

    const rows = page.locator('#productsTableBody tr');
    const nav = page.locator('#productsPagination');
    const pageBtn = (n: number) => nav.getByRole('button', { name: `Página ${n}`, exact: true });
    const summary = nav.locator('.admin-pagination-summary');

    // Go to page 2, then filter by status -> resets to page 1
    await pageBtn(2).click();
    await expect(summary).toHaveText('Mostrando 26–50 de 51 · Página 2 de 3');

    await page.selectOption('#fStatus', 'published');
    await expect(pageBtn(1)).toHaveAttribute('aria-current', 'page');
    await expect(summary).toContainText('Mostrando 1–25 de');
    await expect(summary).toContainText('Página 1 de');

    // Clear filters -> back to 51 products on page 1
    await page.click('#fClear');
    await expect(summary).toHaveText('Mostrando 1–25 de 51 · Página 1 de 3');

    // Navigate to page 3 (only 1 item: id 51)
    await pageBtn(3).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveAttribute('data-order-id', '51');
    await expect(summary).toHaveText('Mostrando 51–51 de 51 · Página 3 de 3');

    // Delete the sole item on page 3 -> should clamp cleanly to page 2 (25 items, 26–50 of 50)
    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('#productsTableBody [data-del-prod="51"]').click();

    await expect(rows).toHaveCount(25);
    await expect(rows.first()).toHaveAttribute('data-order-id', '26');
    await expect(rows.last()).toHaveAttribute('data-order-id', '50');
    await expect(summary).toHaveText('Mostrando 26–50 de 50 · Página 2 de 2');
    await expect(pageBtn(2)).toHaveAttribute('aria-current', 'page');
  });

  test('debounces search input and cancels immediately on #fClear or search clear event', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await setupAdmin(page, makeProducts(65));

    const rows = page.locator('#productsTableBody tr');
    const nav = page.locator('#productsPagination');
    const pageBtn = (n: number) => nav.getByRole('button', { name: `Página ${n}`, exact: true });
    const search = page.locator('#fSearch');

    // Start on page 2 so we also verify search resets back to page 1
    await pageBtn(2).click();
    await expect(nav.locator('.admin-pagination-summary')).toHaveText(
      'Mostrando 26–50 de 65 · Página 2 de 3',
    );

    // Trigger an input event synchronously and verify DOM does NOT update synchronously
    const countRightAfterInput = await page.evaluate(() => {
      const input = document.getElementById('fSearch') as HTMLInputElement;
      input.value = 'CLX-003';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return document.querySelectorAll('#productsTableBody tr').length;
    });
    expect(countRightAfterInput).toBe(25);

    // After debounce (~150ms), the filtered result renders and pagination hides
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveAttribute('data-order-id', '3');
    await expect(nav).toBeHidden();

    // Test #fClear cancels an in-flight debounce and restores immediately
    const countRightAfterClear = await page.evaluate(() => {
      const input = document.getElementById('fSearch') as HTMLInputElement;
      input.value = 'CLX-040';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('fClear')?.click();
      return document.querySelectorAll('#productsTableBody tr').length;
    });
    expect(countRightAfterClear).toBe(25);
    await expect(search).toHaveValue('');
    await expect(nav).toBeVisible();
    await expect(nav.locator('.admin-pagination-summary')).toHaveText(
      'Mostrando 1–25 de 65 · Página 1 de 3',
    );

    // Wait past debounce window to ensure cancelled timer never fires stale query
    await page.waitForTimeout(250);
    await expect(rows).toHaveCount(25);
    await expect(rows.first()).toHaveAttribute('data-order-id', '1');

    // Search again, then fire native 'search' clear event with empty value -> resets immediately
    await search.fill('CLX-055');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveAttribute('data-order-id', '55');

    const countRightAfterNativeClear = await page.evaluate(() => {
      const input = document.getElementById('fSearch') as HTMLInputElement;
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('search', { bubbles: true }));
      return document.querySelectorAll('#productsTableBody tr').length;
    });
    expect(countRightAfterNativeClear).toBe(25);
    await expect(nav).toBeVisible();
  });

  test('disables pagination for a leaf subcategory with >25 single-category products so full-list reorder works', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    // 30 single-category products in leaf 11, plus 10 in leaf 21 (40 total)
    const products = makeProducts(40, (idx, base) => ({
      ...base,
      published: true,
      category_ids: [idx < 30 ? 11 : 21],
    }));

    const orderWrites: Array<{ kind: string; parent: number | null; before: number[]; after: number[] }> = [];
    await setupAdmin(page, products);
    await page.route('**/api/admin/order', (route) => {
      orderWrites.push(route.request().postDataJSON());
      return route.fulfill({ json: { updated: 2 } });
    });

    const rows = page.locator('#productsTableBody tr');
    const nav = page.locator('#productsPagination');

    // Unfiltered: paginated at 25 of 40
    await expect(rows).toHaveCount(25);
    await expect(nav).toBeVisible();
    await expect(nav.locator('.admin-pagination-summary')).toHaveText(
      'Mostrando 1–25 de 40 · Página 1 de 2',
    );

    // Select leaf subcategory 11 (30 single-category products) -> reorder mode disables pagination
    await page.selectOption('#fCategory', '11');
    await expect(rows).toHaveCount(30);
    await expect(nav).toBeHidden();
    await expect(rows.locator('[data-step]')).toHaveCount(60); // up + down per row

    // Reordering the 30th item upward stages locally; clicking Guardar orden sends all 30 IDs
    await page.locator('#productsTableBody tr[data-order-id="30"] [data-step="-1"]').click();
    expect(orderWrites).toHaveLength(0);
    await page.click('#saveProductOrderBtn');
    await expect.poll(() => orderWrites.length).toBe(1);
    expect(orderWrites[0]!.kind).toBe('products');
    expect(orderWrites[0]!.parent).toBe(11);
    expect(orderWrites[0]!.before).toHaveLength(30);
    expect(orderWrites[0]!.after).toHaveLength(30);
    expect(orderWrites[0]!.after.slice(-2)).toEqual([30, 29]);

    // Adding an extra filter exits reorder mode and re-enables pagination
    await page.selectOption('#fStatus', 'published');
    await expect(rows).toHaveCount(25);
    await expect(nav).toBeVisible();
    await expect(rows.locator('[data-step]')).toHaveCount(0);
    await expect(nav.locator('.admin-pagination-summary')).toHaveText(
      'Mostrando 1–25 de 30 · Página 1 de 2',
    );
  });

  test('renders compact ellipsis pagination on mobile 390px with >=38px touch targets, zero overflow, and WCAG AA compliance', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // 225 products => 9 pages (tests single & double ellipsis compression on narrow mobile viewport)
    await setupAdmin(page, makeProducts(225));

    const cards = page.locator('#mobileProductsList .m-prod-card');
    const nav = page.locator('#productsPagination');
    const pageBtn = (n: number) => nav.getByRole('button', { name: `Página ${n}`, exact: true });

    await expect(cards).toHaveCount(25);
    await expect(nav).toBeVisible();
    await expect(nav.locator('.admin-pagination-summary')).toHaveText(
      'Mostrando 1–25 de 225 · Página 1 de 9',
    );
    await expect(nav.locator('.page-ellipsis')).toHaveCount(1);

    const checkLayoutAndTargets = async () => {
      const overflowPx = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflowPx).toBeLessThanOrEqual(1);

      const minTargetHeight = await nav.locator('button.page-btn').evaluateAll((buttons) =>
        Math.min(...buttons.map((b) => b.getBoundingClientRect().height)),
      );
      expect(minTargetHeight).toBeGreaterThanOrEqual(38);
    };

    await checkLayoutAndTargets();
    await expectNoAxeViolations(page, 'mobile 390px products pagination page 1');

    // Jump to middle page (page 4 -> should show compact range without overflow)
    await pageBtn(3).click();
    await pageBtn(4).click();
    await expect(nav.locator('.admin-pagination-summary')).toHaveText(
      'Mostrando 76–100 de 225 · Página 4 de 9',
    );
    await expect(pageBtn(4)).toHaveAttribute('aria-current', 'page');

    // Navigate to page 5 so both left and right ellipses appear (1 … 4 5 6 … 9)
    await pageBtn(5).click();
    await expect(nav.locator('.page-ellipsis')).toHaveCount(2);
    await expect(nav.locator('.admin-pagination-summary')).toHaveText(
      'Mostrando 101–125 de 225 · Página 5 de 9',
    );

    await checkLayoutAndTargets();
    await expectNoAxeViolations(page, 'mobile 390px products pagination page 5 with ellipses');
  });
});
