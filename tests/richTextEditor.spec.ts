import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { ApiProduct } from '../src/types/liveCatalog';
import { createMockCatalogPayload, mockAdminSession, mockCatalogApi } from './fixtures/catalogMock';

async function setupAdminWithPatchCapture(page: Page, customProducts?: ApiProduct[]) {
  const payload = createMockCatalogPayload();
  const products: ApiProduct[] = (customProducts ?? payload.products).map((item) => ({ ...item }));
  const patchCalls: { id: number; body: Record<string, unknown> }[] = [];

  await mockAdminSession(page);

  await page.route(
    /^https?:\/\/[^/]+\/api\/(products|categories|brands|industries|tags)(\/\d+)?(\?|$)/,
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const method = req.method();

      const productMatch = url.pathname.match(/\/api\/products\/(\d+)$/);
      if (productMatch && method === 'PATCH') {
        const id = Number(productMatch[1]);
        const body = req.postDataJSON() as Record<string, unknown>;
        patchCalls.push({ id, body });
        const target = products.find((item) => item.id === id);
        if (target) {
          if ('description' in body) target.description = body.description as string | null;
          if ('characteristics' in body) {
            target.characteristics = body.characteristics as ApiProduct['characteristics'];
          }
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(target ?? { id, ...body }),
        });
        return;
      }

      if (url.pathname.endsWith('/api/products')) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(products) });
        return;
      }
      if (url.pathname.endsWith('/api/categories')) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload.categories) });
        return;
      }
      if (url.pathname.endsWith('/api/brands')) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload.brands) });
        return;
      }
      if (url.pathname.endsWith('/api/industries')) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload.industries) });
        return;
      }
      if (url.pathname.endsWith('/api/tags')) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
        return;
      }

      await route.fulfill({ status: 404, body: 'Not Found' });
    },
  );

  await page.goto('/admin.html', { waitUntil: 'networkidle' });
  await page
    .locator('#productsTableBody tr:visible, #mobileProductsList .m-prod-card:visible')
    .first()
    .waitFor({ state: 'visible' });

  return { products, patchCalls };
}

async function selectSubstring(textarea: Locator, substring: string): Promise<void> {
  await textarea.evaluate((el, target) => {
    const ta = el as HTMLTextAreaElement;
    const idx = ta.value.indexOf(target);
    if (idx === -1) throw new Error(`Substring "${target}" not found in "${ta.value}"`);
    ta.focus();
    ta.setSelectionRange(idx, idx + target.length);
  }, substring);
}

