import { expect, test } from '@playwright/test';
import { createMockCatalogPayload, mockCatalogApi } from './fixtures/catalogMock';

test('catalog uses the CDN for R2 keys and previous uploads, preserving external images', async ({ page }) => {
  const { products } = createMockCatalogPayload();
  const cdn = 'https://staging.celex.com.ar/api/images';
  const legacy = 'https://pub-29851300e9324ee98cc150048ee23ec7.r2.dev';
  const external = legacy + '.example.org/external.png';
  products[0]!.images[0]!.url = 'products/relative.png';
  products[1]!.images[0]!.url = legacy + '/products/old.png?v=2';
  products[2]!.images[0]!.url = external;
  await mockCatalogApi(page, { products });
  await page.route('https://**/*.png*', route => route.fulfill({ path: 'public/assets/products/13-300x300.png' }));
  await page.goto('/catalogo.html');
  const cover = (id: number) => page.locator(`.product-card:has([data-quote-id="${id}"]) img`);
  await expect(cover(1)).toHaveAttribute('src', cdn + '/variants/v1/medium/products/relative.png.jpg');
  await expect(cover(2)).toHaveAttribute('src', cdn + '/products/old.png?v=2');
  await expect(cover(3)).toHaveAttribute('src', external);
});

for (const width of [1280, 375]) {
  test('catalog keeps the category above the enlarged photo at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await mockCatalogApi(page);
    await page.goto('/catalogo');
    const stage = page.locator('#product-photo-1');
    const label = stage.locator('.cat-pill-tag');
    const image = stage.locator('img');
    await expect(label).toBeVisible();
    await image.scrollIntoViewIfNeeded();
    await image.evaluate(img => (img as HTMLImageElement).decode());
    await image.hover();
    await image.evaluate(img => Promise.all(img.getAnimations().map(a => a.finished)));
    const tag = (await label.boundingBox())!;
    const photo = (await image.boundingBox())!;
    const frame = (await stage.boundingBox())!;
    expect(photo.height).toBeGreaterThan(200);
    expect(photo.y).toBeGreaterThan(tag.y + tag.height);
    expect(photo.y + photo.height).toBeLessThan(frame.y + frame.height);
  });

  test(
    'public photo gallery opens on the cover and follows saved order at ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 820 });
      const { products } = createMockCatalogPayload();
      const product = products[0]!;
      const pictures = products.slice(0, 5).map((p, i) => ({
        ...p.images[0]!,
        product_id: product.id,
        is_primary: i === 2,
        sort_position: i,
        alt_text: 'Vista ' + i,
      }));
      product.images = [...pictures].reverse();
      await mockCatalogApi(page, { products });
      await page.goto('/catalogo.html');
      const trigger = page.locator('.quote-trigger[data-quote-id="1"]');
      const img = page.locator('#mImg');
      await expect(
        page.locator('.product-card').filter({ has: trigger }).locator('img'),
      ).toHaveAttribute('src', pictures[2]!.url);
      const photo = page.getByRole('link', { name: 'Ver ficha de ' + product.name });
      await photo.locator('img').click();
      await expect(page.locator('#productTitle')).toHaveText(product.name);
      await expect(img).toHaveAttribute('src', pictures[2]!.url);
      await page.goBack();
      await expect(photo).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.locator('#sheetProduct')).toBeVisible();
      await page.click('#backCatalog');
      await trigger.click();
      await expect(img).toHaveAttribute('src', pictures[2]!.url);
      await expect(img).toHaveAttribute('alt', 'Vista 2');
      await expect(page.locator('#mImageCount')).toHaveText('1 de 5');
      const thumbs = page.locator('#mThumbnails button');
      await expect(thumbs).toHaveCount(5);
      await expect(thumbs.first()).toHaveAttribute('aria-current', 'true');
      await page.getByRole('button', { name: 'Imagen siguiente' }).click();
      await expect(img).toHaveAttribute('src', pictures[0]!.url);
      await thumbs.nth(2).click();
      await expect(img).toHaveAttribute('alt', 'Vista 1');
      await expect(thumbs.nth(2)).toHaveAttribute('aria-current', 'true');
      await page.keyboard.press('ArrowRight');
      await expect(img).toHaveAttribute('alt', 'Vista 3');
      await page.keyboard.press('ArrowLeft');
      await expect(img).toHaveAttribute('alt', 'Vista 1');
      await thumbs.first().click();
      await page.getByRole('button', { name: 'Imagen anterior' }).click();
      await expect(img).toHaveAttribute('src', pictures[4]!.url);
      await expect(thumbs.last()).toBeInViewport({ ratio: 0.95 });
      expect(
        await page.locator('.sheet').evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBe(0);
      await page.click('#mNext');
      await expect(img).toHaveAttribute('src', pictures[2]!.url);
      await page.click('#mNext');
      await page.goBack();
      await expect(trigger).toBeFocused();
      await trigger.click();
      await expect(img).toHaveAttribute('src', pictures[2]!.url);
      await page.click('#backCatalog');
      await page.click('.quote-trigger[data-quote-id="2"]');
      await expect(page.locator('#mNext')).toBeHidden();
      await expect(page.locator('#mThumbnails')).toBeHidden();
      await expect(img).toHaveAttribute('src', products[1]!.images[0]!.url);
      await page.click('#backCatalog');
      await page.click('.quote-trigger[data-quote-id="6"]');
      await expect(page.locator('#mImageStage')).toHaveText('Sin imagen');
      await expect(page.locator('#mPrev')).toBeHidden();
      await expect(img).toHaveCount(0);
    },
  );
}

test('skips unsafe images, falls back to saved order and lets users leave a broken photo', async ({
  page,
}) => {
  const { products } = createMockCatalogPayload();
  const product = products[0]!;
  const photo = product.images[0]!;
  product.images = [
    { ...photo, is_primary: false, sort_position: 3, url: 'https://example.invalid/missing.jpg' },
    { ...photo, url: 'javascript:alert(1)' },
    { ...photo, is_primary: false, sort_position: 1, alt_text: null },
  ];
  await mockCatalogApi(page, { products: [product] });
  await page.route('https://example.invalid/**', (route) => route.abort());
  await page.goto('/catalogo.html');
  await page.click('.quote-trigger[data-quote-id="1"]');
  await expect(page.locator('#mThumbnails button')).toHaveCount(2);
  await expect(page.locator('#mImg')).toHaveAttribute('src', photo.url);
  await expect(page.locator('#mImg')).toHaveAttribute('alt', product.name);
  await page.click('#mNext');
  await expect(page.locator('#mImageStage')).toHaveText('Imagen no disponible');
  await page.click('#mPrev');
  await expect(page.locator('#mImg')).toHaveAttribute('src', photo.url);
});
