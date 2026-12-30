import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createMockCatalogPayload, mockAdminSession, mockCatalogApi } from './fixtures/catalogMock';

async function setupOrderingCatalog(page: Page, multiCategoryFirst = false) {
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
  const products = sample.products.slice(0, 5).map((item, idx) => ({
    ...item,
    category_ids:
      idx === 0 && multiCategoryFirst
        ? [103, 104]
        : idx < 3
          ? [103]
          : idx === 3
            ? [104]
            : [130],
  }));

  await mockCatalogApi(page, { products });
  await page.route('**/api/categories?**', (route) => route.fulfill({ json: categories }));
  await mockAdminSession(page);
  return { products, categories };
}

test('Subcategorías view provides direct "Ordenar productos" button for leaves with >= 2 products', async ({
  page,
}) => {
  await setupOrderingCatalog(page);
  await page.goto('/admin.html');

  // Pre-apply a filter to verify jumping from Subcategorías clears conflicting filters
  await page.selectOption('#fStatus', 'published');
  await page.click('[data-view="subcategories"]');

  // Leaf 103 has 3 products -> button shown; leaf 104 has 1 product -> omitted; family 102 -> omitted
  await expect(page.locator('[data-order-sub-products="103"]')).toBeVisible();
  await expect(page.locator('[data-order-sub-products="104"]')).toHaveCount(0);
  await expect(page.locator('[data-order-sub-products="102"]')).toHaveCount(0);

  await page.click('[data-order-sub-products="103"]');

  await expect(page.locator('#view-products')).toBeVisible();
  await expect(page.locator('#fCategory')).toHaveValue('103');
  await expect(page.locator('#fStatus')).toHaveValue('');
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-state', 'active');
  await expect(page.locator('#orderHint')).toContainText('Modo ordenamiento activo');
  await expect(page.locator('#productsTableBody [data-step]')).toHaveCount(6);
  await expect(page.locator('#exitOrderModeBtn')).toBeVisible();

  await page.click('#exitOrderModeBtn');
  await expect(page.locator('#fCategory')).toHaveValue('');
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-state', 'idle');
  await expect(page.locator('#productsTableBody [data-step]')).toHaveCount(0);
});

test('Products "Ordenar productos" picker lists only leaves with >= 2 products and enters reorder mode', async ({
  page,
}) => {
  await setupOrderingCatalog(page);
  await page.goto('/admin.html');

  await page.click('#openOrderPickerBtn');
  await expect(page.locator('#orderPickerBar')).toBeVisible();
  await expect(page.locator('#openOrderPickerBtn')).toHaveAttribute('aria-expanded', 'true');

  // Only leaf 103 has >= 2 products (plus placeholder option)
  const options = page.locator('#orderSubcatSelect option');
  await expect(options).toHaveCount(2);
  await expect(options.nth(1)).toContainText('Termómetros › De ambiente y ventana (3 productos)');

  // Escape closes picker cleanly
  await page.keyboard.press('Escape');
  await expect(page.locator('#orderPickerBar')).toBeHidden();
  await expect(page.locator('#openOrderPickerBtn')).toHaveAttribute('aria-expanded', 'false');

  // Reopen and pick subcategory
  await page.click('#openOrderPickerBtn');
  await page.selectOption('#orderSubcatSelect', '103');

  await expect(page.locator('#orderPickerBar')).toBeHidden();
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-state', 'active');
  await expect(page.locator('#openOrderPickerBtn')).toContainText('Cambiar subcategoría');
});

test('blocked reorder states offer one-click filter clear and direct edit chips for multi-category products', async ({
  page,
}) => {
  const { products } = await setupOrderingCatalog(page, true);
  await page.goto('/admin.html');

  // Case 1: Leaf selected + extra filter active -> one-click "Quitar filtros y ordenar"
  await page.selectOption('#fCategory', '103');
  await page.selectOption('#fStatus', 'published');
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-state', 'blocked');
  await expect(page.locator('#clearFiltersForOrderBtn')).toBeVisible();

  await page.click('#clearFiltersForOrderBtn');
  await expect(page.locator('#fStatus')).toHaveValue('');
  await expect(page.locator('#fCategory')).toHaveValue('103');

  // Case 2: Product 0 has 2 categories -> blocked banner exposes direct Edit chip for that product
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-state', 'blocked');
  const editChip = page.locator(`[data-edit-blocking-prod="${products[0]!.id}"]`);
  await expect(editChip).toBeVisible();
  await expect(editChip).toContainText(products[0]!.name);

  await editChip.click();
  await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
  await expect(page.locator('#pName')).toHaveValue(products[0]!.name);
});

