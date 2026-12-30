import { expect, test, type Page } from '@playwright/test';
import type { ApiBrand, ApiCategory, ApiIndustry, ApiProduct } from '../src/types/liveCatalog';
import { createMockCatalogPayload, mockAdminSession } from './fixtures/catalogMock';

interface ApiOverride {
  onPostProduct?: (body: Record<string, unknown>) => { status: number; json: unknown } | null;
  onPatchProduct?: (id: number, body: Record<string, unknown>) => { status: number; json: unknown } | null;
  onPostBrand?: (body: Record<string, unknown>) => { status: number; json: unknown } | null;
  onDeleteCategory?: (id: number) => { status: number; json?: unknown } | null;
}

async function setupStatefulAdmin(
  page: Page,
  initial: {
    products?: ApiProduct[];
    categories?: ApiCategory[];
    brands?: ApiBrand[];
    industries?: ApiIndustry[];
  } = {},
  overrides: ApiOverride = {},
) {
  const base = createMockCatalogPayload();
  const state = {
    products: structuredClone(initial.products ?? base.products),
    categories: structuredClone(initial.categories ?? base.categories),
    brands: structuredClone(initial.brands ?? base.brands),
    industries: structuredClone(initial.industries ?? base.industries),
  };

  let nextProductId = Math.max(0, ...state.products.map((p) => p.id)) + 1;
  let nextBrandId = Math.max(0, ...state.brands.map((b) => b.id)) + 1;

  await mockAdminSession(page);
  await page.route(
    /^https?:\/\/[^/]+\/api\/(products|categories|brands|industries|tags)(\/\d+)?(\?|$)/,
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const method = req.method();

      if (method === 'GET') {
        if (url.pathname.endsWith('/api/products')) return route.fulfill({ json: state.products });
        if (url.pathname.endsWith('/api/categories')) return route.fulfill({ json: state.categories });
        if (url.pathname.endsWith('/api/brands')) return route.fulfill({ json: state.brands });
        if (url.pathname.endsWith('/api/industries')) return route.fulfill({ json: state.industries });
        if (url.pathname.endsWith('/api/tags')) return route.fulfill({ json: [] });
      }

      if (method === 'POST' && url.pathname.endsWith('/api/products')) {
        const body = req.postDataJSON() as Record<string, unknown>;
        const custom = overrides.onPostProduct?.(body);
        if (custom) {
          return route.fulfill({ status: custom.status, json: custom.json });
        }
        const created: ApiProduct = {
          id: nextProductId++,
          sort_position: nextProductId,
          legacy_id: null,
          type: 'simple',
          name: String(body.name ?? ''),
          slug: String(body.slug ?? ''),
          description: (body.description as string | null) ?? null,
          characteristics: (body.characteristics as string | null) ?? null,
          published: Boolean(body.published),
          featured: Boolean(body.featured),
          brand_id: (body.brand_id as number | null) ?? null,
          sku: (body.sku as string | null) ?? null,
          category_ids: (body.category_ids as number[]) ?? [],
          industry_ids: (body.industry_ids as number[]) ?? [],
          images: [],
        };
        state.products.push(created);
        return route.fulfill({ status: 201, json: created });
      }

      if (method === 'PATCH' && /\/api\/products\/\d+$/.test(url.pathname)) {
        const id = Number(url.pathname.split('/').pop());
        const body = req.postDataJSON() as Record<string, unknown>;
        const custom = overrides.onPatchProduct?.(id, body);
        if (custom) {
          return route.fulfill({ status: custom.status, json: custom.json });
        }
        const existing = state.products.find((p) => p.id === id);
        if (!existing) return route.fulfill({ status: 404, json: { error: 'Resource not found' } });
        Object.assign(existing, body);
        return route.fulfill({ status: 200, json: existing });
      }

      if (method === 'DELETE' && /\/api\/products\/\d+$/.test(url.pathname)) {
        const id = Number(url.pathname.split('/').pop());
        const idx = state.products.findIndex((p) => p.id === id);
        if (idx === -1) return route.fulfill({ status: 404, json: { error: 'Resource not found' } });
        state.products.splice(idx, 1);
        return route.fulfill({ status: 204, body: '' });
      }

      if (method === 'POST' && url.pathname.endsWith('/api/brands')) {
        const body = req.postDataJSON() as Record<string, unknown>;
        const custom = overrides.onPostBrand?.(body);
        if (custom) {
          return route.fulfill({ status: custom.status, json: custom.json });
        }
        const created: ApiBrand = {
          id: nextBrandId++,
          name: String(body.name ?? ''),
          slug: String(body.slug ?? ''),
          description: (body.description as string | null) ?? null,
          website_url: (body.website_url as string | null) ?? null,
          image_url: (body.image_url as string | null) ?? null,
        };
        state.brands.push(created);
        return route.fulfill({ status: 201, json: created });
      }

      if (method === 'DELETE' && /\/api\/categories\/\d+$/.test(url.pathname)) {
        const id = Number(url.pathname.split('/').pop());
        const custom = overrides.onDeleteCategory?.(id);
        if (custom) {
          return route.fulfill({
            status: custom.status,
            ...(custom.json !== undefined ? { json: custom.json } : { body: '' }),
          });
        }
        const idx = state.categories.findIndex((c) => c.id === id);
        if (idx === -1) return route.fulfill({ status: 404, json: { error: 'Resource not found' } });
        state.categories.splice(idx, 1);
        return route.fulfill({ status: 204, body: '' });
      }

      if (method === 'DELETE' && /\/api\/industries\/\d+$/.test(url.pathname)) {
        const id = Number(url.pathname.split('/').pop());
        const idx = state.industries.findIndex((i) => i.id === id);
        if (idx === -1) return route.fulfill({ status: 404, json: { error: 'Resource not found' } });
        state.industries.splice(idx, 1);
        for (const p of state.products) {
          p.industry_ids = p.industry_ids.filter((indId) => indId !== id);
        }
        return route.fulfill({ status: 204, body: '' });
      }

      return route.fulfill({ status: 404, json: { error: 'Not Found' } });
    },
  );

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/admin.html', { waitUntil: 'networkidle' });
  await page.locator('#productsTableBody tr').first().waitFor({ state: 'visible' });
  return state;
}

