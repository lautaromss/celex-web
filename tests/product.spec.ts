import { expect, test } from '@playwright/test';
import { createMockCatalogPayload, mockCatalogApi } from './fixtures/catalogMock';
import worker from '../src/worker';

for (const width of [390, 1366]) {
  test('restores the filtered second page and exact scroll position at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    const sample = createMockCatalogPayload().products[0]!;
    const products = Array.from({ length: 48 }, (_, i) => ({
      ...sample, id: i + 1, slug: 'instrumento-' + i, name: 'Instrumento ' + i,
    }));
    await mockCatalogApi(page, { products, delayMs: 80 });
    await page.goto('/catalogo.html?cat=termohigrometros&brand=tfa-germany&q=Instrumento&sort=name&page=2');
    const link = page.locator('.quote-trigger').nth(13);
    await link.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.evaluate(() => document.fonts.ready);
    const original = page.url();
    expect(original).toContain('page=2');
    for (const way of ['browser', 'link']) {
      // Measure on activation, after browser scrolling and lazy image layout.
      await link.evaluate(el => el.addEventListener('click', () => {
        sessionStorage.setItem('clickedAt', String(scrollY));
      }, { once: true }));
      await link.click();
      await expect(page.locator('#productTitle')).toHaveText(/Instrumento/);
      await expect(page.locator('#relatedGrid a')).toHaveCount(3);
      if (way === 'browser') await page.goBack();
      else await page.locator('#backCatalog').click();
      await expect(page).toHaveURL(original);
      await expect(link).toBeFocused();
      await expect(page.locator('#searchInput')).toHaveValue('Instrumento');
      await expect(page.locator('#sortSelect')).toHaveValue('name');
      const y = await page.evaluate(() => Number(sessionStorage.getItem('clickedAt')));
      expect(y).toBeGreaterThan(1000);
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(y);
    }
  });
}

test('Worker serves public product SEO before JavaScript runs and omits drafts', async ({ request, page }) => {
  const template = await (await request.get('/ficha.html')).text();
  const item = createMockCatalogPayload().products[0]!;
  item.name = 'Psicrómetro </script><script>window.bad=true</script>';
  item.images[0]!.url = 'products/psicrometro.jpg';
  const url = 'https://example.org/producto/' + item.slug;
  const env = {
    ASSETS: { fetch: async () => new Response(template) },
    API: { fetch: async (req: Request) => {
      expect(req.headers.has('cookie')).toBe(false);
      expect(new URL(req.url).searchParams.get('slug')).toBe(item.slug);
      return Response.json([item]);
    } },
    IMAGE_BASE_URL: 'https://images.celex.com.ar',
  };
  const response = await worker.fetch(new Request(url, { headers: { cookie: 'session=test' } }), env);
  expect(response.status).toBe(200);
  const html = await response.text();
  const result = await page.evaluate(source => {
    const doc = new DOMParser().parseFromString(source, 'text/html');
    return {
      title: doc.title, canonical: doc.querySelector('link[rel=canonical]')?.getAttribute('href'),
      description: doc.querySelector('meta[name=description]')?.getAttribute('content'),
      image: doc.querySelector('meta[property="og:image"]')?.getAttribute('content'),
      robots: doc.querySelector('meta[name=robots]')?.getAttribute('content'),
      schema: JSON.parse(doc.querySelector('script[type="application/ld+json"]')!.textContent!),
      embedded: JSON.parse(doc.getElementById('productData')!.textContent!),
    };
  }, html);
  expect(result.title).toContain(item.name);
  expect(result.canonical).toBe('https://www.celex.com.ar/producto/' + item.slug);
  expect(result.description).toContain('Registrador profesional');
  expect(result.description).not.toContain('window');
  expect(result.image).toBe(env.IMAGE_BASE_URL + '/products/psicrometro.jpg');
  expect(result.robots).toBeUndefined();
  expect(result.schema).toMatchObject({ '@type': 'Product', sku: item.sku, name: item.name });
  expect(result.embedded).toEqual(item);
  expect(html).not.toContain('<script>window.bad');
  item.published = false;
  const missing = await worker.fetch(new Request(url), env);
  expect(missing.status).toBe(404);
  expect(await missing.text()).not.toContain('Psicrómetro');
});

test('catalog, related products and history reuse one document and the loaded records', async ({ page }) => {
  const { products } = createMockCatalogPayload();
  const first = products[0]!;
  const second = products[1]!;
  second.category_ids = first.category_ids;
  await mockCatalogApi(page, { products });
  await page.goto('/catalogo.html?q=KlimaLogg');
  const link = page.locator('#productsGrid .product-name a');
  await expect(link).toBeVisible();
  const card = await link.elementHandle();
  const originalTitle = await page.title();
  const originalUrl = page.url();
  const requests: string[] = [];
  page.on('request', req => {
    if (req.isNavigationRequest() || new URL(req.url()).pathname.startsWith('/api/')) requests.push(req.url());
  });
  await link.click();
  await expect(page.locator('#productTitle')).toBeFocused();
  await expect(page.locator('#sheetStatus')).toBeHidden();
  await expect(page.locator('#catalogView')).toBeHidden();
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', 'https://www.celex.com.ar' + new URL(page.url()).pathname);
  await expect(page).toHaveTitle(new RegExp(first.name));
  await page.locator('#relatedGrid a').first().click();
  await expect(page.locator('#productTitle')).toHaveText(second.name);
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', 'https://www.celex.com.ar/producto/' + second.slug);
  const schema = await page.locator('script[type="application/ld+json"]').textContent();
  expect(JSON.parse(schema!)).toMatchObject({ name: second.name, url: 'https://www.celex.com.ar/producto/' + second.slug });
  await page.goBack();
  await expect(page.locator('#productTitle')).toHaveText(first.name);
  await page.goForward();
  await expect(page.locator('#productTitle')).toHaveText(second.name);
  await page.locator('#backCatalog').click();
  await expect(page).toHaveURL(originalUrl);
  await expect(page).toHaveTitle(originalTitle);
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', 'https://www.celex.com.ar/catalogo');
  await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0);
  await expect(link).toBeFocused();
  expect(await card.evaluate(el => el.isConnected)).toBe(true);
  expect(requests).toEqual([]);
});
