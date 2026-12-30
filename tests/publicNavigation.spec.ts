import { expect, test } from '@playwright/test';
import { createMockCatalogPayload, mockCatalogApi } from './fixtures/catalogMock';

for (const start of ['/', '/catalogo']) {
  test(`home shows the first eight featured products in database order from ${start}`, async ({ page }) => {
    const sample = createMockCatalogPayload().products[0]!;
    const products = Array.from({ length: 10 }, (_, index) => ({
      ...sample, id: index + 1, name: `Product ${index + 1}`, slug: `product-${index + 1}`,
      sort_position: index === 9 ? 1 : index + 1,
      category_ids: index === 9 ? [] : sample.category_ids,
    }));
    await mockCatalogApi(page, { products });
    await page.goto(start);
    if (start === '/catalogo') {
      await expect(page.locator('#productsGrid .quote-trigger')).toHaveCount(10);
      await page.locator('header .brand-link').click();
    }
    await expect(page.locator('#featuredProductsGrid .product-name-link')).toHaveText(
      [10, 1, 2, 3, 4, 5, 6, 7].map(id => `Product ${id}`),
    );
  });
}

test('home stays lightweight and the public shell and metadata survive all route changes', async ({ page }) => {
  const requests: URL[] = [];
  const documents: string[] = [];
  page.on('request', req => {
    requests.push(new URL(req.url()));
    if (req.isNavigationRequest()) documents.push(req.url());
  });
  await mockCatalogApi(page);
  await page.goto('/');
  const originalTitle = await page.title();
  const json = page.locator('head script[type="application/ld+json"]');
  const shell = await page.locator('header, #contacto, footer').elementHandles();
  await expect(page.locator('#featuredProductsGrid .product-card')).toHaveCount(3);
  const api = () => requests.filter(url => url.pathname.startsWith('/api/'));
  expect(api().map(url => url.pathname + url.search).sort()).toEqual([
    '/api/categories?limit=100', '/api/industries?limit=100&offset=0', '/api/products?featured=true',
  ]);
  expect(requests.some(url => /catalog\/main\.ts|catalog\/product\.ts|catalogo|catalogSnapshot\.ts|catalog\.css/.test(url.pathname))).toBe(false);
  await page.locator('#nextSlide').click();
  await page.locator('#featuredProductsGrid .product-action').first().click();
  await expect(page.locator('#inquiryContext')).toBeVisible();
  await page.locator('header [data-catalog]').first().click();
  await expect(page.locator('#productsGrid .quote-trigger')).toHaveCount(6);
  await expect(page).toHaveTitle(/Catálogo de Productos/);
  await expect(json).toHaveCount(0);
  await expect(page.locator('#inquiryContext')).toBeHidden();
  await expect(page.locator('#waCard')).toHaveAttribute('href', /cat%C3%A1logo/);
  const total = api().length;
  expect(total).toBe(6);
  await page.locator('#productsGrid .quote-trigger[data-quote-id="1"]').click();
  await expect(page.locator('#productTitle')).toBeVisible();
  expect(JSON.parse((await json.textContent())!)['@type']).toBe('Product');
  await expect(page.locator('#waCard')).toHaveAttribute('href', /KlimaLogg/);
  await page.locator('header .brand-link').click();
  await expect(page).toHaveTitle(originalTitle);
  await expect(page.locator('#slideIdx')).toHaveText('02');
  await expect(page.locator('#waCard')).toHaveAttribute('href', 'https://wa.me/5491167357139');
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', 'https://www.celex.com.ar/');
  expect(JSON.parse((await json.textContent())!)['@type']).toBe('WholesaleStore');
  await page.locator('.brand-cell').first().click();
  await expect(page.locator('#brandList input:checked')).toHaveCount(1);
  await expect(page).toHaveURL(/brand=tfa-germany/);
  await page.locator('header .nav-desktop a[href$="#industrias"]').click();
  await expect(page.locator('#industrias')).toBeInViewport();
  await page.locator('.sector-card[href*="Laboratorio"]').click();
  await expect(page.locator('#industryList input:checked')).toHaveCount(2);
  await expect(page.locator('#brandList input:checked')).toHaveCount(0);
  expect(documents).toHaveLength(1);
  expect(api()).toHaveLength(total);
  for (const node of shell) expect(await node.evaluate(el => el.isConnected)).toBe(true);
});

