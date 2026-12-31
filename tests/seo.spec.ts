import { expect, test } from '@playwright/test';
import worker from '../src/worker';
import { createMockCatalogPayload, mockCatalogApi } from './fixtures/catalogMock';

const site = 'https://www.celex.com.ar';
const { categories, products, industries, brands } = createMockCatalogPayload();
const items = Array.from({ length: 25 }, (_, i) => ({
  ...products[0]!, id: i + 1, sort_position: i, slug: 'item-' + i,
  updated_at: '2026-12-20T12:30:00.000Z',
}));

function server(template = '', calls: string[] = []) {
  const env = {
    IMAGE_BASE_URL: 'https://images.celex.com.ar',
    ASSETS: { fetch: async () => new Response(template) },
    API: { fetch: async (req: Request) => {
      expect(req.headers.has('cookie')).toBe(false);
      const url = new URL(req.url);
      calls.push(url.pathname + url.search);
      if (url.pathname === '/api/catalog') {
        const limit = Number(url.searchParams.get('limit'));
        const start = (Number(url.searchParams.get('page')) - 1) * limit;
        if (start >= items.length) return new Response(null, { status: 404 });
        return Response.json({
          categories: categories.filter(c => [10, 11].includes(c.id)).map(c => ({
            ...c, count: items.length, slug: c.id === 11 ? 'familia-termohigrometros' : c.slug,
          })),
          total: items.length, totalPages: Math.ceil(items.length / limit),
          products: items.slice(start, start + limit).map(p => ({
            id: p.id, slug: p.slug, name: p.name, sku: p.sku, image: p.images[0]?.url ?? null,
            category: 'Termohigrómetros', brand: brands.find(b => b.id === p.brand_id)?.name,
            description: p.description, imageAlt: p.images[0]?.alt_text,
            industries: industries.filter(i => p.industry_ids.includes(i.id)),
          })),
        });
      }
      return Response.json(url.pathname === '/api/categories' ? categories :
        [...items, { ...items[0], published: false, slug: 'draft' }]);
    } },
  };
  return (path: string, host = site) => worker.fetch(
    new Request(host + path, { headers: { cookie: 'session=test' } }), env);
}

test('production redirects are permanent and preserve campaigns in one hop', async () => {
  const get = server();
  for (const [from, to] of [
    ['/producto/termometro-exterior-350a/', '/producto/termometro-exterior-con-sensor-350a'],
    ['/producto/unchanged/', '/producto/unchanged'],
    ['/catalogo.html?page=1', '/catalogo'],
    ['/categoria-producto/instrumentos-de-medicion/instrumentos-digitales/dataloggers/', '/catalogo/dataloggers'],
    ['/catalogo/registradores-de-datos', '/catalogo/dataloggers'],
    ['/categoria-producto/instrumentos-opticos/lupas/lupas-con-luz-led/', '/catalogo/lupas?f=luz.con-luz-led'],
    ['/etiqueta-producto/con-luz-led/', '/catalogo/lupas?f=luz.con-luz-led'],
    ['/categoria-producto/instrumentos-de-medicion/instrumentos-analogicos/termometros-analogicos/termometros-maxima-y-minima/', '/catalogo/termometros-de-maxima-y-minima'],
    ['/categoria-producto/instrumentos-opticos/telescopios/accesorios-de-telescopios', '/catalogo/accesorios-para-telescopios'],
    ['/catalogo/telescopios-y-accesorios?page=3&utm_source=mail', '/catalogo/telescopios?utm_source=mail'],
    ['/marca/tfa-germany/', '/catalogo?brand=tfa-germany'],
    ['/index.html', '/'],
    ['/admin/', '/admin'],
  ]) {
    const response = await get(from!, 'http://celex.com.ar');
    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe(site + to);
  }
  expect((await get('/catalogo/?utm_source=mail')).headers.get('location')).toBe(site + '/catalogo?utm_source=mail');
});

test('sitemap excludes drafts, filters and empty categories, with indexing restricted by host', async () => {
  const get = server();
  const xml = await (await get('/sitemap.xml')).text();
  expect(xml.match(/<loc>/g)).toHaveLength(29);
  expect(xml).toContain('<loc>' + site + '/catalogo/termohigrometros</loc>');
  expect(xml).toContain('<lastmod>2026-12-20T12:30:00.000Z</lastmod>');
  expect(xml).not.toMatch(/draft|lupas|<loc>[^<]*\?/);
  expect(await (await get('/robots.txt')).text()).toContain('Sitemap: ' + site + '/sitemap.xml');
  for (const path of ['/admin', '/admin/', '/admin.html']) expect((await get(path)).headers.get('X-Robots-Tag')).toBe('noindex');
  for (const host of ['https://staging.celex.com.ar', 'https://celex-web.example.workers.dev']) {
    expect((await get('/', host)).headers.get('X-Robots-Tag')).toBe('noindex');
  }
  expect((await get('/')).headers.has('X-Robots-Tag')).toBe(false);
});

