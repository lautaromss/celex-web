import { expect, test, type Page } from '@playwright/test';
import type { CatalogueStatus } from '../src/api/cataloguePdf';
import { mockAdminSession, mockCatalogApi } from './fixtures/catalogMock';

const ready: CatalogueStatus = {
  status: 'ready', available: true, pending_changes: false,
  last_generated_at: '2026-12-24T13:04:15Z', last_change_at: '2026-12-24T13:03:56Z',
  next_automatic_generation_at: null, data_version: 897, generated_version: 897,
  product_count: 353, page_count: 114, pdf_bytes: 8907513,
  manual_attempts_today: 1, browser_ms_today: 15063, last_duration_ms: 18754,
  missing_product_ids: [], missing_brand_ids: [1, 2], last_error: null,
};

test.beforeEach(async ({ page }) => {
  await mockCatalogApi(page);
});

for (const path of ['/', '/catalogo.html']) {
  test('public PDF is a direct browser download on ' + path, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    let requests = 0;
    await page.route('**/api/**/catalogue/**', route => {
      requests++;
      return route.abort();
    });
    await page.route('**/api/catalogue/download', route => {
      requests++;
      return route.fulfill({
        headers: { 'Content-Disposition': 'attachment; filename="catalogo-celex.pdf"' },
        contentType: 'application/pdf', body: '%PDF-fixture',
      });
    });
    await page.goto(path);
    const link = page.getByRole('link', { name: 'Descargar catálogo PDF' });
    await expect(link).toHaveAttribute('href', '/api/catalogue/download');
    expect(requests).toBe(0);
    const downloaded = page.waitForEvent('download');
    await link.click();
    expect((await downloaded).suggestedFilename()).toBe('catalogo-celex.pdf');
    expect(requests).toBe(1);
  });
}

async function openPanel(page: Page) {
  await mockAdminSession(page);
  await page.goto('/admin.html');
  const menu = page.locator('#openRailBtn');
  await expect(page.locator('#workspace')).toBeVisible();
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('button', { name: /Catálogo PDF/ }).click();
}

test('admin can publish once and read the new metadata on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  let posts = 0;
  const gate = Promise.withResolvers<void>();
  await page.route('**/api/admin/catalogue/status', route => route.fulfill({ json: {
    ...ready, status: 'pending', pending_changes: true, generated_version: 896,
    next_automatic_generation_at: '2026-12-24T14:00:00Z', product_count: 350,
  } }));
  await page.route('**/api/admin/catalogue/generate', async route => {
    expect(route.request().method()).toBe('POST');
    posts++;
    await gate.promise;
    await route.fulfill({ json: ready });
  });
  await openPanel(page);
  await expect(page.locator('#pdfState')).toHaveText('Cambios pendientes');
  await expect(page.locator('#pdfFacts')).toContainText('350');
  await page.click('#pdfGenerate');
  await expect(page.locator('#pdfGenerate')).toBeDisabled();
  await expect(page.locator('#pdfRefresh')).toBeDisabled();
  await expect(page.locator('#pdfDownload')).toBeVisible();
  gate.resolve();
  await expect(page.locator('#pdfState')).toHaveText('PDF publicado correctamente');
  await expect(page.locator('#pdfFacts')).toContainText('353');
  await expect(page.locator('#pdfFacts')).toContainText('114');
  await page.locator('.pdf-extra summary').click();
  await expect(page.locator('#pdfMetrics')).toContainText('1, 2');
  expect(await page.locator('#view-pdf').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(posts).toBe(1);
});

test('admin handles missing PDF, active generation and permission errors', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/admin/catalogue/status', route => {
    requests++;
    if (requests === 1) return route.fulfill({ status: 403, json: {} });
    if (requests === 2) return route.fulfill({ json: {
      ...ready, status: 'generating', available: false, last_generated_at: null,
      product_count: null, page_count: null, pdf_bytes: null,
    } });
    return route.fulfill({ json: ready });
  });
  await openPanel(page);
  await expect(page.locator('#pdfNotice')).toContainText('permisos');
  await expect(page.locator('#pdfGenerate')).toBeDisabled();
  await page.click('#pdfRefresh');
  await expect(page.locator('#pdfState')).toHaveText('Generando PDF…');
  await expect(page.locator('#pdfGenerate')).toBeDisabled();
  await expect(page.locator('#pdfDownload')).toBeHidden();
  await expect(page.locator('#pdfState')).toHaveText('PDF actualizado', { timeout: 10000 });
  await expect(page.locator('#pdfDownload')).toBeVisible();
  await expect(page.locator('#pdfGenerate')).toBeEnabled();
});

for (const [code, message] of [[409, 'bloqueo'], [429, 'límite diario'], [503, 'No se pudo generar']] as const) {
  test('failed generation preserves the prior download and reconciles status for ' + code, async ({ page }) => {
    let posts = 0;
    await page.route('**/api/admin/catalogue/status', route => route.fulfill({
      json: posts ? { ...ready, status: 'failed', last_error: 'Generation failed' } : ready,
    }));
    await page.route('**/api/admin/catalogue/generate', route => {
      posts++;
      return route.fulfill({ status: code, json: {} });
    });
    await openPanel(page);
    await page.click('#pdfGenerate');
    await expect(page.locator('#pdfState')).toHaveText('Falló la última generación');
    await expect(page.locator('#pdfNotice')).toContainText(message);
    await expect(page.locator('#pdfDownload')).toHaveAttribute('href', '/api/catalogue/download');
    await expect(page.locator('#pdfDownload')).toBeVisible();
    expect(posts).toBe(1);
  });
}
