import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { CatalogueStatus } from '../src/api/cataloguePdf';
import type { ApiProduct } from '../src/types/liveCatalog';
import { createMockCatalogPayload, mockAdminSession, mockCatalogApi } from './fixtures/catalogMock';

function buildFixtureProducts(): ApiProduct[] {
  const { products } = createMockCatalogPayload();
  return [
    // id 1: published, has image, single-leaf cat 11
    { ...products[0]!, id: 1, published: true, featured: true, category_ids: [11] },
    // id 2: published, has image, single-leaf cat 11
    { ...products[1]!, id: 2, published: true, featured: false, category_ids: [11] },
    // id 6: published, NO image, with SKU, single-leaf cat 11
    { ...products[5]!, id: 6, published: true, featured: false, category_ids: [11], images: [] },
    // id 42: published, NO image, WITHOUT SKU, single-leaf cat 11 (tests ID search & no-SKU chip label)
    {
      ...products[2]!,
      id: 42,
      sku: '',
      name: 'Barómetro Analógico Especial',
      slug: 'barometro-analogico-especial',
      description: '<p>Instrumento sin código asignado.</p>',
      published: true,
      featured: false,
      category_ids: [11],
      images: [],
    },
    // id 55: draft, NO image, single-leaf cat 21 (tests Sin imagen + status filter)
    {
      ...products[3]!,
      id: 55,
      sku: 'GAL-DRAFT-55',
      name: 'Lupa Borrador Sin Foto',
      slug: 'lupa-borrador-sin-foto',
      published: false,
      featured: false,
      category_ids: [21],
      images: [],
    },
  ];
}

const basePdfStatus: CatalogueStatus = {
  status: 'ready',
  available: true,
  pending_changes: false,
  last_generated_at: '2026-12-24T13:04:15Z',
  last_change_at: '2026-12-24T13:03:56Z',
  next_automatic_generation_at: null,
  data_version: 897,
  generated_version: 897,
  product_count: 4,
  page_count: 12,
  pdf_bytes: 2_450_000,
  manual_attempts_today: 1,
  browser_ms_today: 12_500,
  last_duration_ms: 9_800,
  missing_product_ids: [6, 42, 999],
  missing_brand_ids: [1, 777],
  last_error: null,
};

async function setupAdmin(
  page: Page,
  options: { products?: ApiProduct[]; pdfStatus?: CatalogueStatus } = {},
): Promise<void> {
  await mockCatalogApi(page, { products: options.products ?? buildFixtureProducts() });
  await mockAdminSession(page);
  await page.route('**/api/admin/catalogue/status', (route) =>
    route.fulfill({ json: options.pdfStatus ?? basePdfStatus }),
  );
  await page.goto('/admin.html', { waitUntil: 'networkidle' });
  await page
    .locator('#productsTableBody tr:visible, #mobileProductsList .m-prod-card:visible')
    .first()
    .waitFor({ state: 'visible' });
}

