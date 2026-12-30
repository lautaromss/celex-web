import { expect, test } from '@playwright/test';
import worker from '../src/worker';
import { createMockCatalogPayload, mockCatalogApi } from './fixtures/catalogMock';

const site = 'https://www.celex.com.ar';
const { categories, products } = createMockCatalogPayload();
const items = Array.from({ length: 25 }, (_, i) => ({
  ...products[0]!, id: i + 1, sort_position: i, slug: 'item-' + i,
  updated_at: '2026-12-20T12:30:00.000Z',
}));

function server(template = '') {
  const env = {
    IMAGE_BASE_URL: 'https://images.celex.com.ar',
    ASSETS: { fetch: async () => new Response(template) },
    API: { fetch: async (req: Request) => {
      expect(req.headers.has('cookie')).toBe(false);
      return Response.json(new URL(req.url).pathname === '/api/categories' ? categories :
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
    ['/categoria-producto/instrumentos-de-medicion/instrumentos-digitales/dataloggers/', '/catalogo/registradores-de-datos'],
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

test('category pages expose links before JS and hydrate without refetching products', async ({ request, page }) => {
  const template = await (await request.get('/catalogo.html')).text();
  const get = server(template);
  const path = '/catalogo/termohigrometros?page=2';
  const html = await (await get(path)).text();
  expect(html).toContain('href="' + site + path + '"');
  expect(html).toContain('href="/producto/item-24"');
  expect(html).toContain('Mostrando <strong>25–25</strong> de 25 instrumentos');
  expect(html).toContain('href="/catalogo/termohigrometros" data-page="1"');
  expect(html).not.toMatch(/draft|<script>window.__xss|href="\/producto\/item-23"/);
  expect((await get('/catalogo/missing')).status).toBe(404);
  expect((await get('/catalogo?page=3')).status).toBe(404);
  expect(await (await get('/catalogo?q=test')).text()).toContain('content="noindex,follow"');
  await mockCatalogApi(page);
  const calls: string[] = [];
  page.on('request', r => { if (['/api/products', '/api/categories'].includes(new URL(r.url()).pathname)) calls.push(r.url()); });
  await page.route('**' + path.replace('?', '\\?'), route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto(path);
  await expect(page.locator('.quote-trigger')).toHaveCount(1);
  await expect(page.locator('.catalog-hero h1')).toContainText('Termohigrómetros');
  await page.locator('#pagination a[aria-label="Página 1"]').click();
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', site + '/catalogo/termohigrometros');
  await page.goBack();
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', site + path);
  await expect(page).toHaveTitle(/Página 2/);
  expect(calls).toEqual([]);
});

test('production Worker URL forwards same-origin API requests intact', async () => {
  const request = new Request('https://celex-web.celupamedicion.workers.dev/api/auth/test?x=1', {
    method: 'POST', headers: { cookie: 'session=test' }, body: 'payload',
  });
  const response = await worker.fetch(request, {
    IMAGE_BASE_URL: '',
    ASSETS: { fetch: async () => new Response(null, { status: 404 }) },
    API: { fetch: async req => {
      expect(req).toBe(request);
      return new Response(await req.text(), { headers: { 'Set-Cookie': 'session=new' } });
    } },
  });
  expect(await response.text()).toBe('payload');
  expect(response.headers.get('set-cookie')).toBe('session=new');
  expect(response.headers.get('x-robots-tag')).toBe('noindex');
});
