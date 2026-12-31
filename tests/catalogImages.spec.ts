import { expect, test } from '@playwright/test';
import { catalogCardUrl, imageUrl } from '../src/api/imageUrl';
import worker from '../src/worker';
import { createMockCatalogPayload, mockCatalogApi } from './fixtures/catalogMock';

const base = 'https://staging.celex.com.ar/api/images';
const prefix = base + '/variants/v1/medium/';
const payload = createMockCatalogPayload();
const products = payload.products.slice(0, 2).map((product, i) => ({
  ...product,
  images: [{ ...product.images[0]!, url: i ? 'products/new.webp' : '1.png' }],
}));

test('catalogue cards use only managed variants in server HTML', async () => {
  const old = imageUrl('https://pub-29851300e9324ee98cc150048ee23ec7.r2.dev/1.png', base);
  expect(catalogCardUrl(old!, base)).toBe(prefix + '1.png.jpg');
  for (const url of ['https://other.test/1.png', base + '/brands/test.png', base + '/1.png?sig=1'])
    expect(catalogCardUrl(url, base)).toBe(url);

  const response = await worker.fetch(new Request('https://staging.celex.com.ar/catalogo'), {
    IMAGE_BASE_URL: base,
    ASSETS: { fetch: async () => new Response('<div id="productsGrid"></div>') },
    API: { fetch: async req => {
      expect(new URL(req.url).pathname).toBe('/api/catalog');
      return Response.json({
        total: 2, totalPages: 1, categories: payload.categories.map(c => ({ ...c, count: 2 })),
        products: products.map(p => ({ id: p.id, slug: p.slug, name: p.name, industries: [], image: p.images[0]!.url })),
      });
    } },
  });
  const html = await response.text();
  expect(html).toContain('src="' + prefix + '1.png.jpg"');
  expect(html).toContain('src="' + prefix + 'products/new.webp.jpg"');
  expect(html).not.toContain('src="' + base + '/1.png"');
});

test('client uses a medium JPEG and falls back only for the missing variant', async ({ page }) => {
  await mockCatalogApi(page, { products });
  const requested: string[] = [];
  await page.route(base + '/**', route => {
    const url = route.request().url();
    requested.push(url);
    if (url === prefix + 'products/new.webp.jpg') return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' });
  });
  await page.goto('/catalogo');
  await expect(page.locator('#product-photo-1 img')).toHaveAttribute('src', prefix + '1.png.jpg');
  await expect(page.locator('#product-photo-2 img')).toHaveAttribute('src', base + '/products/new.webp');
  expect(requested).toContain(prefix + 'products/new.webp.jpg');
  expect(requested).not.toContain(base + '/1.png');
});
