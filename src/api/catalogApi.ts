import type { CatalogData, CategoryId, Product, ProductInput, Subcategory } from '../types/catalog';
import type { ApiBrand, ApiCategory, ApiIndustry, ApiProduct } from '../types/liveCatalog';
import { apiClient as api } from './client';
import { resolveImageUrl } from './liveCatalogApi';

async function all<T>(path: string): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const page = await api.get<T[]>(path, { limit: '100', offset: String(rows.length) });
    rows.push(...page);
    if (page.length < 100) return rows;
  }
}

function slug(name: string) {
  const value = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 200)
    .replace(/^-|-$/g, '');
  if (!value) throw new Error('El nombre debe incluir letras o números.');
  return value;
}

function primary(p: ApiProduct) {
  return p.images.find((img) => img.is_primary) ?? p.images[0];
}

async function getCatalog(): Promise<CatalogData> {
  const [items, categories, brands, industries] = await Promise.all([
    api.get<ApiProduct[]>('/products'),
    all<ApiCategory>('/categories'),
    all<ApiBrand>('/brands'),
    all<ApiIndustry>('/industries'),
  ]);
  function root(key: string) {
    const row = categories.find((c) => c.parent_id === null && c.slug === key);
    if (!row) throw new Error('Falta una categoría principal del catálogo.');
    return row.id;
  }
  const roots = {
    medicion: root('instrumentos-de-medicion'),
    optica: root('instrumentos-opticos'),
  };
  const subcategories: Subcategory[] = [];
  for (const category of Object.keys(roots) as CategoryId[]) {
    for (const c of categories.filter((c) => c.parent_id === roots[category])) {
      subcategories.push({ id: String(c.id), name: c.name, category });
    }
  }
  const products = items.map((source): Product => {
    const children = subcategories.filter((c) => source.category_ids.includes(Number(c.id)));
    const category =
      children[0]?.category ??
      (Object.keys(roots) as CategoryId[]).find((key) =>
        source.category_ids.includes(roots[key]),
      ) ??
      null;
    const specs = source.characteristics ?? '';
    return {
      source,
      id: source.id,
      name: source.name,
      sku: source.sku ?? '',
      brand: String(source.brand_id ?? ''),
      category,
      subcategories: children.map((c) => c.id),
      industries: source.industry_ids.map(String),
      image: resolveImageUrl(primary(source)?.url) ?? '',
      description: source.description ?? '',
      characteristics: typeof specs === 'string' ? specs : JSON.stringify(specs, null, 2),
      featured: source.featured,
      published: source.published,
    };
  });
  return {
    products,
    roots,
    brands,
    subcategories,
    industries: industries.map((i) => ({ id: String(i.id), name: i.name })),
  };
}

function sameIds(a: string[], b: string[]) {
  return a.length === b.length && a.every((id) => b.includes(id));
}

// D1 replaces each supplied relationship array. Omit untouched collections on PATCH.
function productBody(input: ProductInput, previous?: Product) {
  const body: Record<string, unknown> = previous ? {} : { type: 'simple', slug: slug(input.name) };
  for (const key of ['name', 'published', 'featured'] as const) {
    if (input[key] !== previous?.[key]) body[key] = input[key];
  }
  for (const key of ['sku', 'description', 'characteristics'] as const) {
    if (input[key] !== previous?.[key]) body[key] = input[key] || null;
  }
  if (previous?.brand !== input.brand) body.brand_id = Number(input.brand) || null;
  if (!previous || !sameIds(previous.subcategories, input.subcategories)) {
    body.category_ids = input.subcategories.map(Number);
  }
  if (!previous || !sameIds(previous.industries, input.industries)) {
    body.industry_ids = input.industries.map(Number);
  }
  if (input.images !== undefined) body.images = input.images;
  return body;
}

export const catalogApi = {
  getCatalog,
  createProduct: (input: ProductInput) => api.post('/products', productBody(input)),
  async updateProduct(previous: Product, input: ProductInput) {
    const body = productBody(input, previous);
    if (Object.keys(body).length) await api.patch('/products/' + previous.id, body);
  },
  deleteProduct: (id: number) => api.delete('/products/' + id),
  createSubcategory: (name: string, parent_id: number) =>
    api.post('/categories', { name, slug: slug(name), parent_id }),
  updateSubcategory: (id: string, name: string, parent_id: number) =>
    api.patch('/categories/' + id, { name, parent_id }),
  deleteSubcategory: (id: string) => api.delete('/categories/' + id),
  createIndustry: ({ name }: { name: string }) =>
    api.post('/industries', { name, slug: slug(name) }),
  updateIndustry: (id: string, input: { name: string }) => api.patch('/industries/' + id, input),
  deleteIndustry: (id: string) => api.delete('/industries/' + id),
};
