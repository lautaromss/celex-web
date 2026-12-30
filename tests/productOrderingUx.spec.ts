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
