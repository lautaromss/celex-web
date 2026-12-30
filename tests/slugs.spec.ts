import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { ApiBrand, ApiCategory, ApiIndustry, ApiProduct } from '../src/types/liveCatalog';
import { createMockCatalogPayload, mockAdminSession } from './fixtures/catalogMock';

interface SlugTestState {
  products: ApiProduct[];
  brands: ApiBrand[];
  categories: ApiCategory[];
  industries: ApiIndustry[];
  productPosts: Record<string, unknown>[];
  productPatches: Record<string, unknown>[];
  brandPosts: Record<string, unknown>[];
  brandPatches: Record<string, unknown>[];
  categoryPosts: Record<string, unknown>[];
  categoryPatches: Record<string, unknown>[];
  industryPosts: Record<string, unknown>[];
  industryPatches: Record<string, unknown>[];
}

async function setupStatefulSlugApi(
  page: Page,
  options?: {
    v1Tree?: boolean;
    conflictProductSlugs?: string[];
    conflictBrandSlugs?: string[];
  },
): Promise<SlugTestState> {
  const sample = createMockCatalogPayload();
  const node = (id: number, parent_id: number, slug: string, name: string): ApiCategory => ({
    id,
    parent_id,
    slug,
    name,
    sort_position: id,
    image_url: null,
  });

  const categories: ApiCategory[] = options?.v1Tree
    ? [
        ...sample.categories.filter((c) => c.parent_id === null),
        node(102, 10, 'familia-termometros', 'Termómetros'),
        node(103, 102, 'tipo-termometros-de-ambiente-y-ventana', 'De ambiente y ventana'),
        node(104, 102, 'tipo-termometros-para-refrigeracion', 'Para refrigeración'),
        node(15, 20, 'lupas', 'Lupas'),
        node(130, 15, 'tipo-lupas-cuentahilos', 'Cuentahílos'),
      ]
    : sample.categories;

  const products: ApiProduct[] = options?.v1Tree
    ? sample.products.map((p, i) => ({
        ...p,
        category_ids: [i < 3 ? 103 : 130],
        tag_ids: [],
      }))
    : sample.products;

  const state: SlugTestState = {
    products,
    brands: sample.brands,
    categories,
    industries: sample.industries,
    productPosts: [],
    productPatches: [],
    brandPosts: [],
    brandPatches: [],
    categoryPosts: [],
    categoryPatches: [],
    industryPosts: [],
    industryPatches: [],
  };

  let nextId = 500;
  const conflictProductSlugs = new Set(options?.conflictProductSlugs ?? []);
  const conflictBrandSlugs = new Set(options?.conflictBrandSlugs ?? []);

  await mockAdminSession(page);

  await page.route('**/api/tags*', (route) => route.fulfill({ status: 200, json: [] }));

  await page.route(/\/api\/products(\/\d+)?(\?.*)?$/, async (route) => {
    const req = route.request();
    const method = req.method();
    const match = new URL(req.url()).pathname.match(/\/api\/products\/(\d+)$/);

    if (method === 'GET') {
      return route.fulfill({ status: 200, json: state.products });
    }
    if (method === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown>;
      state.productPosts.push(body);
      const slug = String(body.slug ?? '');
      if (conflictProductSlugs.has(slug) || state.products.some((p) => p.slug === slug)) {
        return route.fulfill({ status: 409, json: { error: 'Duplicate slug' } });
      }
      const created: ApiProduct = {
        id: nextId++,
        sort_position: nextId,
        legacy_id: null,
        type: String(body.type ?? 'simple'),
        name: String(body.name ?? ''),
        slug,
        description: (body.description as string | null) ?? null,
        characteristics: (body.characteristics as string | null) ?? null,
        published: Boolean(body.published),
        featured: Boolean(body.featured),
        brand_id: (body.brand_id as number | null) ?? null,
        sku: (body.sku as string | null) ?? null,
        category_ids: (body.category_ids as number[]) ?? [],
        tag_ids: (body.tag_ids as number[]) ?? [],
        industry_ids: (body.industry_ids as number[]) ?? [],
        images: [],
      };
      state.products.unshift(created);
      return route.fulfill({ status: 201, json: created });
    }
    if (method === 'PATCH' && match) {
      const id = Number(match[1]);
      const product = state.products.find((p) => p.id === id);
      if (!product) return route.fulfill({ status: 404, json: { error: 'Not found' } });
      const body = req.postDataJSON() as Record<string, unknown>;
      state.productPatches.push(body);
      if (
        typeof body.slug === 'string' &&
        (conflictProductSlugs.has(body.slug) ||
          state.products.some((p) => p.id !== id && p.slug === body.slug))
      ) {
        return route.fulfill({ status: 409, json: { error: 'Duplicate slug' } });
      }
      Object.assign(product, body);
      return route.fulfill({ status: 200, json: product });
    }
    return route.fulfill({ status: 404, json: { error: 'Not found' } });
  });

  await page.route(/\/api\/brands(\/\d+)?(\?.*)?$/, async (route) => {
    const req = route.request();
    const method = req.method();
    const match = new URL(req.url()).pathname.match(/\/api\/brands\/(\d+)$/);

    if (method === 'GET') {
      return route.fulfill({ status: 200, json: state.brands });
    }
    if (method === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown>;
      state.brandPosts.push(body);
      const slug = String(body.slug ?? '');
      if (conflictBrandSlugs.has(slug) || state.brands.some((b) => b.slug === slug)) {
        return route.fulfill({ status: 409, json: { error: 'Duplicate slug' } });
      }
      const created: ApiBrand = {
        id: nextId++,
        name: String(body.name ?? ''),
        slug,
        description: (body.description as string | null) ?? null,
        website_url: (body.website_url as string | null) ?? null,
        image_url: (body.image_url as string | null) ?? null,
      };
      state.brands.push(created);
      return route.fulfill({ status: 201, json: created });
    }
    if (method === 'PATCH' && match) {
      const id = Number(match[1]);
      const brand = state.brands.find((b) => b.id === id);
      if (!brand) return route.fulfill({ status: 404, json: { error: 'Not found' } });
      const body = req.postDataJSON() as Record<string, unknown>;
      state.brandPatches.push(body);
      Object.assign(brand, body);
      return route.fulfill({ status: 200, json: brand });
    }
    return route.fulfill({ status: 404, json: { error: 'Not found' } });
  });

  await page.route(/\/api\/categories(\/\d+)?(\?.*)?$/, async (route) => {
    const req = route.request();
    const method = req.method();
    const match = new URL(req.url()).pathname.match(/\/api\/categories\/(\d+)$/);

    if (method === 'GET') {
      return route.fulfill({ status: 200, json: state.categories });
    }
    if (method === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown>;
      state.categoryPosts.push(body);
      const slug = String(body.slug ?? '');
      if (state.categories.some((c) => c.slug === slug)) {
        return route.fulfill({ status: 409, json: { error: 'Duplicate slug' } });
      }
      const created: ApiCategory = {
        id: nextId++,
        name: String(body.name ?? ''),
        slug,
        parent_id: (body.parent_id as number | null) ?? null,
        sort_position: nextId,
        image_url: null,
      };
      state.categories.push(created);
      return route.fulfill({ status: 201, json: created });
    }
    if (method === 'PATCH' && match) {
      const id = Number(match[1]);
      const cat = state.categories.find((c) => c.id === id);
      if (!cat) return route.fulfill({ status: 404, json: { error: 'Not found' } });
      const body = req.postDataJSON() as Record<string, unknown>;
      state.categoryPatches.push(body);
      Object.assign(cat, body);
      return route.fulfill({ status: 200, json: cat });
    }
    return route.fulfill({ status: 404, json: { error: 'Not found' } });
  });

  await page.route(/\/api\/industries(\/\d+)?(\?.*)?$/, async (route) => {
    const req = route.request();
    const method = req.method();
    const match = new URL(req.url()).pathname.match(/\/api\/industries\/(\d+)$/);

    if (method === 'GET') {
      return route.fulfill({ status: 200, json: state.industries });
    }
    if (method === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown>;
      state.industryPosts.push(body);
      const slug = String(body.slug ?? '');
      if (state.industries.some((i) => i.slug === slug)) {
        return route.fulfill({ status: 409, json: { error: 'Duplicate slug' } });
      }
      const created: ApiIndustry = {
        id: nextId++,
        name: String(body.name ?? ''),
        slug,
        image_url: null,
        sort_position: nextId,
      };
      state.industries.push(created);
      return route.fulfill({ status: 201, json: created });
    }
    if (method === 'PATCH' && match) {
      const id = Number(match[1]);
      const ind = state.industries.find((i) => i.id === id);
      if (!ind) return route.fulfill({ status: 404, json: { error: 'Not found' } });
      const body = req.postDataJSON() as Record<string, unknown>;
      state.industryPatches.push(body);
      Object.assign(ind, body);
      return route.fulfill({ status: 200, json: ind });
    }
    return route.fulfill({ status: 404, json: { error: 'Not found' } });
  });

  return state;
}