test('category pages render a single page and load the full catalog once for filtering', async ({ request, page }) => {
  const template = await (await request.get('/catalogo.html')).text();
  const apiCalls: string[] = [];
  const get = server(template, apiCalls);
  const path = '/catalogo/termohigrometros?page=2';
  const html = await (await get(path)).text();
  expect(apiCalls).toEqual(['/api/catalog?page=1&limit=1', '/api/catalog?page=2&limit=24&category=familia-termohigrometros']);
  expect(html).not.toContain('catalogData');
  expect(html).toContain('href="' + site + path + '"');
  expect(html).toContain('href="/producto/item-24"');
  expect(html).toContain('Mostrando <strong>25–25</strong> de 25 instrumentos');
  expect(html).toContain('href="/catalogo/termohigrometros" data-page="1"');
  expect(html).not.toMatch(/draft|<script>window.__xss|href="\/producto\/item-23"/);
  expect((await get('/catalogo/missing')).status).toBe(404);
  expect((await get('/catalogo?page=3')).status).toBe(404);
  expect(await (await get('/catalogo?q=test')).text()).toContain('content="noindex,follow"');
  await mockCatalogApi(page, { products: items });
  const calls: string[] = [];
  page.on('request', r => { if (['/api/products', '/api/categories'].includes(new URL(r.url()).pathname)) calls.push(r.url()); });
  await page.route('**' + path.replace('?', '\\?'), route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto(path);
  await expect(page.locator('#searchInput')).toBeEnabled();
  await expect(page.locator('.quote-trigger')).toHaveCount(1);
  await expect(page.locator('.catalog-hero h1')).toContainText('Termohigrómetros');
  await page.locator('#pagination a[aria-label="Página 1"]').click();
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', site + '/catalogo/termohigrometros');
  await page.goBack();
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', site + path);
  await expect(page).toHaveTitle(/Página 2/);
  expect(calls.map(url => new URL(url).pathname).sort()).toEqual(['/api/categories', '/api/products']);
});

test('server cards remain usable when background loading fails, and retry enables search', async ({ request, page }) => {
  const template = await (await request.get('/catalogo.html')).text();
  const calls: string[] = [];
  const html = await (await server(template, calls)('/catalogo')).text();
  expect(calls).toEqual(['/api/catalog?page=1&limit=24']);
  expect(html.match(/<article class="product-card">/g)).toHaveLength(24);
  expect(html).not.toContain('item-24');
  await mockCatalogApi(page, { products: items });
  await page.route('**/api/products', route => route.fulfill({ status: 503 }), { times: 1 });
  await page.route('**/catalogo', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('/catalogo');
  await expect(page.locator('#errorState')).toBeVisible();
  await expect(page.locator('#productsGrid .product-card')).toHaveCount(24);
  await expect(page.locator('#pagination a[aria-label="Página 2"]')).toHaveAttribute('href', '/catalogo?page=2');
  await expect(page.locator('#searchInput')).toBeDisabled();
  await page.locator('#retryLoadBtn').click();
  await expect(page.locator('#searchInput')).toBeEnabled();
  await expect(page.locator('#errorState')).toBeHidden();
  await page.locator('#searchInput').fill('not-in-catalog');
  await expect(page.locator('#emptyState')).toBeVisible();
});

test('pagination follows the server link while the full catalog is pending', async ({ request, page }) => {
  const get = server(await (await request.get('/catalogo.html')).text());
  await mockCatalogApi(page, { products: items });
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/products', async route => {
    await pending;
    await route.fallback();
  });
  await page.route(/\/catalogo(\?page=2)?$/, async route => {
    const url = new URL(route.request().url());
    const html = await (await get(url.pathname + url.search)).text();
    await route.fulfill({ contentType: 'text/html', body: html });
  });
  try {
    await page.goto('/catalogo', { waitUntil: 'domcontentloaded' });
    const navigation = page.waitForResponse(r => r.request().isNavigationRequest() && r.url().endsWith('?page=2'));
    await page.locator('#pagination a[aria-label="Página 2"]').click();
    await navigation;
    await expect(page.locator('#productsGrid .product-name a')).toHaveAttribute('href', '/producto/item-24');
  } finally {
    release();
  }
  await expect(page.locator('#searchInput')).toBeEnabled();
  await expect(page.locator('#productsGrid .quote-trigger')).toHaveCount(1);
});

for (const width of [390, 1366]) {
  test(`catalog layout stays stable as background filters arrive at ${width}px`, async ({ request, page }) => {
    await page.setViewportSize({ width, height: 960 });
    const template = await (await request.get('/catalogo.html')).text();
    const html = await (await server(template)('/catalogo')).text();
    expect(html).not.toContain('window.__xss');
    await mockCatalogApi(page, { products: items });
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/products', async route => {
      await pending;
      await route.fallback();
    });
    await page.route('**/catalogo', route => route.fulfill({ contentType: 'text/html', body: html }));
    const measure = () => page.evaluate(() => [
      '#heroQuickCats', '#catTree', '#pageShortcuts', '#searchInput', '#productsGrid',
      '.product-card', '.cat-pill-tag', '.product-stage img', '.product-spec', '.product-footer',
    ].map(selector => {
      const { x, y, width, height } = document.querySelector(selector)!.getBoundingClientRect();
      return [selector, x, y, width, height];
    }));
    try {
      await page.goto('/catalogo', { waitUntil: 'domcontentloaded' });
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator('#heroQuickCats a')).toHaveText(['Todos (25)', 'Medición (25)']);
      await expect(page.locator('#catTree a')).toHaveCount(3);
      await expect(page.locator('#nextPage')).toHaveAttribute('href', '/catalogo?page=2');
      await expect(page.locator('#previousPage')).toHaveAttribute('aria-disabled', 'true');
      await expect(page.locator('.cat-pill-tag').first()).toHaveText('Termohigrómetros');
      await expect(page.locator('.product-spec').first()).toContainText('Registrador profesional');
      const photo = page.locator('.product-stage img').first();
      await photo.evaluate((img: HTMLImageElement) => img.decode());
      const original = await photo.elementHandle();
      const before = await measure();
      release();
      await expect(page.locator('#searchInput')).toBeEnabled();
      expect(await measure()).toEqual(before);
      expect(await original!.evaluate(img => img.isConnected)).toBe(true);
    } finally {
      release();
    }
  });
}