async function openPdfView(page: Page): Promise<void> {
  const menu = page.locator('#openRailBtn');
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('button', { name: /Catálogo PDF/ }).click();
  await expect(page.locator('#pdfDetails')).toBeVisible();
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

test.describe('Missing image filter, ID search & actionable PDF diagnostics', () => {
  test('Sin imagen filter works alone, combined with status, hides leaf reorder handles, and clears via #fClear', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await setupAdmin(page);

    const rows = page.locator('#productsTableBody tr');
    await expect(rows).toHaveCount(5);

    // Filter alone by "Sin imagen" -> ids 6, 42, 55
    await page.getByRole('checkbox', { name: 'Sin imagen' }).check();
    await expect(rows).toHaveCount(3);
    await expect(page.locator('#productsTableBody tr[data-order-id="6"]')).toBeVisible();
    await expect(page.locator('#productsTableBody tr[data-order-id="42"]')).toBeVisible();
    await expect(page.locator('#productsTableBody tr[data-order-id="55"]')).toBeVisible();

    // Combine with #fStatus = published -> ids 6, 42
    await page.selectOption('#fStatus', 'published');
    await expect(rows).toHaveCount(2);
    await expect(page.locator('#productsTableBody tr[data-order-id="55"]')).toHaveCount(0);

    // Combine with #fStatus = draft -> id 55
    await page.selectOption('#fStatus', 'draft');
    await expect(rows).toHaveCount(1);
    await expect(page.locator('#productsTableBody tr[data-order-id="55"]')).toBeVisible();

    // Reset with #fClear
    await page.click('#fClear');
    await expect(page.locator('#fMissingImage')).not.toBeChecked();
    await expect(page.locator('#fStatus')).toHaveValue('');
    await expect(rows).toHaveCount(5);

    // Leaf subcategory reorder tools visible without extra filters, hidden when Sin imagen is checked
    await page.selectOption('#fCategory', '11');
    await expect(rows).toHaveCount(4);
    await expect(rows.locator('[data-step]')).not.toHaveCount(0);

    await page.locator('#fMissingImage').check();
    await expect(rows).toHaveCount(2);
    await expect(rows.locator('[data-step]')).toHaveCount(0);
    await expect(page.locator('#orderHint')).toContainText('Quitá los demás filtros');

    // Clear resets both category and missingImage
    await page.click('#fClear');
    await expect(page.locator('#fMissingImage')).not.toBeChecked();
    await expect(page.locator('#fCategory')).toHaveValue('');
    await expect(rows).toHaveCount(5);
  });

  test('products search supports numeric ID and #ID queries', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await setupAdmin(page);

    const search = page.locator('#fSearch');
    await expect(search).toHaveAttribute(
      'placeholder',
      'Buscar por nombre, SKU, ID, descripción o características...',
    );

    const rows = page.locator('#productsTableBody tr');

    // Numeric ID without hash
    await search.fill('42');
    await expect(rows).toHaveCount(1);
    await expect(page.locator('#productsTableBody tr[data-order-id="42"]')).toBeVisible();

    // Numeric ID with leading hash
    await search.fill('#42');
    await expect(rows).toHaveCount(1);
    await expect(page.locator('#productsTableBody tr[data-order-id="42"]')).toBeVisible();

    // Another ID (#6)
    await search.fill('#6');
    await expect(rows).toHaveCount(1);
    await expect(page.locator('#productsTableBody tr[data-order-id="6"]')).toBeVisible();

    // Clear restores full list
    await page.click('#fClear');
    await expect(rows).toHaveCount(5);
  });

  test('PDF view resolves missing product/brand IDs, surfaces counts in summary, and wires direct jump actions', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await setupAdmin(page);

    await openPdfView(page);

    // Summary surfaces counts before expanding <details>
    const summary = page.locator('.pdf-extra summary');
    await expect(summary).toHaveText(
      'Versiones, uso e imágenes faltantes (3 productos sin imagen · 2 marcas sin logo)',
    );

    // Expand details and verify resolved labels + fallbacks
    await summary.click();
    const metrics = page.locator('#pdfMetrics');

    const prodWithSkuChip = metrics.locator('button.pdf-missing-chip[data-missing-product-id="6"]');
    await expect(prodWithSkuChip).toHaveText('TFA 99.0001 · Sensor Ambiental Sin Imagen Demo (#6)');

    const prodNoSkuChip = metrics.locator('button.pdf-missing-chip[data-missing-product-id="42"]');
    await expect(prodNoSkuChip).toHaveText('Barómetro Analógico Especial (#42)');

    const unknownProdChip = metrics.locator('button.pdf-missing-chip[data-missing-product-id="999"]');
    await expect(unknownProdChip).toHaveText('#999');

    const brandChip = metrics.locator('button.pdf-missing-chip[data-missing-brand-id="1"]');
    await expect(brandChip).toHaveText('TFA Germany (#1)');

    const unknownBrandChip = metrics.locator('button.pdf-missing-chip[data-missing-brand-id="777"]');
    await expect(unknownBrandChip).toHaveText('#777');

    // Axe WCAG AA check with missing diagnostics expanded on desktop
    await expectNoAxeViolations(page, 'desktop PDF view with missing diagnostics expanded');

    // Clicking unknown product chip shows non-crashing toast and stays on PDF view
    await unknownProdChip.click();
    await expect(page.locator('#toast')).toContainText('#999');
    await expect(page.locator('#view-pdf')).toBeVisible();

    // Clicking a known missing product chip jumps to Productos and opens the full-page product editor
    await prodWithSkuChip.click();
    await expect(page.locator('button.nav-item[data-view="products"]')).toHaveClass(/active/);
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
    await expect(page.locator('#productDrawerBackdrop')).toBeVisible();
    await expect(page.locator('#pName')).toHaveValue('Sensor Ambiental Sin Imagen Demo');
    await expect(page.locator('#pSku')).toHaveValue('TFA 99.0001');
    await page.click('#closeDrawerBtn');
    await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);
    await expect(page.locator('#view-products')).toBeVisible();

    // Set conflicting filters in Productos to verify the PDF shortcut resets them cleanly
    await page.fill('#fSearch', 'no-match-query');
    await page.selectOption('#fStatus', 'draft');
    await page.locator('#fFeatured').check();

    // Return to PDF view and click "Filtrar sin imagen en Productos"
    await openPdfView(page);
    await expect(page.locator('#pdfFilterMissingBtn')).toBeVisible();
    await page.click('#pdfFilterMissingBtn');

    await expect(page.locator('#view-products')).toBeVisible();
    await expect(page.locator('#fSearch')).toHaveValue('');
    await expect(page.locator('#fStatus')).toHaveValue('published');
    await expect(page.locator('#fFeatured')).not.toBeChecked();
    await expect(page.locator('#fMissingImage')).toBeChecked();
    // Published products without images: ids 6 and 42 (draft id 55 excluded)
    await expect(page.locator('#productsTableBody tr')).toHaveCount(2);
    await expect(page.locator('#productsTableBody tr[data-order-id="6"]')).toBeVisible();
    await expect(page.locator('#productsTableBody tr[data-order-id="42"]')).toBeVisible();

    // Return to PDF view and click a known missing brand chip -> jumps to Marcas & opens brand modal
    await openPdfView(page);
    await page.locator('button.pdf-missing-chip[data-missing-brand-id="1"]').click();
    await expect(page.locator('#view-brands')).toBeVisible();
    await expect(page.locator('#brandModalBackdrop')).toBeVisible();
    await expect(page.locator('#brandName')).toHaveValue('TFA Germany');
    await expect(page.locator('#brandSlug')).toHaveValue('tfa-germany');
    await page.click('#closeBrandModalBtn');
    await expect(page.locator('#brandModalBackdrop')).toBeHidden();
    await expect(page.locator('#newBrandBtn')).toBeFocused();
  });

  test('PDF view shows clean empty state when no missing media and passes mobile 360px layout + Axe check', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });

    // First verify empty state (0 missing products, 0 missing brands)
    await setupAdmin(page, {
      pdfStatus: { ...basePdfStatus, missing_product_ids: [], missing_brand_ids: [] },
    });
    await openPdfView(page);
    await expect(page.locator('.pdf-extra summary')).toHaveText('Versiones, uso e imágenes faltantes');
    await page.locator('.pdf-extra summary').click();
    await expect(page.locator('#pdfMetrics')).toContainText('Ninguno');
    await expect(page.locator('#pdfMetrics')).toContainText('Ninguna');
    await expect(page.locator('#pdfFilterMissingBtn')).toHaveCount(0);

    // Now test mobile 360px with missing items expanded + singular summary wording
    await page.unroute('**/api/admin/catalogue/status');
    await page.route('**/api/admin/catalogue/status', (route) =>
      route.fulfill({
        json: {
          ...basePdfStatus,
          missing_product_ids: [6],
          missing_brand_ids: [1],
        },
      }),
    );
    await page.click('#pdfRefresh');
    await expect(page.locator('.pdf-extra summary')).toHaveText(
      'Versiones, uso e imágenes faltantes (1 producto sin imagen · 1 marca sin logo)',
    );
    await expect(page.locator('#pdfFilterMissingBtn')).toBeVisible();

    const overflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflowPx).toBeLessThanOrEqual(1);
    await expectNoAxeViolations(page, 'mobile 360px PDF view with missing diagnostics expanded');
  });
});
