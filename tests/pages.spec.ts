import { expect, test } from '@playwright/test';
import { CATALOG_API_ROUTE, createMockCatalogPayload, mockCatalogApi, mockAdminSession } from './fixtures/catalogMock';

test.describe('Home page integration', () => {
  test('hero slider, featured products, inquiry context, and mobile drawer work', async ({ page }) => {
    await mockCatalogApi(page);
    const request = page.waitForRequest(/\/api\/products\?featured=true$/);
    await page.goto('/index.html');
    await request;

    // Hero slider cycles and wraps around (2 real showroom slides)
    await expect(page.locator('#slideIdx')).toHaveText('01');
    await page.locator('#nextSlide').click();
    await expect(page.locator('#slideIdx')).toHaveText('02');
    await expect(page.locator('.banner-panel[data-panel="1"]')).toBeVisible();
    await page.locator('#prevSlide').click();
    await expect(page.locator('#slideIdx')).toHaveText('01');
    await page.locator('#prevSlide').click();
    await expect(page.locator('#slideIdx')).toHaveText('02');

    // Brand cards link directly to brand-filtered catalog views
    await expect(page.locator('.brands-grid a.brand-cell')).toHaveCount(5);
    await expect(page.locator('.brands-grid a.brand-cell').first()).toHaveAttribute('href', '/catalogo?brand=tfa-germany');

    // Featured products render cleanly with deep links to product page and prominent CTA
    const allCards = page.locator('#featuredProductsGrid .product-card');
    await expect(allCards.first()).toBeVisible();
    expect(await allCards.count()).toBe(3);
    await expect(allCards.first()).toContainText('TFA 30.3039.IT');
    await expect(allCards.first().locator('.product-name-link')).toHaveAttribute('href', '/producto/klimalogg-pro');
    await expect(page.locator('.featured-head .featured-cta')).toHaveAttribute('href', '/catalogo');

    // Industries 2x5 matrix links cleanly into filtered catalog views
    await expect(page.locator('.sector-grid .sector-card')).toHaveCount(10);
    await expect(page.locator('.sector-grid .sector-card', { hasText: 'Agroindustria' })).toHaveAttribute('href', /industry=Agroindustria/);

    // Selecting a product inquiry updates WhatsApp & mailto links and shows banner
    const firstAction = page.locator('#featuredProductsGrid .product-action').first();
    const modelLabel = await firstAction.getAttribute('data-model');
    expect(modelLabel).toBeTruthy();
    await firstAction.click();

    await expect(page.locator('#inquiryContext')).toHaveClass(/show/);
    await expect(page.locator('#waCard')).toHaveAttribute('href', /wa\.me\/5491167357139\?text=/);
    await expect(page.locator('#mailCard')).toHaveAttribute('href', /mailto:info@celex\.com\.ar/);

    await page.locator('#clearCtx').click();
    await expect(page.locator('#inquiryContext')).not.toHaveClass(/show/);

    // Mobile drawer toggle
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#menuToggle').click();
    await expect(page.locator('#mobileDrawer')).toHaveClass(/open/);
    await expect(page.locator('#menuToggle')).toHaveAttribute('aria-expanded', 'true');
    await page.locator('#mobileDrawer a[href="#marcas"]').click();
    await expect(page.locator('#mobileDrawer')).not.toHaveClass(/open/);
  });
});