test('reorder picker and banners pass Axe WCAG AA and fit cleanly on mobile (390px)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setupOrderingCatalog(page);
  await page.goto('/admin.html');

  await page.click('#openOrderPickerBtn');
  await expect(page.locator('#orderPickerBar')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  let axe = await new AxeBuilder({ page })
    .include('#view-products')
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  await page.selectOption('#orderSubcatSelect', '103');
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-state', 'active');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  axe = await new AxeBuilder({ page })
    .include('#view-products')
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  await page.selectOption('#fStatus', 'published');
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-state', 'blocked');
  axe = await new AxeBuilder({ page })
    .include('#view-products')
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(axe.violations).toEqual([]);
});

test('products batch reorder defers writes until Save, locks row actions while dirty, detects no-ops, and stays in clean reorder mode', async ({
  page,
}) => {
  const { products } = await setupOrderingCatalog(page);
  // Stateful mock so reload after PATCH reflects the committed order
  const serverProducts = products.map((p) => ({ ...p }));
  const writes: Array<{ kind: string; parent: number | null; before: number[]; after: number[] }> = [];

  await page.route('**/api/products', (route) => route.fulfill({ json: serverProducts }));
  await page.route('**/api/admin/order', (route) => {
    const body = route.request().postDataJSON();
    writes.push(body);
    if (body.kind === 'products') {
      body.after.forEach((id: number, idx: number) => {
        const match = serverProducts.find((p) => p.id === id);
        if (match) match.sort_position = idx + 1;
      });
    }
    return route.fulfill({ json: { updated: body.after.length } });
  });

  await page.goto('/admin.html');
  await page.selectOption('#fCategory', '103');

  // Clean active reorder mode: Save disabled, Exit visible, row actions enabled
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-state', 'active');
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-dirty', 'false');
  await expect(page.locator('#saveProductOrderBtn')).toBeDisabled();
  await expect(page.locator('#exitOrderModeBtn')).toBeVisible();
  await expect(page.locator('#heroNewProductBtn')).toBeEnabled();
  await expect(page.locator('#productsTableBody [data-edit-prod]').first()).toBeEnabled();
  await expect(page.locator('#productsTableBody [data-toggle-published]').first()).toBeEnabled();

  // Move product 1 down once, then back up -> no-op clears dirty state automatically
  await page.click('#productsTableBody [data-order-id="1"] [data-step="1"]');
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-dirty', 'true');
  await expect(page.locator('#saveProductOrderBtn')).toBeEnabled();
  await expect(page.locator('#discardProductOrderBtn')).toBeVisible();
  await expect(page.locator('#heroNewProductBtn')).toBeDisabled();
  await expect(page.locator('#productsTableBody [data-edit-prod]').first()).toBeDisabled();
  await expect(page.locator('#productsTableBody [data-dup-prod]').first()).toBeDisabled();
  await expect(page.locator('#productsTableBody [data-del-prod]').first()).toBeDisabled();
  await expect(page.locator('#productsTableBody [data-toggle-published]').first()).toBeDisabled();
  await expect(page.locator('#productsTableBody [data-toggle-featured]').first()).toBeDisabled();
  expect(writes).toEqual([]);

  await page.click('#productsTableBody [data-order-id="1"] [data-step="-1"]');
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-dirty', 'false');
  await expect(page.locator('#saveProductOrderBtn')).toBeDisabled();
  await expect(page.locator('#exitOrderModeBtn')).toBeVisible();
  await expect(page.locator('#productsTableBody [data-edit-prod]').first()).toBeEnabled();

  // Make multiple moves: [1,2,3] -> [2,3,1] -> [3,2,1]
  await page.click('#productsTableBody [data-order-id="1"] [data-step="1"]');
  await page.click('#productsTableBody [data-order-id="1"] [data-step="1"]');
  await page.click('#productsTableBody [data-order-id="3"] [data-step="-1"]');
  expect(writes).toEqual([]);

  const idsBeforeSave = await page
    .locator('#productsTableBody tr')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-order-id')));
  expect(idsBeforeSave).toEqual(['3', '2', '1']);
  await expect(page.locator('#productsTableBody tr.is-order-moved')).toHaveCount(2);
  await expect(page.locator('#productsTableBody [data-order-id="3"] .order-moved-badge')).toContainText('antes #3');
  await expect(page.locator('#productsTableBody [data-order-id="1"] .order-moved-badge')).toContainText('antes #1');

  // Discard restores [1,2,3] with zero network requests
  await page.click('#discardProductOrderBtn');
  await expect(page.locator('#toast')).toContainText('Cambios descartados');
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-dirty', 'false');
  const idsAfterDiscard = await page
    .locator('#productsTableBody tr')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-order-id')));
  expect(idsAfterDiscard).toEqual(['1', '2', '3']);
  expect(writes).toEqual([]);

  // Move again and click Save -> single atomic PATCH, stays in clean reorder mode
  await page.click('#productsTableBody [data-order-id="1"] [data-step="1"]');
  await page.click('#productsTableBody [data-order-id="1"] [data-step="1"]');
  await page.click('#saveProductOrderBtn');

  await expect(page.locator('#toast')).toContainText('Orden guardado');
  expect(writes).toEqual([{ kind: 'products', parent: 103, before: [1, 2, 3], after: [2, 3, 1] }]);

  // Stays in clean reorder mode with updated order and re-enabled row actions
  await expect(page.locator('#fCategory')).toHaveValue('103');
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-state', 'active');
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-dirty', 'false');
  await expect(page.locator('#saveProductOrderBtn')).toBeDisabled();
  await expect(page.locator('#exitOrderModeBtn')).toBeVisible();
  await expect(page.locator('#productsTableBody [data-edit-prod]').first()).toBeEnabled();
  const idsAfterSave = await page
    .locator('#productsTableBody tr')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-order-id')));
  expect(idsAfterSave).toEqual(['2', '3', '1']);
});

