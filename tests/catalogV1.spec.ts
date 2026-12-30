import { expect, test, type Page } from '@playwright/test';
import { createMockCatalogPayload, mockAdminSession, mockCatalogApi } from './fixtures/catalogMock';

async function v1(page: Page) {
  const sample = createMockCatalogPayload();
  const node = (id: number, parent_id: number, slug: string, name: string) =>
    ({ id, parent_id, slug, name, sort_position: id, image_url: null });
  const categories = [
    ...sample.categories.filter(c => !c.parent_id),
    node(102, 10, 'familia-termometros', 'Termómetros'),
    node(103, 102, 'tipo-termometros-de-ambiente-y-ventana', 'De ambiente y ventana'),
    node(104, 102, 'tipo-termometros-para-refrigeracion', 'Para refrigeración'),
    node(15, 20, 'lupas', 'Lupas'),
    node(130, 15, 'tipo-lupas-cuentahilos', 'Cuentahílos'),
    node(131, 15, 'tipo-lupas-fresnel', 'Fresnel'),
  ];
  const tags = ['analogicos','digitales','base-de-madera','base-de-plastico','con-luz-led','interior']
    .map((slug, i) => ({ id: i + 1, name: slug, slug }));
  const products = [[1,3,6],[1,4],[2],[2],[5],[]].map((tag_ids, i) => ({
    ...sample.products[i]!, tag_ids, category_ids: [i < 3 ? 103 : i === 3 ? 104 : 130],
    legacy_id: [3221,3181,3143,3158,3685,3539][i]!,
  }));
  await mockCatalogApi(page, { products });
  await page.route('**/api/categories?**', route => route.fulfill({ json: categories }));
  await page.route('**/api/tags?**', route => route.fulfill({ json: tags }));
}

test('reading type keeps only the last choice and can be cleared', async ({ page }) => {
  await v1(page);
  await page.goto('/catalogo.html?cat=familia-termometros&f=lectura.digitales&f=lectura.analogicos');
  const analog = page.locator('[data-facet="lectura"][data-option="1"]');
  const digital = page.locator('[data-facet="lectura"][data-option="2"]');
  await expect(analog).toHaveAttribute('aria-pressed', 'true');
  await expect(digital).toHaveAttribute('aria-pressed', 'false');
  await digital.click();
  await expect(analog).toHaveAttribute('aria-pressed', 'false');
  expect(new URL(page.url()).searchParams.getAll('f')).toEqual(['lectura.digitales']);
  await analog.click();
  await expect(digital).toHaveAttribute('aria-pressed', 'false');
  expect(new URL(page.url()).searchParams.getAll('f')).toEqual(['lectura.analogicos']);
  await analog.click();
  await expect(page.locator('#resultsCount')).toContainText('4 instrumentos');
});

test('V1 scopes filters, intersects groups, restores history and honors archived URLs', async ({ page }) => {
  await v1(page);
  await page.goto('/catalogo.html?cat=familia-termometros');
  const results = page.locator('#resultsCount');
  await expect(results).toContainText('4 instrumentos');
  await page.locator('[data-cat-id="103"]').click();
  await expect(page.locator('#tagHeading')).toBeHidden();
  await page.getByRole('button', { name: 'Analógico 2' }).click();
  await page.getByRole('button', { name: 'Madera 1' }).click();
  await expect(results).toContainText('1 instrumento');
  expect(new URL(page.url()).searchParams.getAll('f')).toEqual(['lectura.analogicos','base.base-de-madera']);
  await page.reload();
  await expect(results).toContainText('1 instrumento');
  await page.getByRole('button', { name: 'Plástico 1' }).click();
  await expect(results).toContainText('2 instrumentos');
  await page.goBack();
  await expect(results).toContainText('1 instrumento');
  await page.locator('[data-cat-id="15"]').click();
  await expect(results).toContainText('2 instrumentos');
  await expect(page.locator('[data-facet="lectura"]')).toHaveCount(0);
  await page.locator('[data-facet="luz"]').click();
  await expect(results).toContainText('1 instrumento');
  await page.goto('/catalogo.html?cat=termometros-analogicos&tag=base-de-madera');
  await expect(results).toContainText('1 instrumento');
  await page.goto('/catalogo.html?cat=termometros');
  await expect(results).toContainText('2 instrumentos');
});

