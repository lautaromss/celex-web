import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { createMockCatalogPayload, mockAdminSession, mockCatalogApi } from './fixtures/catalogMock';

const file = 'public/assets/products/13-300x300.png';

test('product images preview locally and upload once even when saving must be retried', async ({
  page,
}) => {
  const { products } = createMockCatalogPayload();
  const product = products[0]!;
  const secondary = { ...product.images[0]!, id: 900, is_primary: false, sort_position: 1 };
  secondary.url = products[1]!.images[0]!.url;
  secondary.alt_text = 'Vista lateral';
  product.images.push(secondary);
  await mockCatalogApi(page, { products });
  await mockAdminSession(page);
  const url = 'https://example.com/products/new.png';
  let uploads = 0;
  let saves = 0;
  await page.route(url, (route) => route.fulfill({ path: file }));
  await page.route('**/api/images', (route) => {
    uploads++;
    expect(route.request().headers()['content-type']).toBe('image/png');
    expect(route.request().postDataBuffer()?.equals(readFileSync(file))).toBe(true);
    return route.fulfill({ status: 201, json: { url } });
  });
  await page.route('**/api/products/' + product.id, (route) => {
    saves++;
    const { images } = route.request().postDataJSON();
    expect(images).toHaveLength(2);
    expect(images[0]).toMatchObject({ is_primary: true, url });
    expect(images[1]).toMatchObject({
      is_primary: false,
      url: secondary.url,
      alt_text: 'Vista lateral',
    });
    return saves === 1 ? route.fulfill({ status: 409, json: {} }) : route.fulfill({ json: {} });
  });

  await page.goto('/admin.html');
  const edit = page.locator('#productsTableBody [data-edit-prod]').first();
  await edit.click();
  const picker = page.locator('#pImageFile');
  await picker.setInputFiles({
    name: 'bad.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg/>'),
  });
  await expect(page.locator('#imageStatus')).toContainText('JPG');
  await picker.setInputFiles(file);
  await expect(page.locator('#imageGallery img').last()).toHaveAttribute('src', /^blob:/);
  page.once('dialog', (dialog) => dialog.accept());
  await page.click('#cancelDrawerBtn');
  await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);
  expect(uploads).toBe(0);
  await edit.click();
  await expect(page.locator('#imageGallery img').first()).toHaveAttribute(
    'src',
    product.images[0]!.url,
  );
  await picker.setInputFiles(file);
  await page.getByRole('button', { name: 'Quitar imagen 1' }).click();
  await page.getByRole('button', { name: 'Subir imagen 2' }).click();
  await page.getByRole('radio', { name: 'Imagen 1 principal' }).click();
  await page.click('#saveProductBtn');
  await expect(page.locator('#formError')).toContainText('Ya existe');
  await page.click('#saveProductBtn');
  await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);
  expect(saves).toBe(2);
  expect(uploads).toBe(1);
});

test('failed upload keeps the local preview and blocks the product write', async ({ page }) => {
  await mockCatalogApi(page);
  await mockAdminSession(page);
  await page.route('**/api/images', (route) => route.fulfill({ status: 503, json: {} }));
  const writes: string[] = [];
  page.on('request', (req) => {
    if (req.method() === 'PATCH') writes.push(req.url());
  });
  await page.goto('/admin.html');
  await page.locator('#productsTableBody [data-edit-prod]').first().click();
  await page.setInputFiles('#pImageFile', file);
  await page.click('#saveProductBtn');
  await expect(page.locator('#formError')).toContainText('No se pudo subir');
  await expect(page.locator('#imageGallery img').last()).toHaveAttribute('src', /^blob:/);
  await expect(page.locator('#saveProductBtn')).toBeEnabled();
  expect(writes).toEqual([]);
});