test('products batch reorder preserves draft on network/500 error for retry, handles 409 conflict, and guards unsaved navigation', async ({
  page,
}) => {
  await setupOrderingCatalog(page);
  let mode: '500' | '409' | 'ok' = '500';
  let attempts = 0;

  await page.route('**/api/admin/order', (route) => {
    attempts += 1;
    if (mode === '500') {
      return route.fulfill({ status: 500, json: { error: 'Temporary failure' } });
    }
    if (mode === '409') {
      return route.fulfill({ status: 409, json: { error: 'List changed' } });
    }
    return route.fulfill({ json: { updated: 2 } });
  });

  await page.goto('/admin.html');
  await page.selectOption('#fCategory', '103');
  await page.click('#productsTableBody [data-order-id="1"] [data-step="1"]');

  // 1. Guard prevents accidental filter change, sidebar switch, and beforeunload
  const prevented = await page.evaluate(() => {
    const ev = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(ev);
    return ev.defaultPrevented;
  });
  expect(prevented).toBe(true);

  page.once('dialog', async (dialog) => {
    expect(dialog.message()).toContain('cambios de orden sin guardar');
    await dialog.dismiss();
  });
  await page.selectOption('#fStatus', 'published');
  await expect(page.locator('#fStatus')).toHaveValue('');
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-dirty', 'true');

  page.once('dialog', async (dialog) => {
    await dialog.dismiss();
  });
  await page.click('[data-view="subcategories"]');
  await expect(page.locator('#view-products')).toBeVisible();
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-dirty', 'true');

  // 2. 500 error keeps draft intact for retry
  await page.click('#saveProductOrderBtn');
  await expect(page.locator('#toast')).toContainText('No se pudo guardar el orden');
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-dirty', 'true');
  const idsAfter500 = await page
    .locator('#productsTableBody tr')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-order-id')));
  expect(idsAfter500).toEqual(['2', '1', '3']);

  // 3. 409 conflict reloads server state and resets dirty draft
  mode = '409';
  await page.click('#saveProductOrderBtn');
  await expect(page.locator('#toast')).toContainText('La lista cambió');
  await expect(page.locator('#orderBanner')).toHaveAttribute('data-order-dirty', 'false');
  const idsAfter409 = await page
    .locator('#productsTableBody tr')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-order-id')));
  expect(idsAfter409).toEqual(['1', '2', '3']);
  expect(attempts).toBe(2);
});