test('V1 mobile opens a family, then closes the menu on a leaf', async ({ page }) => {
  await v1(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/catalogo.html');
  await page.click('#openFilterMobile');
  await page.locator('[data-cat-id="102"]').click();
  await expect(page.locator('#filterRail')).toBeVisible();
  await page.click('[data-cat-id="103"]');
  await expect(page.locator('#filterRail')).toBeHidden();
  await page.click('[data-option="2"]');
  await expect(page.locator('#resultsCount')).toContainText('1 instrumento');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('V1 admin sends only edited relations and preserves unrelated tags', async ({ page }) => {
  await v1(page);
  await mockAdminSession(page);
  const edits: unknown[] = [];
  await page.route('**/api/products/*', async route => {
    edits.push(route.request().postDataJSON());
    await route.fulfill({ json: {} });
  });
  await page.goto('/admin.html');
  const edit = page.locator('#productsTableBody [data-edit-prod="1"]');
  await edit.click();
  await expect(page.locator('#pFamily')).toHaveValue('102');
  await expect(page.locator('#pLeaf')).toHaveValue('103');
  await expect(page.locator('#pFilter-base')).toHaveValue('3');
  await page.selectOption('#pFilter-base', '4');
  await page.click('#saveProductBtn');
  await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);
  expect(edits).toEqual([{ tag_ids: [1,6,4] }]);
  await edit.click();
  await page.selectOption('#pLeaf', '104');
  page.once('dialog', dialog => dialog.accept());
  await page.click('#saveProductBtn');
  await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);
  expect(edits[1]).toEqual({ category_ids: [104], tag_ids: [1,6] });
  await page.click('[data-view="subcategories"]');
  await expect(page.locator('[data-del-sub="102"]')).toBeDisabled();
  await page.click('[data-edit-sub="103"]');
  await expect(page.locator('#editSubCat')).toHaveValue('102');
});

test('V1 product creation ignores filters from a discarded branch', async ({ page }) => {
  await v1(page);
  await mockAdminSession(page);
  const writes: object[] = [];
  await page.route('**/api/products', route => {
    if (route.request().method() !== 'POST') return route.fallback();
    writes.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: {} });
  });
  await page.goto('/admin.html');
  await page.click('#heroNewProductBtn');
  await page.fill('#pName', 'Prueba');
  await page.selectOption('#pFamily', '102');
  await page.selectOption('#pLeaf', '103');
  await page.selectOption('#pFilter-lectura', '2');
  await page.check('[name="pCategory"][value="optica"]');
  await page.selectOption('#pFamily', '15');
  await page.selectOption('#pLeaf', '130');
  await page.check('#pFilter-luz');
  await page.click('#saveProductBtn');
  await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);
  expect(writes).toMatchObject([{ category_ids: [130], tag_ids: [5] }]);
});

test('admin filters every level and moves only complete product sets', async ({ page }) => {
  await v1(page);
  await mockAdminSession(page);
  const writes: object[] = [];
  await page.route('**/api/admin/order', route => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { updated: 2 } });
  });
  await page.goto('/admin.html');
  const category = page.locator('#fCategory');
  const rows = page.locator('#productsTableBody tr');
  await expect(category.locator('option')).toHaveCount(10);
  await category.selectOption('10');
  await expect(rows).toHaveCount(4);
  await category.selectOption('102');
  await expect(rows).toHaveCount(4);
  await expect(rows.locator('[data-step]')).toHaveCount(0);
  await category.selectOption('103');
  await expect(rows).toHaveCount(3);
  await page.selectOption('#fStatus','published');
  await expect(rows.locator('[data-step]')).toHaveCount(0);
  await page.selectOption('#fStatus','');
  await rows.first().locator('.order-handle').dragTo(rows.last());
  expect(writes).toEqual([]);
  await page.click('#saveProductOrderBtn');
  await expect(page.locator('#toast')).toContainText('Orden guardado');
  expect(writes).toEqual([{kind:'products',parent:103,before:[1,2,3],after:[2,3,1]}]);
  await expect(category).toHaveValue('103');
  await page.click('[data-view=subcategories]');
  await page.click('[data-order-id="103"] [data-step="1"]');
  expect(writes).toHaveLength(1);
  await page.click('#saveSubcatOrderBtn');
  await expect.poll(() => writes[1]).toEqual({kind:'categories',parent:102,before:[103,104],after:[104,103]});
  await page.click('[data-view=industries]');
  await page.click('#industriesManageList [data-order-id="101"] [data-step="-1"]');
  expect(writes).toHaveLength(2);
  await page.click('#saveIndustryOrderBtn');
  await expect.poll(() => writes[2]).toEqual({kind:'industries',parent:null,before:[100,101,102,103],after:[101,100,102,103]});
});