test.describe('Validation error formatting, category delete guard, dialogs, and empty SKU polish', () => {
  test('formats 400 Zod issues in Product Drawer and falls back cleanly when no issues are returned', async ({
    page,
  }) => {
    let attempt = 0;
    await setupStatefulAdmin(page, {}, {
      onPostProduct: () => {
        attempt += 1;
        if (attempt === 1) {
          return {
            status: 400,
            json: {
              error: 'Invalid request',
              issues: [
                {
                  code: 'too_big',
                  origin: 'string',
                  maximum: 100,
                  path: ['sku'],
                  message: 'Too big: expected string to have <=100 characters',
                },
                {
                  code: 'too_big',
                  origin: 'string',
                  maximum: 500,
                  path: ['images', 0, 'alt_text'],
                  message: 'Too big',
                },
              ],
            },
          };
        }
        return {
          status: 400,
          json: { error: 'Malformed request' },
        };
      },
    });

    await page.click('#heroNewProductBtn');
    await page.fill('#pName', 'Barómetro Digital');
    await page.fill('#pSku', 'SKU-EXCESIVAMENTE-LARGO');
    await page.locator('#pSubcatsGrid input[type="checkbox"]').first().check();
    await page.click('#saveProductBtn');

    await expect(page.locator('#formError')).toHaveText(
      'SKU: supera el máximo de 100 caracteres; Imágenes #1 · Texto alternativo: supera el máximo de 500 caracteres.',
    );

    // Second submit returns 400 without issues -> clean fallback
    await page.click('#saveProductBtn');
    await expect(page.locator('#formError')).toHaveText(
      'Revisá los campos, la longitud del texto y las URL.',
    );
  });

  test('formats 400 Zod issues in Brand Modal, falls back when issues are absent, and preserves 409 slug collision copy', async ({
    page,
  }) => {
    let attempt = 0;
    await setupStatefulAdmin(page, {}, {
      onPostBrand: () => {
        attempt += 1;
        if (attempt === 1) {
          return {
            status: 400,
            json: {
              error: 'Invalid request',
              issues: [
                {
                  code: 'invalid_format',
                  format: 'url',
                  path: ['website_url'],
                  message: 'Invalid URL',
                },
              ],
            },
          };
        }
        if (attempt === 2) {
          return {
            status: 400,
            json: { error: 'Malformed request' },
          };
        }
        return {
          status: 409,
          json: { error: 'A record with that unique value already exists' },
        };
      },
    });

    await page.click('.nav-item[data-view="brands"]');
    await page.click('#newBrandBtn');
    await page.fill('#brandName', 'Nueva Marca');
    await page.fill('#brandWebsite', 'https://ejemplo.com');

    await page.click('#saveBrandBtn');
    await expect(page.locator('#brandFormError')).toHaveText(
      'Sitio web: debe ser una URL válida (http:// o https://).',
    );

    await page.click('#saveBrandBtn');
    await expect(page.locator('#brandFormError')).toHaveText(
      'Revisá los campos, la longitud del texto y las URL.',
    );

    await page.click('#saveBrandBtn');
    await expect(page.locator('#brandFormError')).toContainText('Ya existe una marca con ese slug');
  });

  test('shows specific 409 feedback when deleting a subcategory in stale UI state', async ({
    page,
  }) => {
    const base = createMockCatalogPayload();
    const categories: ApiCategory[] = [
      ...base.categories,
      {
        id: 99,
        name: 'Subcat Stale',
        slug: 'subcat-stale',
        image_url: null,
        parent_id: 10,
        sort_position: 99,
      },
    ];

    await setupStatefulAdmin(
      page,
      { categories },
      {
        onDeleteCategory: (id) =>
          id === 99
            ? { status: 409, json: { error: 'Category still has assigned products' } }
            : null,
      },
    );

    await page.click('.nav-item[data-view="subcategories"]');
    const delBtn = page.locator('[data-del-sub="99"]');
    await expect(delBtn).toBeEnabled();

    const dialogs: string[] = [];
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.accept();
    });

    await delBtn.click();
    expect(dialogs).toEqual([
      '¿Eliminar la subcategoría "Subcat Stale"? Esta acción no se puede deshacer.',
    ]);
    await expect(page.locator('#toast')).toContainText(
      'Esta subcategoría todavía tiene productos asignados. Desvinculalos antes de eliminarla.',
    );
  });

  test('uses distinct, accurate delete confirmation copy for families vs subcategories', async ({
    page,
  }) => {
    const base = createMockCatalogPayload();
    // 3-level hierarchy so hasFamilies(categories) === true
    const categories: ApiCategory[] = [
      { id: 10, name: 'Instrumentos de Medición', slug: 'instrumentos-de-medicion', image_url: null, parent_id: null, sort_position: 1 },
      { id: 20, name: 'Instrumentos Ópticos', slug: 'instrumentos-opticos', image_url: null, parent_id: null, sort_position: 2 },
      { id: 100, name: 'Familia Con Hoja', slug: 'familia-con-hoja', image_url: null, parent_id: 10, sort_position: 1 },
      { id: 101, name: 'Subcat Con Producto', slug: 'subcat-con-producto', image_url: null, parent_id: 100, sort_position: 1 },
      { id: 102, name: 'Subcat Vacía', slug: 'subcat-vacia', image_url: null, parent_id: 100, sort_position: 2 },
      { id: 103, name: 'Familia Vacía', slug: 'familia-vacia', image_url: null, parent_id: 10, sort_position: 2 },
    ];
    const products: ApiProduct[] = [
      { ...base.products[0]!, id: 1, category_ids: [101] },
    ];

    await setupStatefulAdmin(page, { categories, products });
    await page.click('.nav-item[data-view="subcategories"]');

    const dialogs: string[] = [];
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.accept();
    });

    // Delete empty family -> family-specific copy
    await page.locator('[data-del-sub="103"]').click();
    await expect(page.locator('#toast')).toContainText('Familia eliminada');

    // Delete empty leaf subcategory -> subcategory-specific copy
    await page.locator('[data-del-sub="102"]').click();
    await expect(page.locator('#toast')).toContainText('Subcategoría eliminada');

    expect(dialogs).toEqual([
      '¿Eliminar la familia "Familia Vacía"? Esta acción no se puede deshacer.',
      '¿Eliminar la subcategoría "Subcat Vacía"? Esta acción no se puede deshacer.',
    ]);
    for (const msg of dialogs) {
      expect(msg).not.toContain('Primero debés desvincularla');
    }
  });

  test('shows exact affected product counts (0, 1, >1) in industry delete confirmations', async ({
    page,
  }) => {
    const base = createMockCatalogPayload();
    const industries: ApiIndustry[] = [
      { id: 200, name: 'Sin Uso', slug: 'sin-uso', image_url: null, sort_position: 1 },
      { id: 201, name: 'Un Solo Producto', slug: 'un-solo-producto', image_url: null, sort_position: 2 },
      { id: 202, name: 'Varios Productos', slug: 'varios-productos', image_url: null, sort_position: 3 },
    ];
    const products: ApiProduct[] = [
      { ...base.products[0]!, id: 1, industry_ids: [201, 202] },
      { ...base.products[1]!, id: 2, industry_ids: [202] },
    ];

    await setupStatefulAdmin(page, { industries, products });
    await page.click('.nav-item[data-view="industries"]');

    const dialogs: string[] = [];
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });

    await page.locator('[data-del-ind="200"]').click();
    await page.locator('[data-del-ind="201"]').click();
    await page.locator('[data-del-ind="202"]').click();

    expect(dialogs).toEqual([
      '¿Eliminar la industria "Sin Uso"? No tiene productos asociados.',
      '¿Eliminar la industria "Un Solo Producto"? Se quitará de 1 producto asociado.',
      '¿Eliminar la industria "Varios Productos"? Se quitará de 2 productos asociados.',
    ]);
  });

  test('polishes empty-SKU create, edit, drawer kicker, and delete confirmation/toasts without leading dashes or blank subjects', async ({
    page,
  }) => {
    await setupStatefulAdmin(page);

    // 1. Create product with empty SKU
    await page.click('#heroNewProductBtn');
    await page.fill('#pName', 'Instrumento Sin SKU');
    await page.fill('#pSku', '');
    await page.locator('#pSubcatsGrid input[type="checkbox"]').first().check();
    await page.click('#saveProductBtn');

    const toast = page.locator('#toast');
    await expect(toast).toContainText('Producto creado');
    await expect(toast).toContainText('Instrumento Sin SKU se agregó al catálogo.');
    await expect(toast).not.toContainText(' — Instrumento Sin SKU');

    // Locate the newly created product row (id = 7)
    const createdRow = page.locator('#productsTableBody tr', { hasText: 'Instrumento Sin SKU' });
    await expect(createdRow).toBeVisible();
    const productId = await createdRow.getAttribute('data-order-id');
    expect(productId).toBeTruthy();

    // 2. Open edit drawer -> kicker should show product name, not blank SKU
    await createdRow.locator(`[data-edit-prod="${productId}"]`).click();
    await expect(page.locator('#drawerKicker')).toHaveText('Editando · Instrumento Sin SKU');

    // Update name keeping SKU empty -> toast uses clean product name
    await page.fill('#pName', 'Instrumento Sin SKU v2');
    await page.click('#saveProductBtn');
    await expect(toast).toContainText('Producto actualizado');
    await expect(toast).toContainText('Instrumento Sin SKU v2 se guardó correctamente.');
    await expect(toast).not.toContainText(' — Instrumento Sin SKU v2');

    // 3. Delete empty-SKU product -> confirm dialog and toast have no leading dash or blank subject
    const dialogs: string[] = [];
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.accept();
    });

    await page
      .locator(`#productsTableBody [data-del-prod="${productId}"]`)
      .click();

    await expect(toast).toContainText('Producto eliminado');
    await expect(toast).toContainText('Instrumento Sin SKU v2 fue removido del catálogo.');
    expect(dialogs[0]).toBe('¿Eliminar el producto "Instrumento Sin SKU v2" del catálogo?');

    // 4. Delete a product WITH SKU -> retains "SKU — Name" cleanly in confirm and toast
    await page.locator('#productsTableBody [data-del-prod="1"]').click();
    await expect(toast).toContainText('TFA 30.3039.IT — KlimaLogg Pro Termohigrómetro Datalogger fue removido del catálogo.');
    expect(dialogs[1]).toBe(
      '¿Eliminar el producto "TFA 30.3039.IT — KlimaLogg Pro Termohigrómetro Datalogger" del catálogo?',
    );
  });
});