test.describe('Catalog page integration', () => {
  test('catalogue order groups subcategories, then sorts by position and descending ID', async ({ page }) => {
    const { products } = createMockCatalogPayload();
    const positions = [10, 0, 10, 20, 30, 10];
    await mockCatalogApi(page, {
      products: products.map((product, i) => ({ ...product, sort_position: positions[i]! })),
    });
    await page.goto('/catalogo.html');
    const names = page.locator('#productsGrid .product-name');
    const sort = page.locator('#sortSelect');
    const byId = (...ids: number[]) => ids.map(id => products[id - 1]!.name);
    await expect(names).toHaveText(byId(6, 1, 2, 3, 4, 5));
    await page.locator('[data-hero-cat-id="10"]').click();
    await expect(names).toHaveText(byId(6, 1, 2, 3));
    await sort.selectOption('name');
    await expect(names).toHaveText(byId(3, 1, 6, 2));
    await sort.selectOption({ label: 'Orden de catálogo' });
    await expect(names).toHaveText(byId(6, 1, 2, 3));
    expect(new URL(page.url()).searchParams.has('sort')).toBe(false);
  });

  test('category and industry filters use positions and PDF-compatible IDs for ties', async ({ page }) => {
    const { categories, industries } = createMockCatalogPayload();
    await mockCatalogApi(page);
    await page.route('**/api/categories?**', route => route.fulfill({
      json: categories.map(cat => ({ ...cat, sort_position: [11, 20].includes(cat.id) ? 0 : 1 })),
    }));
    await page.route('**/api/industries?**', route => route.fulfill({
      json: industries.map(ind => ({ ...ind, sort_position: ind.id === 101 ? 0 : 1 })),
    }));
    await page.goto('/catalogo.html');
    await expect(page.locator('#heroQuickCats a')).toHaveText([/^Todos/, /^Óptica/, /^Medición/]);
    await expect(page.locator('#catTree .subcat-btn span:first-child')).toHaveText([
      'Lupas LED', 'Telescopios', 'Termohigrómetros', 'Termómetros y Termocuplas', 'Estaciones Meteorológicas',
    ]);
    await expect(page.locator('#industryList .check-item-left span')).toHaveText([
      'Química', 'Laboratorios', 'Alimentos', 'Óptica',
    ]);
  });

  test('shared filters and page survive reload, Back and Forward without extra API calls', async ({ page }) => {
    const sample = createMockCatalogPayload().products[5];
    const products = Array.from({ length: 55 }, (_, i) => ({
      ...sample,
      id: i + 1,
      sku: `ITEM-${i + 1}`,
      name: `Sensor óptico & sonda ${i + 1}`,
      tag_ids: [i % 2 ? 1 : 2],
      brand_id: i % 2 ? 1 : 2,
      industry_ids: [i % 2 ? 100 : 101],
    }));
    await mockCatalogApi(page, { products });
    await page.route('**/api/tags?**', (route) => route.fulfill({ json: [
      { id: 1, name: 'Digitales', slug: 'digitales' },
      { id: 2, name: 'Analógicos', slug: 'analogicos' },
    ] }));
    let calls = 0;
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/')) calls++;
    });
    const params = () => new URL(page.url()).searchParams;
    const results = page.locator('#resultsCount');
    const search = page.locator('#searchInput');
    const sort = page.locator('#sortSelect');
    const next = page.locator('#nextPage');
    const brands = page.locator('#brandList input:checked');
    const industries = page.locator('#industryList input:checked');
    const selectedTags = page.locator('#tagList [aria-pressed="true"]');
    await page.goto('/catalogo.html?utm_source=mail#catalogo');
    await page.locator('[data-hero-cat-id="10"]').click();
    expect(new URL(page.url()).pathname).toBe('/catalogo/instrumentos-de-medicion');
    await page.locator('[data-cat-id="11"]').click();
    await page.locator('[data-tag-id="1"]').click();
    await page.locator('[data-tag-id="2"]').click();
    for (const id of [1, 2]) await page.locator(`#brandList input[value="${id}"]`).check();
    for (const id of [100, 101]) await page.locator(`#industryList input[value="${id}"]`).check();
    await sort.selectOption('sku');
    await search.pressSequentially('óptico & sonda');
    await next.click();
    await expect(results).toContainText('25–48 de 55');
    expect(new URL(page.url()).pathname).toBe('/catalogo/termohigrometros');
    expect(params().getAll('tag')).toEqual(['digitales', 'analogicos']);
    expect(params().getAll('brand')).toEqual(['tfa-germany', 'luft-germany']);
    expect(params().getAll('industry')).toEqual(['laboratorios', 'quimica']);
    expect(params().get('q')).toBe('óptico & sonda');
    expect(params().get('sort')).toBe('sku');
    expect(params().get('page')).toBe('2');
    expect(params().get('utm_source')).toBe('mail');
    expect(new URL(page.url()).hash).toBe('#catalogo');
    const shared = page.url();
    const initialCalls = calls;
    await page.goBack();
    await expect(results).toContainText('1–24 de 55');
    expect(params().has('page')).toBe(false);
    await page.goBack();
    await expect(search).toHaveValue('');
    await expect(sort).toHaveValue('sku');
    await page.goBack();
    await expect(sort).toHaveValue('position');
    await page.goBack();
    await expect(industries).toHaveCount(1);
    await expect(results).toContainText('1–24 de 27');
    for (let i = 0; i < 4; i++) await page.goForward();
    await expect(page).toHaveURL(shared);
    await expect(search).toHaveValue('óptico & sonda');
    await expect(results).toContainText('25–48 de 55');
    expect(calls).toBe(initialCalls);

    await page.reload();
    await expect(results).toContainText('25–48 de 55');
    await expect(selectedTags).toHaveCount(2);
    await expect(brands).toHaveCount(2);
    await expect(industries).toHaveCount(2);
    await expect(search).toHaveValue('óptico & sonda');
    await expect(sort).toHaveValue('sku');
    await page.locator('#activeChips .chip').filter({ hasText: 'TFA Germany' }).locator('button').click();
    expect(params().getAll('brand')).toEqual(['luft-germany']);
    expect(params().has('page')).toBe(false);
    await page.locator('#chipsClearAll').click();
    await expect(page).toHaveURL(/catalogo\?utm_source=mail#catalogo$/);
    await expect(sort).toHaveValue('position');
    await page.goBack();
    await expect(brands).toHaveCount(1);
    await page.goBack();
    await expect(page).toHaveURL(shared);
    await expect(results).toContainText('25–48 de 55');
    await page.goto('/index.html');
    await page.goBack();
    await expect(page).toHaveURL(shared);
    await expect(results).toContainText('25–48 de 55');
    await expect(selectedTags).toHaveCount(2);
  });

  test('normalizes aliases and invalid filters, and clamps out-of-range pages', async ({ page }) => {
    const sample = createMockCatalogPayload().products[5];
    await mockCatalogApi(page, {
      products: Array.from({ length: 26 }, (_, i) => ({
        ...sample, id: i + 1, industry_ids: [i % 2 ? 100 : 101],
      })),
    });
    await page.goto('/catalogo.html?cat=medicion&industry=Laboratorio+y+química&brand=unknown&tag=unknown&sort=bad&page=999');
    await expect(page.locator('#resultsCount')).toContainText('25–26 de 26');
    expect(new URL(page.url()).search).toBe('?industry=laboratorios&industry=quimica&page=2');
    await page.goto('/catalogo.html?cat=unknown&page=-4&industry=constructor');
    await expect(page.locator('#resultsCount')).toContainText('1–24 de 26');
    expect(new URL(page.url()).search).toBe('');
  });

  test('legacy category links, tag counts, multi-select and search work locally', async ({ page }) => {
    const { products, categories } = createMockCatalogPayload();
    const family = { ...categories[6], id: 35, name: 'Accesorios de telescopios', slug: 'accesorios-de-telescopios' };
    const tags = [
      { id: 1, slug: 'prismas', name: 'Prismas' },
      { id: 2, slug: 'filtros-lunares', name: 'Filtros lunares' },
      { id: 3, slug: 'camaras', name: 'Cámaras' },
    ];
    const items = [[1], [1, 2], [2], [3]].map((tag_ids, i) => ({
      ...products[5], id: i + 1, legacy_id: i + 3274, category_ids: [35], tag_ids,
    }));
    await mockCatalogApi(page, { products: [...items, { ...products[4], tag_ids: [1] }] });
    await page.route('**/api/categories?**', (route) => route.fulfill({ json: [...categories, family] }));
    let tagRequests = 0;
    await page.route('**/api/tags?**', (route) => {
      tagRequests++;
      return route.fulfill({ json: tags });
    });
    const cards = page.locator('#productsGrid .product-card:not(.skeleton-card)');
    await page.goto('/catalogo.html?cat=prismas');
    await expect(cards).toHaveCount(2);
    await expect(page).toHaveURL(/accesorios-de-telescopios\?tag=prismas$/);
    const pills = page.getByRole('group', { name: 'Etiquetas' });
    const prismas = pills.getByRole('button', { name: /Prismas/ });
    await expect(prismas).toContainText('2');
    await expect(prismas).toHaveAttribute('aria-pressed', 'true');
    await pills.getByRole('button', { name: /Filtros lunares/ }).click();
    await expect(cards).toHaveCount(3);
    await prismas.click();
    await expect(cards).toHaveCount(2);
    await pills.getByRole('button', { name: /Todas/ }).click();
    await expect(prismas).toHaveAttribute('aria-pressed', 'false');
    await expect(cards).toHaveCount(4);
    await page.locator('#searchInput').fill('camaras');
    await expect(cards).toHaveCount(1);
    await page.locator('#resetAllBtn').click();
    await expect(cards).toHaveCount(5);
    await expect(pills).toBeHidden();
    await page.locator('[data-cat-id="20"]').click();
    await expect(pills).toBeHidden();
    await page.locator('[data-cat-id="35"]').click();
    await expect(pills).toBeVisible();
    expect(tagRequests).toBe(1);
    await page.goto('/catalogo.html?cat=41');
    await expect(cards).toHaveCount(3);
    await page.locator('#sortSelect').selectOption('sku');
    await expect(page).toHaveURL(/\?cat=oculares-digitales&sort=sku$/);
    await page.reload();
    await expect(cards).toHaveCount(3);
    await page.goto('/catalogo.html?cat=35&tag=filtros-lunares');
    await expect(cards).toHaveCount(2);
  });

  test('paginates and filters the full catalogue locally without API requests', async ({ page }) => {
    const sample = createMockCatalogPayload().products[5];
    const products = Array.from({ length: 105 }, (_, i) => ({
      ...sample,
      id: i + 1,
      sort_position: i + 1,
      slug: `item-${i + 1}`,
      sku: `ITEM-${i + 1}`,
    })).reverse();
    const requests: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith('/api/')) requests.push(url.pathname + url.search);
    });
    await mockCatalogApi(page, { products });
    await page.goto('/catalogo.html');
    const cards = page.locator('#productsGrid .product-card:not(.skeleton-card)');
    const nav = page.getByRole('navigation', { name: 'Páginas de productos' });
    const results = page.locator('#resultsCount');
    await expect(cards).toHaveCount(24);
    await expect(results).toContainText('1–24 de 105');
    await expect(nav.locator('[aria-label="Página anterior"]')).toHaveAttribute('aria-disabled', 'true');
    const initialRequests = [...requests];
    expect(requests.filter((url) => url.startsWith('/api/products'))).toEqual(['/api/products']);
    await nav.getByRole('link', { name: 'Página siguiente' }).click();
    await expect(results).toContainText('25–48 de 105');
    await expect(cards.first()).toContainText('ITEM-25');
    await expect(nav.getByRole('link', { name: 'Página 2' })).toHaveAttribute('aria-current', 'page');
    await nav.getByRole('link', { name: 'Página 5' }).click();
    await expect(cards).toHaveCount(9);
    await expect(cards.last()).toContainText('ITEM-105');
    await expect(nav.locator('[aria-label="Página siguiente"]')).toHaveAttribute('aria-disabled', 'true');
    await page.locator('#pageShortcuts').getByRole('link', { name: 'Página anterior' }).click();
    await expect(results).toContainText('73–96 de 105');
    await page.locator('#sortSelect').selectOption('sku');
    await expect(results).toContainText('1–24 de 105');
    await nav.getByRole('link', { name: 'Página 5' }).click();
    await page.locator('#searchInput').fill('ITEM-105');
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText('ITEM-105');
    await expect(nav).toBeHidden();
    await expect(page.locator('#pageShortcuts')).toBeHidden();
    expect(requests).toEqual(initialRequests);
  });

  test('mobile subcategory pills filter across pages and reset pagination', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const sample = createMockCatalogPayload().products[5];
    const products = Array.from({ length: 353 }, (_, index) => ({
      ...sample,
      id: index + 1,
      sort_position: index + 1,
      sku: `TEST-${index + 1}`,
      tag_ids: [index < 48 ? 1 : 2],
    }));
    await mockCatalogApi(page, { products });
    await page.route('**/api/tags?**', (route) => route.fulfill({ json: [
      { id: 1, name: 'Digitales', slug: 'digitales' },
      { id: 2, name: 'Analógicos', slug: 'analogicos' },
    ] }));
    await page.goto('/catalogo.html');
    await page.locator('#openFilterMobile').click();
    await page.locator('[data-cat-id="11"]').click();
    await expect(page.locator('#filterRail')).toBeHidden();
    const nav = page.locator('#pagination');
    await nav.getByRole('link', { name: 'Página 15' }).click();
    await expect(page.locator('#productsGrid')).toBeFocused();
    await expect(page.locator('#resultsCount')).toContainText('337–353 de 353');
    await expect(page.getByRole('button', { name: 'Digitales 48' })).toBeVisible();
    await page.getByRole('button', { name: 'Digitales 48' }).click();
    await expect(page.locator('#resultsCount')).toContainText('1–24 de 48');
    await page.locator('#pageShortcuts a').last().click();
    await expect(page.locator('#resultsCount')).toContainText('25–48 de 48');
    await expect(page.locator('#productsGrid .product-card').last()).toContainText('TEST-48');
    await page.getByRole('button', { name: 'Todas 353' }).click();
    await expect(page.locator('#resultsCount')).toContainText('1–24 de 353');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test('filters, URL query params, product page, and HTML sanitization work', async ({ page }) => {
    await mockCatalogApi(page);
    await page.goto('/catalogo.html?cat=optica');

    // Pre-filtered to Óptica (2 mocked products)
    const cards = page.locator('#productsGrid .product-card:not(.skeleton-card)');
    await expect(cards).toHaveCount(2);
    await expect(page.locator('#activeChips')).toContainText('Instrumentos Ópticos');

    // Reset filters shows all 6 mocked products
    await page.locator('#resetAllBtn').click();
    await expect(cards).toHaveCount(6);

    // Search + sort
    await page.locator('#searchInput').fill('KlimaLogg');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('TFA 30.3039.IT');

    // Product links preserve the search on return and sanitize descriptions
    await cards.first().locator('.quote-trigger').click();
    await expect(page).toHaveURL(/\/producto\/klimalogg-pro$/);
    await expect(page.locator('#productTitle')).toContainText('KlimaLogg Pro');
    await expect(page.locator('#mSpecsWrap')).toBeVisible();
    await expect(page.locator('#mWaLink')).toHaveAttribute('href', /TFA%2030\.3039\.IT|TFA\+30\.3039\.IT/);
    const xssExecuted = await page.evaluate(() => (window as unknown as { __xss?: number }).__xss);
    expect(xssExecuted).toBeUndefined();

    await page.goBack();
    await expect(page).toHaveURL(/\?q=KlimaLogg$/);

    // Direct SKU deep link normalizes to slug and opens the product page
    await page.goto('/catalogo.html?product=LUFT+TK1272');
    await expect(page.locator('#productTitle')).toContainText('Termocupla Doble Entrada TK1272');
    await expect(page).toHaveURL(/\/producto\/termocupla-tk1272$/);
    await page.locator('#backCatalog').click();
    await expect(page).toHaveURL(/\/catalogo$/);

    // Empty state + reset
    await expect(cards).toHaveCount(6);
    await page.locator('#searchInput').fill('producto-inexistente-xyz');
    await expect(page.locator('#emptyState')).toBeVisible();
    await page.locator('#emptyResetBtn').click();
    await expect(cards).toHaveCount(6);
  });

  test('featured home card deep-links into product page and mobile search stays visible', async ({ page }) => {
    await mockCatalogApi(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/index.html');
    await page.locator('#featuredProductsGrid .product-card .product-name-link').first().click();
    await expect(page).toHaveURL(/\/producto\/klimalogg-pro$/);
    await expect(page.locator('#productTitle')).toContainText('KlimaLogg Pro');
    await page.locator('#backCatalog').click();
    // Search bar is directly visible above the products grid on mobile without opening filters
    await expect(page.locator('#filterRail')).toBeHidden();
    await expect(page.locator('#searchInput')).toBeVisible();
    await page.locator('#searchInput').fill('TK1272');
    await expect(page.locator('#productsGrid .product-card:not(.skeleton-card)')).toHaveCount(1);
  });

  test('error state displays on API failure and recovers on retry', async ({ page }) => {
    let shouldFail = true;
    const productQueries: string[] = [];
    await mockCatalogApi(page);
    await page.route(CATALOG_API_ROUTE, async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/products') productQueries.push(url.search);
      if (shouldFail) {
        await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
        return;
      }
      await route.fallback();
    });

    await page.goto('/catalogo.html');
    await expect(page.locator('#errorState')).toBeVisible();

    shouldFail = false;
    await page.locator('#retryLoadBtn').click();
    await expect(page.locator('#errorState')).toBeHidden();
    await expect(page.locator('#productsGrid .product-card:not(.skeleton-card)')).toHaveCount(6);
    expect(productQueries).toEqual(['', '']);
  });
});