for (const width of [390, 1366]) {
  test('home and browser history keep the filtered catalog and scroll offset at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const sample = createMockCatalogPayload().products[0]!;
    const products = Array.from({ length: 48 }, (_, i) => ({
      ...sample, id: i + 1, slug: 'item-' + i, name: 'Instrumento ' + i, featured: i < 3,
    }));
    await mockCatalogApi(page, { products });
    await page.goto('/catalogo.html?brand=tfa-germany&q=Instrumento&sort=name&page=2');
    const link = page.locator('.quote-trigger').nth(15);
    await link.evaluate(el => el.scrollIntoView({ behavior: 'instant', block: 'center' }));
    const original = page.url();
    const home = page.locator('header .brand-link');
    await home.evaluate(el => el.addEventListener('click', () => {
      sessionStorage.setItem('offset', String(scrollY));
    }, { once: true }));
    await home.click();
    await expect(page.locator('#homeView')).toBeVisible();
    await expect(page.locator('#featuredProductsGrid .product-card')).toHaveCount(3);
    const y = await page.evaluate(() => Number(sessionStorage.getItem('offset')));
    expect(y).toBeGreaterThan(1000);
    await page.goBack();
    await expect(page).toHaveURL(original);
    await expect(page.locator('#catalogView')).toBeVisible();
    await expect(page.locator('#searchInput')).toHaveValue('Instrumento');
    await expect(page.locator('#sortSelect')).toHaveValue('name');
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(y);
    await page.goForward();
    await expect(page.locator('#homeView')).toBeVisible();
    await expect(page.locator('head meta[name=description]')).toHaveCount(1);
    await expect(page.locator('head meta[name=description]')).toHaveAttribute('content', /Desde 1970/);
  });
}

test('direct product entry can reach home, catalog and another product without reloading', async ({ page }) => {
  await mockCatalogApi(page);
  await page.goto('/producto/klimalogg-pro');
  await expect(page.locator('#productTitle')).toBeVisible();
  const contact = await page.locator('#contacto').elementHandle();
  await page.locator('header .brand-link').click();
  await expect(page.locator('#featuredProductsGrid .product-card')).toHaveCount(3);
  await page.locator('.featured-cta').click();
  await page.locator('#productsGrid .quote-trigger[data-quote-id="2"]').click();
  await expect(page.locator('#productTitle')).toContainText('Termocupla');
  await expect(page.locator('head link[rel=canonical]')).toHaveAttribute('href', 'https://www.celex.com.ar' + new URL(page.url()).pathname);
  await expect(page.locator('#imageViewer')).toHaveCount(1);
  expect(await contact.evaluate(el => el.isConnected)).toBe(true);
});

test('repeated visits to the same catalog URL keep distinct history positions', async ({ page }) => {
  await mockCatalogApi(page);
  await page.goto('/catalogo.html');
  await expect(page.locator('#productsGrid .quote-trigger')).toHaveCount(6);
  const scroll = (y: number) => page.evaluate(top => window.scrollTo({ top, behavior: 'instant' }), y);
  const offset = () => page.evaluate(() => scrollY);
  await scroll(580);
  await page.locator('header .brand-link').click();
  await expect(page.locator('#homeView')).toBeVisible();
  const active = page.locator('.nav-desktop [aria-current="page"]');
  await expect(active).toHaveText('Inicio');
  await page.locator('.nav-desktop [data-catalog]').click();
  await expect(active).toHaveText('Productos');
  await expect(page.locator('#catalogView')).toBeVisible();
  await scroll(910);
  await page.goBack();
  await expect(page.locator('#homeView')).toBeVisible();
  await page.goBack();
  await expect.poll(offset).toBe(580);
  await page.goForward();
  await expect(page.locator('#homeView')).toBeVisible();
  await page.goForward();
  await expect.poll(offset).toBe(910);
});