async function setCaretAtEnd(textarea: Locator): Promise<void> {
  await textarea.evaluate((el) => {
    const ta = el as HTMLTextAreaElement;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  });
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

test.describe('Admin rich text formatting toolbar, live preview & characteristics guard', () => {
  test('uses clean Spanish editor labels and hints without developer jargon', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await setupAdminWithPatchCapture(page);

    await page.click('#heroNewProductBtn');
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);

    const sectionText = await page.locator('#productForm').textContent();
    expect(sectionText).not.toContain('texto / string');
    expect(sectionText).not.toContain('cadena de texto (string)');
    expect(sectionText).not.toContain('Texto libre técnico');

    await expect(page.locator('label[for="pCharacteristics"]')).toHaveText('Características técnicas');
    await expect(page.locator('#pCharacteristicsHint')).toContainText(
      'Admite texto simple o formato básico (negrita, cursiva, listas y saltos de línea).',
    );
    await expect(page.locator('#productForm')).toContainText('Contenido de la ficha');
  });

  test('formatting toolbar wraps selections, triggers unsaved-changes dirty state, and saves HTML in PATCH', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const { patchCalls } = await setupAdminWithPatchCapture(page);

    await page.locator('#productsTableBody [data-edit-prod="1"]').click();
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);

    const descToolbar = page.getByRole('toolbar', { name: 'Formato de Descripción' });
    const specToolbar = page.getByRole('toolbar', { name: 'Formato de Características técnicas' });
    const pDescription = page.locator('#pDescription');
    const pCharacteristics = page.locator('#pCharacteristics');

    await expect(descToolbar).toBeVisible();
    await expect(specToolbar).toBeVisible();

    // Format Description with Negrita, Cursiva, Salto de línea, and Lista
    await pDescription.fill('Sensor de alta precisión para laboratorio');
    await selectSubstring(pDescription, 'alta precisión');
    await descToolbar.getByRole('button', { name: 'Negrita' }).click();
    await expect(pDescription).toHaveValue('Sensor de <strong>alta precisión</strong> para laboratorio');

    await selectSubstring(pDescription, 'laboratorio');
    await descToolbar.getByRole('button', { name: 'Cursiva' }).click();
    await expect(pDescription).toHaveValue(
      'Sensor de <strong>alta precisión</strong> para <em>laboratorio</em>',
    );

    await setCaretAtEnd(pDescription);
    await descToolbar.getByRole('button', { name: 'Salto de línea' }).click();
    await expect(pDescription).toHaveValue(
      'Sensor de <strong>alta precisión</strong> para <em>laboratorio</em><br />',
    );

    // Collapsed caret Lista inserts template and selects "Elemento"
    await descToolbar.getByRole('button', { name: 'Lista' }).click();
    await expect(pDescription).toHaveValue(
      'Sensor de <strong>alta precisión</strong> para <em>laboratorio</em><br /><ul>\n<li>Elemento</li>\n</ul>',
    );

    // Format Characteristics: turn multi-line selection into <ul><li>...</li></ul> and bold a word
    await pCharacteristics.fill('Rango: -40 a +70 °C\nMemoria: 50.000 registros');
    await selectSubstring(pCharacteristics, 'Rango: -40 a +70 °C\nMemoria: 50.000 registros');
    await specToolbar.getByRole('button', { name: 'Lista' }).click();
    await expect(pCharacteristics).toHaveValue(
      '<ul>\n<li>Rango: -40 a +70 °C</li>\n<li>Memoria: 50.000 registros</li>\n</ul>',
    );

    await selectSubstring(pCharacteristics, 'Rango:');
    await specToolbar.getByRole('button', { name: 'Negrita' }).click();
    await expect(pCharacteristics).toHaveValue(
      '<ul>\n<li><strong>Rango:</strong> -40 a +70 °C</li>\n<li>Memoria: 50.000 registros</li>\n</ul>',
    );

    // Unsaved changes guard triggers when trying to close after toolbar edit
    let dialogMessage = '';
    page.once('dialog', async (dialog) => {
      dialogMessage = dialog.message();
      await dialog.dismiss();
    });
    await page.click('#closeDrawerBtn');
    expect(dialogMessage).toContain('cambios sin guardar');
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);

    // Save sends formatted HTML in PATCH payload
    await page.click('#saveProductBtn');
    await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);
    expect(patchCalls).toHaveLength(1);
    expect(patchCalls[0]!.id).toBe(1);
    expect(patchCalls[0]!.body.description).toBe(
      'Sensor de <strong>alta precisión</strong> para <em>laboratorio</em><br /><ul>\n<li>Elemento</li>\n</ul>',
    );
    expect(patchCalls[0]!.body.characteristics).toBe(
      '<ul>\n<li><strong>Rango:</strong> -40 a +70 °C</li>\n<li>Memoria: 50.000 registros</li>\n</ul>',
    );
  });

  test('live Vista previa sanitizes HTML, disables format buttons, shows empty state, and resets on drawer reopen', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await setupAdminWithPatchCapture(page);

    await page.locator('#productsTableBody [data-edit-prod="3"]').click();
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);

    const descToolbar = page.getByRole('toolbar', { name: 'Formato de Descripción' });
    const specToolbar = page.getByRole('toolbar', { name: 'Formato de Características técnicas' });
    const descPreview = page.getByRole('region', { name: 'Vista previa de Descripción' });
    const specPreview = page.getByRole('region', { name: 'Vista previa de Características técnicas' });

    // Inject safe HTML + dangerous XSS payload into description
    await page
      .locator('#pDescription')
      .fill(
        '<p>Equipo <strong>certificado</strong> y <em>calibrado</em>.</p>' +
          '<ul><li>Sonda externa</li><li>USB</li></ul>' +
          '<script>window.__previewXss=1</script><img src="x" onerror="window.__previewXss=2">',
      );

    // Toggle Description Vista previa ON
    const descPreviewBtn = descToolbar.getByRole('button', { name: 'Vista previa' });
    await expect(descPreviewBtn).toHaveAttribute('aria-pressed', 'false');
    await descPreviewBtn.click();
    await expect(descPreviewBtn).toHaveAttribute('aria-pressed', 'true');

    // Textarea hidden, preview visible with sanitized HTML and zero XSS execution
    await expect(page.locator('#pDescription')).toBeHidden();
    await expect(descPreview).toBeVisible();
    await expect(descPreview.locator('strong')).toHaveText('certificado');
    await expect(descPreview.locator('em')).toHaveText('calibrado');
    await expect(descPreview.locator('ul > li')).toHaveText(['Sonda externa', 'USB']);
    await expect(descPreview.locator('script')).toHaveCount(0);
    await expect(descPreview.locator('img')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__previewXss)).toBeUndefined();

    // Formatting buttons in Description toolbar are disabled during preview, while Characteristics buttons stay enabled
    for (const label of ['Negrita', 'Cursiva', 'Lista', 'Salto de línea']) {
      await expect(descToolbar.getByRole('button', { name: label })).toBeDisabled();
      await expect(specToolbar.getByRole('button', { name: label })).toBeEnabled();
    }

    // Product 3 has empty characteristics -> preview shows empty state message
    const specPreviewBtn = specToolbar.getByRole('button', { name: 'Vista previa' });
    await specPreviewBtn.click();
    await expect(specPreviewBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(specPreview).toBeVisible();
    await expect(specPreview).toContainText('Sin contenido para previsualizar.');

    // Axe WCAG AA check in Preview mode
    await expectNoAxeViolations(page, 'product drawer in Preview mode');

    // Toggle Description preview OFF -> restores textarea and re-enables formatting buttons
    await descPreviewBtn.click();
    await expect(descPreviewBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#pDescription')).toBeVisible();
    await expect(descPreview).toBeHidden();
    await expect(descToolbar.getByRole('button', { name: 'Negrita' })).toBeEnabled();

    // Leave Characteristics in Preview mode, close drawer (dismissing unsaved confirm by accepting), reopen -> must reset to Edit mode
    page.once('dialog', (dialog) => dialog.accept());
    await page.click('#closeDrawerBtn');
    await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);

    await page.locator('#productsTableBody [data-edit-prod="1"]').click();
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
    await expect(specPreviewBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#pCharacteristics')).toBeVisible();
    await expect(specPreview).toBeHidden();
    await expect(specToolbar.getByRole('button', { name: 'Negrita' })).toBeEnabled();

    // Axe WCAG AA check in Edit mode
    await expectNoAxeViolations(page, 'product drawer in Edit mode');
  });

  test('drawer toolbar and preview pass Axe WCAG AA and have zero horizontal overflow on mobile 390px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setupAdminWithPatchCapture(page);

    await page.locator('#mobileProductsList [data-edit-prod="1"]').click();
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);

    const overflowEdit = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflowEdit).toBeLessThanOrEqual(1);
    await expectNoAxeViolations(page, 'mobile product drawer in Edit mode at 390px');

    await page
      .getByRole('toolbar', { name: 'Formato de Descripción' })
      .getByRole('button', { name: 'Vista previa' })
      .click();
    await page
      .getByRole('toolbar', { name: 'Formato de Características técnicas' })
      .getByRole('button', { name: 'Vista previa' })
      .click();

    const overflowPreview = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflowPreview).toBeLessThanOrEqual(1);
    await expectNoAxeViolations(page, 'mobile product drawer in Preview mode at 390px');
  });

  test('public product sheet renders non-string JSON characteristics (object and number) without throwing', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const { products } = createMockCatalogPayload();
    const objProduct: ApiProduct = {
      ...products[0]!,
      id: 101,
      slug: 'termometro-json-obj',
      name: 'Termómetro con Specs JSON',
      characteristics: {
        Rango: '-40 a +70 °C',
        Precisión: '±0.5 °C',
        Conexiones: ['USB', 'RS-232'],
        Seguridad: '<script>window.__specXss=1</script>IP65',
      },
    };
    const numProduct: ApiProduct = {
      ...products[1]!,
      id: 102,
      slug: 'sensor-json-num',
      name: 'Sensor con Specs Numéricas',
      characteristics: 50000,
    };
    const emptyObjProduct: ApiProduct = {
      ...products[2]!,
      id: 103,
      slug: 'equipo-json-vacio',
      name: 'Equipo con Specs Vacías',
      characteristics: {},
    };

    await mockCatalogApi(page, { products: [objProduct, numProduct, emptyObjProduct] });

    // 1. Direct /producto/<slug> with JSON object characteristics
    await page.goto('/producto/termometro-json-obj', { waitUntil: 'networkidle' });
    await expect(page.locator('#productTitle')).toHaveText('Termómetro con Specs JSON');
    await expect(page.locator('#mSpecsWrap')).toBeVisible();
    await expect(page.locator('#mSpecs')).toContainText('Rango: -40 a +70 °C');
    await expect(page.locator('#mSpecs')).toContainText('Precisión: ±0.5 °C');
    await expect(page.locator('#mSpecs')).toContainText('Conexiones: USB, RS-232');
    await expect(page.locator('#mSpecs')).toContainText('Seguridad: IP65');
    await expect(page.locator('#mSpecs script')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__specXss)).toBeUndefined();

    // 2. Direct /producto/<slug> with numeric characteristics
    await page.goto('/producto/sensor-json-num', { waitUntil: 'networkidle' });
    await expect(page.locator('#productTitle')).toHaveText('Sensor con Specs Numéricas');
    await expect(page.locator('#mSpecsWrap')).toBeVisible();
    await expect(page.locator('#mSpecs')).toHaveText('50000');

    // 3. Direct /producto/<slug> with empty object characteristics hides specs wrapper cleanly
    await page.goto('/producto/equipo-json-vacio', { waitUntil: 'networkidle' });
    await expect(page.locator('#productTitle')).toHaveText('Equipo con Specs Vacías');
    await expect(page.locator('#mSpecsWrap')).toBeHidden();

    // 4. Catalog snapshot + client navigation also handles JSON object & numeric characteristics without throwing
    await page.goto('/catalogo.html?q=IP65', { waitUntil: 'networkidle' });
    await expect(page.locator('#productsGrid .product-name a')).toHaveText('Termómetro con Specs JSON');
    await page.locator('#productsGrid .product-name a').click();
    await expect(page.locator('#productTitle')).toHaveText('Termómetro con Specs JSON');
    await expect(page.locator('#mSpecs')).toContainText('Rango: -40 a +70 °C');

    expect(pageErrors).toEqual([]);
  });
});