test('Subcategorías and Industrias support batch save, multi-group edits, discard, row-action locking, and mobile Axe AA while dirty', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const sample = createMockCatalogPayload();
  const node = (id: number, parent_id: number, slug: string, name: string, sort_position: number) => ({
    id,
    parent_id,
    slug,
    name,
    sort_position,
    image_url: null,
  });
  const categories = [
    ...sample.categories.filter((c) => !c.parent_id),
    node(102, 10, 'familia-termometros', 'Termómetros', 1),
    node(105, 10, 'familia-barometros', 'Barómetros', 2),
    node(103, 102, 'tipo-termometros-ambiente', 'De ambiente', 1),
    node(104, 102, 'tipo-termometros-refrigeracion', 'Para refrigeración', 2),
    node(106, 105, 'tipo-barometros-pared', 'De pared', 1),
    node(15, 20, 'lupas', 'Lupas', 1),
    node(130, 15, 'tipo-lupas-cuentahilos', 'Cuentahílos', 1),
  ];
  const products = sample.products.slice(0, 3).map((item) => ({
    ...item,
    category_ids: [103],
  }));

  const writes: Array<{ kind: string; parent: number | null; before: number[]; after: number[] }> = [];
  await mockCatalogApi(page, { products });
  await page.route('**/api/categories?**', (route) => route.fulfill({ json: categories }));
  await page.route('**/api/admin/order', (route) => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { updated: 2 } });
  });
  await mockAdminSession(page);

  await page.goto('/admin.html');

  // Open mobile nav and go to Subcategorías
  await page.click('#openRailBtn');
  await page.click('[data-view="subcategories"]');

  await expect(page.locator('#subcatOrderBanner')).toHaveAttribute('data-order-dirty', 'false');
  await expect(page.locator('#saveSubcatOrderBtn')).toBeDisabled();
  await expect(page.locator('#discardSubcatOrderBtn')).toBeHidden();

  // Reorder BOTH families (parent 10) and leaves inside family 102 (parent 102) before saving
  await page.click('#subcatListMedicion [data-order-id="102"] [data-step="1"]');
  await page.click('#subcatListMedicion [data-order-id="103"] [data-step="1"]');
  expect(writes).toEqual([]);

  await expect(page.locator('#subcatOrderBanner')).toHaveAttribute('data-order-dirty', 'true');
  await expect(page.locator('#saveSubcatOrderBtn')).toBeEnabled();
  await expect(page.locator('#discardSubcatOrderBtn')).toBeVisible();
  await expect(page.locator('[data-edit-sub="103"]')).toBeDisabled();
  await expect(page.locator('[data-order-sub-products="103"]')).toBeDisabled();
  await expect(page.locator('#addSubcatForm button[type="submit"]')).toBeDisabled();

  // Check mobile overflow & Axe AA while Subcategorías is dirty
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  let axe = await new AxeBuilder({ page })
    .include('#view-subcategories')
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  // Save commits both modified parent groups
  await page.click('#saveSubcatOrderBtn');
  await expect(page.locator('#toast')).toContainText('Orden guardado');
  expect(writes).toEqual([
    { kind: 'categories', parent: 10, before: [102, 105], after: [105, 102] },
    { kind: 'categories', parent: 102, before: [103, 104], after: [104, 103] },
  ]);
  await expect(page.locator('#subcatOrderBanner')).toHaveAttribute('data-order-dirty', 'false');
  await expect(page.locator('#saveSubcatOrderBtn')).toBeDisabled();
  await expect(page.locator('[data-edit-sub="103"]')).toBeEnabled();

  // Switch to Industrias
  await page.click('#openRailBtn');
  await page.click('[data-view="industries"]');

  await expect(page.locator('#industryOrderBanner')).toHaveAttribute('data-order-dirty', 'false');
  await expect(page.locator('#saveIndustryOrderBtn')).toBeDisabled();

  await page.click('#industriesManageList [data-order-id="101"] [data-step="-1"]');
  await page.click('#industriesManageList [data-order-id="103"] [data-step="-1"]');
  expect(writes).toHaveLength(2);

  await expect(page.locator('#industryOrderBanner')).toHaveAttribute('data-order-dirty', 'true');
  await expect(page.locator('#saveIndustryOrderBtn')).toBeEnabled();
  await expect(page.locator('#industriesManageList [data-edit-ind]').first()).toBeDisabled();
  await expect(page.locator('#industriesManageList [data-del-ind]').first()).toBeDisabled();
  await expect(page.locator('#addIndustryForm button[type="submit"]')).toBeDisabled();

  // Check mobile overflow & Axe AA while Industrias is dirty
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  axe = await new AxeBuilder({ page })
    .include('#view-industries')
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(axe.violations).toEqual([]);

  // Discard and verify clean state
  await page.click('#discardIndustryOrderBtn');
  await expect(page.locator('#industryOrderBanner')).toHaveAttribute('data-order-dirty', 'false');
  await expect(page.locator('#industriesManageList [data-edit-ind]').first()).toBeEnabled();

  // Move and save Industrias
  await page.click('#industriesManageList [data-order-id="101"] [data-step="-1"]');
  await page.click('#saveIndustryOrderBtn');
  await expect(page.locator('#toast')).toContainText('Orden guardado');
  expect(writes[2]).toEqual({
    kind: 'industries',
    parent: null,
    before: [100, 101, 102, 103],
    after: [101, 100, 102, 103],
  });
  await expect(page.locator('#industryOrderBanner')).toHaveAttribute('data-order-dirty', 'false');
  await expect(page.locator('#saveIndustryOrderBtn')).toBeDisabled();
});