test('gallery saves order, an independent primary, and an empty selection on mobile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { products } = createMockCatalogPayload();
  const product = products[0]!;
  const existing = product.images[0]!.url;
  const added = [products[1]!.images[0]!.url, products[2]!.images[0]!.url];
  await mockCatalogApi(page, { products });
  await mockAdminSession(page);
  let uploads = 0;
  await page.route('**/api/images', (route) =>
    route.fulfill({ status: 201, json: { url: added[uploads++] } }),
  );
  await page.route('**/api/products/' + product.id, (route) => {
    product.images = route.request().postDataJSON().images;
    return route.fulfill({ json: product });
  });
  await page.goto('/admin.html');
  const edit = page.locator('#mobileProductsList [data-edit-prod]').first();
  await edit.click();
  await page.setInputFiles('#pImageFile', [file, 'public/assets/products/galileo-lupa-led.jpg']);
  await expect(page.locator('.gallery-item')).toHaveCount(3);
  await page.click('[data-index="2"] input[type="radio"]');
  await page.click('[data-index="0"] [data-move="1"]');
  await expect(page.locator('[data-index="2"] input[type="radio"]')).toBeChecked();
  await page.click('#saveProductBtn');
  await expect(page.locator('#mobileProductsList img').first()).toHaveAttribute('src', added[1]);
  expect(product.images.map((img) => img.url)).toEqual([added[0], existing, added[1]]);
  expect(product.images.map((img) => img.sort_position)).toEqual([0, 1, 2]);
  expect(product.images.map((img) => img.is_primary)).toEqual([false, false, true]);
  await page.reload();
  await edit.click();
  await expect(page.locator('[data-index="2"] input[type="radio"]')).toBeChecked();
  await page.click('[data-index="2"] [data-remove]');
  await expect(page.locator('[data-index="0"] input[type="radio"]')).toBeChecked();
  await page.click('[data-index="0"] [data-remove]');
  await page.click('[data-index="0"] [data-remove]');
  await page.click('#saveProductBtn');
  await expect(page.locator('#mobileProductsList .prod-thumb').first().locator('img')).toHaveCount(
    0,
  );
  expect(product.images).toEqual([]);
  expect(uploads).toBe(2);
});

test('drag sorting and a partial upload retry keep the selected cover', async ({ page }) => {
  await mockCatalogApi(page);
  await mockAdminSession(page);
  const sent: string[] = [];
  await page.route('**/api/images', (route) => {
    const type = route.request().headers()['content-type']!;
    sent.push(type);
    return sent.length === 2
      ? route.fulfill({ status: 503, json: {} })
      : route.fulfill({ json: { url: 'https://example.com/' + type } });
  });
  let saved;
  await page.route('**/api/products/*', (route) => {
    saved = route.request().postDataJSON().images;
    return route.fulfill({ json: {} });
  });
  await page.goto('/admin.html');
  await page.locator('#productsTableBody [data-edit-prod]').first().click();
  await page.setInputFiles('#pImageFile', [file, 'public/assets/products/galileo-lupa-led.jpg']);
  await page.locator('[data-index="0"]').dragTo(page.locator('[data-index="2"]'));
  await expect(page.locator('[data-index="2"] input[type="radio"]')).toBeChecked();
  await page.click('#saveProductBtn');
  await expect(page.locator('#formError')).toContainText('No se pudo subir');
  expect(saved).toBeUndefined();
  await page.click('#saveProductBtn');
  await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);
  expect(sent).toEqual(['image/png', 'image/jpeg', 'image/jpeg']);
  expect(saved).toMatchObject([{ is_primary: false }, { is_primary: false }, { is_primary: true }]);
});

test('gallery enforces the 30 image limit, catches duplicate content and can reset', async ({
  page,
}) => {
  await mockAdminSession(page);
  await mockCatalogApi(page);
  let writes = 0;
  await page.route('**/api/products/*', (route) => {
    writes++;
    return route.fulfill({ json: {} });
  });
  await page.route('**/api/images', (route) =>
    route.fulfill({ json: { url: 'https://example.com/identical.png' } }),
  );
  await page.goto('/admin.html');
  await page.locator('#productsTableBody [data-edit-prod]').first().click();
  const picker = page.locator('#pImageFile');
  const original = await page.locator('#imageGallery img').getAttribute('src');
  const png = readFileSync(file);
  const batch = Array.from({ length: 30 }, (_, i) => ({
    name: i + '.png',
    mimeType: 'image/png',
    buffer: png,
  }));
  await picker.setInputFiles(batch);
  await expect(page.locator('#imageStatus')).toContainText('30 imágenes');
  await expect(page.locator('#imageGallery li')).toHaveCount(1);
  await picker.setInputFiles(batch.slice(1));
  await expect(page.locator('#imageCount')).toHaveText('30 de 30');
  await expect(page.locator('#pickImgBtn')).toBeDisabled();
  await page.click('#undoImgBtn');
  await picker.setInputFiles(batch.slice(0, 2));
  await page.click('#saveProductBtn');
  await expect(page.locator('#formError')).toContainText('2 y 3 son iguales');
  expect(writes).toBe(0);
  await page.click('#undoImgBtn');
  await expect(page.locator('#imageGallery img')).toHaveAttribute('src', original!);
});