test.describe('Admin slug management & collision recovery', () => {
  test('product create auto-slugs, supports manual override/resume, validates format, and recovers from 409 collision without renaming', async ({
    page,
  }) => {
    const state = await setupStatefulSlugApi(page, {
      conflictProductSlugs: ['termometro-digital-pro'],
    });
    await page.goto('/admin.html');

    await page.click('#heroNewProductBtn');
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
    await expect(page.locator('#pSlugWarn')).toBeHidden();

    // Auto-populates from name (stripping accents) and updates URL preview
    await page.fill('#pName', 'Termómetro Digital Pro');
    await expect(page.locator('#pSlug')).toHaveValue('termometro-digital-pro');
    await expect(page.locator('#pSlugPreview')).toContainText('/producto/termometro-digital-pro');

    // Manual override stops auto-sync
    await page.fill('#pSlug', 'mi-slug-manual');
    await page.fill('#pName', 'Termómetro Digital Pro Plus');
    await expect(page.locator('#pSlug')).toHaveValue('mi-slug-manual');

    // Clearing slug resumes auto-sync on next name edit
    await page.fill('#pSlug', '');
    await page.fill('#pName', 'Termómetro Digital Pro');
    await expect(page.locator('#pSlug')).toHaveValue('termometro-digital-pro');

    // Select a subcategory so validation tests focus on slug
    await page.locator('#pSubcatsGrid input[type="checkbox"]').first().check();

    // Invalid slug format is blocked client-side
    await page.fill('#pSlug', 'Slug Con Espacios!');
    await page.click('#saveProductBtn');
    await expect(page.locator('#formError')).toContainText('letras minúsculas, números y guiones');
    expect(state.productPosts).toHaveLength(0);

    // Empty slug is blocked client-side
    await page.fill('#pSlug', '');
    await page.click('#saveProductBtn');
    await expect(page.locator('#formError')).toContainText('Completá el slug');
    expect(state.productPosts).toHaveLength(0);

    // 409 collision recovery: submit colliding slug -> helpful message -> edit slug only -> succeeds with original name
    await page.fill('#pSlug', 'termometro-digital-pro');
    await page.click('#saveProductBtn');
    await expect(page.locator('#formError')).toContainText('Ya existe');
    await expect(page.locator('#formError')).toContainText('Slug / URL');
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);

    await page.fill('#pSlug', 'termometro-digital-pro-v2');
    await page.click('#saveProductBtn');
    await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);
    expect(state.productPosts).toHaveLength(2);
    expect(state.productPosts[1]).toMatchObject({
      name: 'Termómetro Digital Pro',
      slug: 'termometro-digital-pro-v2',
    });
  });

  test('product edit preserves slug on name change, warns on slug change, tracks dirty state, and sends changed-only PATCH', async ({
    page,
  }) => {
    const state = await setupStatefulSlugApi(page);
    await page.goto('/admin.html');

    const editBtn = page.locator('#productsTableBody [data-edit-prod="1"]');
    await editBtn.click();
    await expect(page.locator('#pSlug')).toHaveValue('klimalogg-pro');
    await expect(page.locator('#pSlugPreview')).toContainText('/producto/klimalogg-pro');
    await expect(page.locator('#pSlugWarn')).toBeHidden();

    // Editing product name keeps slug untouched and omits slug from PATCH
    await page.fill('#pName', 'KlimaLogg Pro Actualizado');
    await expect(page.locator('#pSlug')).toHaveValue('klimalogg-pro');
    await expect(page.locator('#pSlugWarn')).toBeHidden();
    await page.click('#saveProductBtn');
    await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);
    expect(state.productPatches[0]).toEqual({ name: 'KlimaLogg Pro Actualizado' });

    // Reopen: editing slug shows warning and marks drawer dirty
    await editBtn.click();
    await page.fill('#pSlug', 'klimalogg-pro-nuevo');
    await expect(page.locator('#pSlugWarn')).toBeVisible();
    await expect(page.locator('#pSlugWarn')).toContainText('modifica la URL pública');

    // Axe check on open product drawer with slug warning visible
    const drawerAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(drawerAxe.violations).toEqual([]);

    // Dirty tracking triggers confirm prompt on Cancel
    let prompted = false;
    page.once('dialog', async (dialog) => {
      prompted = true;
      await dialog.dismiss();
    });
    await page.click('#cancelDrawerBtn');
    expect(prompted).toBe(true);
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);

    // Save sends only the changed slug in PATCH
    await page.click('#saveProductBtn');
    await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);
    expect(state.productPatches[1]).toEqual({ slug: 'klimalogg-pro-nuevo' });
  });

  test('brand modal auto-fills slug, recovers from 409 collision, preserves slug on rename, and sends changed-only PATCH', async ({
    page,
  }) => {
    const state = await setupStatefulSlugApi(page, {
      conflictBrandSlugs: ['medicion-sur'],
    });
    await page.goto('/admin.html');
    await page.click('button[data-view="brands"]');

    // Create brand with auto-slug and 409 collision recovery
    await page.click('#newBrandBtn');
    await page.fill('#brandName', 'Medición Sur');
    await expect(page.locator('#brandSlug')).toHaveValue('medicion-sur');
    await expect(page.locator('#brandSlugPreview')).toContainText('/catalogo?brand=medicion-sur');
    await expect(page.locator('#brandSlugWarn')).toBeHidden();

    // Invalid slug rejected client-side
    await page.fill('#brandSlug', 'INVALID_SLUG');
    await page.click('#saveBrandBtn');
    await expect(page.locator('#brandFormError')).toContainText(
      'letras minúsculas, números y guiones',
    );
    expect(state.brandPosts).toHaveLength(0);

    // Colliding slug -> 409 -> edit slug only -> succeeds
    await page.fill('#brandSlug', 'medicion-sur');
    await page.click('#saveBrandBtn');
    await expect(page.locator('#brandFormError')).toContainText('Ya existe');
    await expect(page.locator('#brandFormError')).toContainText('Slug / URL');

    await page.fill('#brandSlug', 'medicion-sur-ar');
    await page.click('#saveBrandBtn');
    await expect(page.locator('#brandModalBackdrop')).toBeHidden();
    expect(state.brandPosts[1]).toMatchObject({
      name: 'Medición Sur',
      slug: 'medicion-sur-ar',
    });

    // Edit brand: rename keeps slug untouched
    await page.locator('.brand-row[data-brand-id="1"] [data-edit-brand="1"]').click();
    await expect(page.locator('#brandSlug')).toHaveValue('tfa-germany');
    await expect(page.locator('#brandSlugWarn')).toBeHidden();
    await page.fill('#brandName', 'TFA Germany Oficial');
    await expect(page.locator('#brandSlug')).toHaveValue('tfa-germany');
    await page.click('#saveBrandBtn');
    await expect(page.locator('#brandModalBackdrop')).toBeHidden();
    expect(state.brandPatches[0]).toEqual({ name: 'TFA Germany Oficial' });

    // Edit brand slug: shows warning, tracks dirty state, passes Axe, and sends slug PATCH
    await page.locator('.brand-row[data-brand-id="1"] [data-edit-brand="1"]').click();
    await page.fill('#brandSlug', 'tfa-dostmann');
    await expect(page.locator('#brandSlugWarn')).toBeVisible();

    const modalAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(modalAxe.violations).toEqual([]);

    let brandPrompted = false;
    page.once('dialog', async (dialog) => {
      brandPrompted = true;
      await dialog.dismiss();
    });
    await page.click('#cancelBrandModalBtn');
    expect(brandPrompted).toBe(true);
    await expect(page.locator('#brandModalBackdrop')).toBeVisible();

    await page.click('#saveBrandBtn');
    await expect(page.locator('#brandModalBackdrop')).toBeHidden();
    expect(state.brandPatches[1]).toEqual({ slug: 'tfa-dostmann' });
  });

  test('subcategory creation generates semantic slugs (no numeric IDs) and inline taxonomy slug editing works with Axe compliance', async ({
    page,
  }) => {
    const state = await setupStatefulSlugApi(page, { v1Tree: true });
    await page.goto('/admin.html');
    await page.click('button[data-view="subcategories"]');

    // Existing slugs are shown in subcategory rows
    await expect(page.locator('#subcatListMedicion')).toContainText('familia-termometros');
    await expect(page.locator('#subcatListMedicion')).toContainText(
      'tipo-termometros-de-ambiente-y-ventana',
    );
    await expect(page.locator('#subcatListOptica')).toContainText('lupas');

    // 1. Subcategory under familia-termometros -> tipo-termometros-<name> (NOT tipo-102-...)
    await page.selectOption('#newSubcatCat', '102');
    await page.fill('#newSubcatName', 'De Cocina y Horno');
    await expect(page.locator('#newSubcatSlugPreview')).toContainText(
      '/catalogo/tipo-termometros-de-cocina-y-horno',
    );
    await page.click('#addSubcatForm button[type="submit"]');
    await expect(page.locator('#subcatListMedicion')).toContainText(
      'tipo-termometros-de-cocina-y-horno',
    );
    expect(state.categoryPosts[0]).toEqual({
      name: 'De Cocina y Horno',
      slug: 'tipo-termometros-de-cocina-y-horno',
      parent_id: 102,
    });

    // 2. Subcategory under lupas -> tipo-lupas-<name> (NOT tipo-15-...)
    await page.selectOption('#newSubcatCat', '15');
    await page.fill('#newSubcatName', 'De Mesa con Pinza');
    await expect(page.locator('#newSubcatSlugPreview')).toContainText(
      '/catalogo/tipo-lupas-de-mesa-con-pinza',
    );
    await page.click('#addSubcatForm button[type="submit"]');
    await expect(page.locator('#subcatListOptica')).toContainText(
      'tipo-lupas-de-mesa-con-pinza',
    );
    expect(state.categoryPosts[1]).toEqual({
      name: 'De Mesa con Pinza',
      slug: 'tipo-lupas-de-mesa-con-pinza',
      parent_id: 15,
    });

    // 3. Top-level family under root category -> familia-<name>
    await page.selectOption('#newSubcatCat', '10');
    await page.fill('#newSubcatName', 'Básculas Digitales');
    await expect(page.locator('#newSubcatSlugPreview')).toContainText(
      '/catalogo/familia-basculas-digitales',
    );
    await page.click('#addSubcatForm button[type="submit"]');
    expect(state.categoryPosts[2]).toEqual({
      name: 'Básculas Digitales',
      slug: 'familia-basculas-digitales',
      parent_id: 10,
    });

    // 4. Inline edit subcategory: name-only omits slug; slug edit shows warning, marks beforeunload dirty, and sends slug PATCH
    await page.click('[data-edit-sub="103"]');
    await expect(page.locator('#editSubSlug')).toHaveValue('tipo-termometros-de-ambiente-y-ventana');
    await expect(page.locator('#editSubSlugWarn')).toBeHidden();
    await page.fill('#editSubName', 'Ambiente y Ventana');
    await page.click('[data-save-sub="103"]');
    await expect(page.locator('#subcatListMedicion')).toContainText('Ambiente y Ventana');
    expect(state.categoryPatches[0]).toEqual({ name: 'Ambiente y Ventana' });

    await page.click('[data-edit-sub="103"]');
    await page.fill('#editSubSlug', 'tipo-termometros-ambiente');
    await expect(page.locator('#editSubSlugWarn')).toBeVisible();

    const subcatDirty = await page.evaluate(() => {
      const ev = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    expect(subcatDirty).toBe(true);

    // Axe check on subcategories view while inline editing with warning visible
    const subcatAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(subcatAxe.violations).toEqual([]);

    await page.click('[data-save-sub="103"]');
    await expect(page.locator('#subcatListMedicion')).toContainText('tipo-termometros-ambiente');
    expect(state.categoryPatches[1]).toEqual({ slug: 'tipo-termometros-ambiente' });

    // 5. Industries view: displays slugs, supports optional custom slug on create and inline slug editing
    await page.click('button[data-view="industries"]');
    await expect(page.locator('#industriesManageList')).toContainText('laboratorios');

    await page.fill('#newIndustryName', 'Energías Renovables');
    await page.fill('#newIndustrySlug', 'energias-limpias');
    await expect(page.locator('#newIndustrySlugPreview')).toContainText(
      '/catalogo?industry=energias-limpias',
    );
    await page.click('#addIndustryForm button[type="submit"]');
    expect(state.industryPosts[0]).toEqual({
      name: 'Energías Renovables',
      slug: 'energias-limpias',
    });

    await page.click('[data-edit-ind="100"]');
    await expect(page.locator('#editIndSlug')).toHaveValue('laboratorios');
    await expect(page.locator('#editIndSlugWarn')).toBeHidden();
    await page.fill('#editIndSlug', 'laboratorio-clinico');
    await expect(page.locator('#editIndSlugWarn')).toBeVisible();

    const indDirty = await page.evaluate(() => {
      const ev = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    expect(indDirty).toBe(true);

    // Axe check on industries view while inline editing with warning visible
    const indAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(indAxe.violations).toEqual([]);

    await page.click('[data-save-ind="100"]');
    await expect(page.locator('#industriesManageList')).toContainText('laboratorio-clinico');
    expect(state.industryPatches[0]).toEqual({ slug: 'laboratorio-clinico' });
  });
});