test.describe('Admin page integration', () => {
  test('admin product search ignores accents and keeps ñ distinct', async ({ page }) => {
    const { products } = createMockCatalogPayload();
    const names = ['Máxima anual', 'Maxima diaria', 'Señal digital'];
    await mockCatalogApi(page, {
      products: names.map((name, i) => ({ ...products[i]!, name })),
    });
    await mockAdminSession(page);
    await page.goto('/admin.html');
    const search = page.locator('#fSearch');
    const rows = page.locator('#productsTableBody [data-edit-prod]');
    await expect(rows).toHaveCount(3);
    for (const query of ['maxima', 'MÁXIMA', 'ma\u0301xima']) {
      await search.fill(query);
      await expect(rows).toHaveCount(2);
      await expect(page.locator('#productsTableBody')).toContainText('Máxima anual');
      await search.clear();
      await expect(rows).toHaveCount(3);
    }
    await search.fill('senal');
    await expect(rows).toHaveCount(0);
    await search.fill('SEÑAL');
    await expect(rows).toHaveCount(1);
  });

  test('login, draft creation, reload and logout use the API', async ({ page }) => {
    const { products } = createMockCatalogPayload();
    const initialTotal = products.length;
    await mockCatalogApi(page, { products });
    await mockAdminSession(page, false);
    await page.route('**/api/products', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const body = route.request().postDataJSON();
      expect(body).toMatchObject({ category_ids: [11], published: false, slug: 'termometro-test-qa', type: 'simple' });
      products.unshift({ ...body, id: 1000, images: [] });
      await route.fulfill({ status: 201, json: products[0] });
    });
    await page.goto('/admin.html');
    await expect(page.locator('#workspace')).toBeHidden();
    await page.fill('#username', 'editor');
    await page.fill('#password', 'wrong');
    await page.click('#loginBtn');
    await expect(page.locator('#authMessage')).toContainText('incorrectos');
    await page.fill('#password', 'test-password');
    await page.click('#loginBtn');
    await expect(page.locator('#kpiTotal')).toHaveText(String(initialTotal));

    // Switch views
    await page.locator('button[data-view="subcategories"]').click();
    await expect(page.locator('#view-subcategories')).toBeVisible();
    await page.locator('button[data-view="industries"]').click();
    await expect(page.locator('#view-industries')).toBeVisible();
    await page.locator('button[data-view="products"]').click();
    await expect(page.locator('#view-products')).toBeVisible();

    // Create a new product
    await page.locator('#heroNewProductBtn').click();
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
    await page.locator('#pName').fill('Termómetro Test QA');
    await page.locator('#pSku').fill('QA-9000');
    await page.locator('#pDescription').fill('Instrumento creado durante prueba automatizada.');
    await page.locator('#pSubcatsGrid input[type="checkbox"]').first().check();
    await page.locator('#saveProductBtn').click();

    await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);
    await expect(page.locator('#kpiTotal')).toHaveText(String(initialTotal + 1));

    // Persists across reload
    await page.reload();
    await expect(page.locator('#kpiTotal')).toHaveText(String(initialTotal + 1));
    await page.selectOption('#fStatus', 'draft');
    await expect(page.locator('#productsTableBody tr')).toHaveCount(1);
    await expect(page.locator('#productsTableBody')).toContainText('QA-9000');
    await page.selectOption('#fStatus', 'published');
    await expect(page.locator('#productsTableBody')).not.toContainText('QA-9000');
    await page.click('#logoutBtn');
    await expect(page.locator('#loginForm')).toBeVisible();
    await expect(page.locator('#workspace')).toBeHidden();
  });

  test('edits send a minimal patch and expired sessions return to login', async ({ page }) => {
    await mockCatalogApi(page);
    await mockAdminSession(page);
    await page.route('**/api/products/*', async route => {
      expect(route.request().method()).toBe('PATCH');
      expect(route.request().postDataJSON()).toEqual({ name: 'Nuevo nombre' });
      await mockAdminSession(page, false);
      await route.fulfill({ status: 401, json: {} });
    });
    await page.goto('/admin.html');
    await page.locator('#productsTableBody [data-edit-prod]').first().click();
    await page.fill('#pName', 'Nuevo nombre');
    await page.click('#saveProductBtn');
    await expect(page.locator('#sessionExpiredBanner')).toBeVisible();
    await expect(page.locator('#pName')).toHaveValue('Nuevo nombre');
    await page.click('#sessionReloadBtn');
    await expect(page.locator('#loginForm')).toBeVisible();
    await expect(page.locator('#workspace')).toBeHidden();
  });

  test('uses root-relative asset and navigation paths that resolve cleanly even from /admin/', async ({ page, request }) => {
    const htmlResponse = await request.get('/admin.html');
    expect(htmlResponse.status()).toBe(200);
    const html = await htmlResponse.text();
    expect(html).not.toMatch(/\b(?:href|src)="\.\//);

    const faviconResponse = await request.get('/favicon.svg');
    expect(faviconResponse.status()).toBe(200);

    await mockCatalogApi(page);
    await mockAdminSession(page, false);

    // Unauthenticated login screen loaded under trailing-slash /admin/
    await page.goto('/admin/', { waitUntil: 'networkidle' });
    await expect(page.locator('[href^="./"], [src^="./"]')).toHaveCount(0);
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/favicon.svg');

    const loginLogo = page.locator('#loginPage .login-card img');
    await expect(loginLogo).toHaveAttribute('src', '/assets/celex-logo.jpeg');
    await expect(loginLogo).toBeVisible();
    await expect.poll(() =>
      loginLogo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
    ).toBe(true);

    const backToCatalogLink = page.locator('#loginPage a', { hasText: 'Volver al catálogo' });
    await expect(backToCatalogLink).toHaveAttribute('href', '/catalogo');
    await backToCatalogLink.click();
    await expect(page).toHaveURL(/\/catalogo$/);
    await expect(page.locator('#productsGrid .product-card:not(.skeleton-card)').first()).toBeVisible();

    // Authenticated workspace loaded under trailing-slash /admin/
    await mockAdminSession(page, true);
    await page.goto('/admin/', { waitUntil: 'networkidle' });
    await expect(page.locator('#workspace')).toBeVisible();

    const railLogo = page.locator('#adminRail .rail-brand img');
    await expect(railLogo).toHaveAttribute('src', '/assets/celex-logo.jpeg');
    await expect(railLogo).toBeVisible();
    await expect.poll(() =>
      railLogo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
    ).toBe(true);

    const railCatalogLink = page.locator('#adminRail .rail-footer a', { hasText: 'Ver catálogo público' });
    const railHomeLink = page.locator('#adminRail .rail-footer a', { hasText: 'Ver página principal' });
    await expect(railCatalogLink).toHaveAttribute('href', '/catalogo');
    await expect(railHomeLink).toHaveAttribute('href', '/');

    await railCatalogLink.click();
    await expect(page).toHaveURL(/\/catalogo$/);
    await expect(page.locator('#productsGrid .product-card:not(.skeleton-card)').first()).toBeVisible();

    await page.goto('/admin/', { waitUntil: 'networkidle' });
    await expect(page.locator('#workspace')).toBeVisible();
    await railHomeLink.click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('#featuredProductsGrid .product-card').first()).toBeVisible();
  });
});

test('homepage excludes drafts and never substitutes demo products', async ({ page }) => {
  const sample = createMockCatalogPayload().products[0]!;
  await mockCatalogApi(page, { products: [{ ...sample, published: false }, { ...sample, featured: false }] });
  await page.goto('/');
  const grid = page.locator('#featuredProductsGrid');
  await expect(grid).toContainText('No hay productos destacados');
  await page.unroute(CATALOG_API_ROUTE);
  await mockCatalogApi(page, { failWithStatus: 503 });
  await page.reload();
  await expect(grid).toContainText('No pudimos cargar');
  await expect(grid.locator('.product-card')).toHaveCount(0);
});
