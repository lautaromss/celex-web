import type { CatalogSort } from '../../types/catalog';
import type { CatalogProduct, LiveCatalogSnapshot } from '../../types/liveCatalog';
import { legacyCategories, type LegacyCategory } from './legacyCategories';

export interface CatalogUIState {
  selectedCategoryId: number | null;
  legacyCategory: LegacyCategory | null;
  tagIds: Set<number>;
  brandIds: Set<number>;
  industryIds: Set<number>;
  q: string;
  sort: CatalogSort;
}

const INDUSTRY_PARAM_ALIASES: Record<string, string[]> = {
  'laboratorio y quimica': ['laboratorios', 'quimica'],
  'petroleo, gas y mineria': ['oil-gas', 'minera'],
  'alimentos y refrigeracion': ['alimentos', 'refrigeracion'],
  agroindustria: ['agricultura'],
  'farmaceutica y veterinaria': ['farmaceutica', 'veterinaria'],
  'transporte y logistica': ['transporte'],
  opticas: ['optica'],
  'ferreteria industrial': ['ferreteria-industrial'],
  librerias: ['libreria'],
  'regalos empresariales': ['regalos-empresariales'],
};

const CATEGORY_PARAM_ALIASES: Record<string, string> = {
  medicion: 'instrumentos-de-medicion',
  optica: 'instrumentos-opticos',
};

const BRAND_PARAM_ALIASES: Record<string, string[]> = {
  'tfa-germany': ['tfa-germany', 'tfa'],
  'luft-germany': ['luft-germany', 'luft'],
  'galileo-italy': ['galileo-italy', 'galileo'],
  'torricelli-italy': ['torricelli-italy', 'torricelli'],
  'copernico-europa': ['copernico-europa', 'copernico'],
};

export function defaultFilters(): CatalogUIState {
  return {
    selectedCategoryId: null,
    legacyCategory: null,
    tagIds: new Set(),
    brandIds: new Set(),
    industryIds: new Set(),
    q: '',
    sort: 'featured',
  };
}

export function normalizeKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

interface Lookup {
  id: number;
  slug: string;
  name: string;
}

function resolve<T extends Lookup>(items: T[], value: string): T | undefined {
  const key = normalizeKey(value);
  return items.find((item) => item.slug === key) ??
    items.find((item) => String(item.id) === key || normalizeKey(item.name) === key);
}

function selectedIds(items: Lookup[], values: string[]): Set<number> {
  const ids = new Set<number>();
  for (const value of values) {
    const item = resolve(items, value);
    if (item) ids.add(item.id);
  }
  return ids;
}

export function productUrlKey(product: Pick<CatalogProduct, 'id' | 'slug' | 'sku'>): string {
  return product.slug?.trim() || product.sku?.trim() || String(product.id);
}

export function resolveProductParam(
  products: CatalogProduct[],
  value: string | null,
): CatalogProduct | null {
  if (!value?.trim()) return null;
  const key = normalizeKey(value);
  return (
    products.find((item) => normalizeKey(item.slug) === key) ??
    products.find((item) => item.sku !== null && normalizeKey(item.sku) === key) ??
    products.find((item) => String(item.id) === key) ??
    null
  );
}

export function readCatalogUrl(params: URLSearchParams, snapshot: LiveCatalogSnapshot) {
  const filters = defaultFilters();
  const tags = params.getAll('tag');
  const category = normalizeKey(params.get('cat') ?? '');
  if (category) {
    const slug = Object.hasOwn(CATEGORY_PARAM_ALIASES, category)
      ? CATEGORY_PARAM_ALIASES[category] ?? category
      : category;
    const current = resolve(snapshot.categories, slug);
    if (current) {
      filters.selectedCategoryId = current.id;
    } else {
      const legacy = resolve(legacyCategories, category);
      if (legacy?.family) {
        filters.selectedCategoryId = snapshot.categories.find((c) => c.slug === legacy.family)?.id ?? null;
      }
      if (legacy?.legacyIds) filters.legacyCategory = legacy;
      if (legacy?.tag) tags.push(legacy.tag);
    }
  }

  filters.tagIds = selectedIds(snapshot.tags, tags);
  const brands = params.getAll('brand').flatMap((value) => {
    const key = normalizeKey(value);
    return Object.hasOwn(BRAND_PARAM_ALIASES, key) ? BRAND_PARAM_ALIASES[key] ?? [] : [key];
  });
  filters.brandIds = selectedIds(snapshot.brands, brands);
  const industries = params.getAll('industry').flatMap((value) => {
    const key = normalizeKey(value);
    return Object.hasOwn(INDUSTRY_PARAM_ALIASES, key) ? INDUSTRY_PARAM_ALIASES[key] ?? [] : [key];
  });
  filters.industryIds = selectedIds(snapshot.industries, industries);
  filters.q = params.get('q') ?? '';
  const sort = params.get('sort');
  if (sort === 'brand' || sort === 'sku' || sort === 'name') filters.sort = sort;

  const rawPage = params.get('page') ?? '';
  const page = /^[1-9]\d*$/.test(rawPage) ? Number(rawPage) : 1;
  const product = resolveProductParam(snapshot.products, params.get('product'));
  return { filters, page: Number.isSafeInteger(page) ? page : 1, product };
}

export function catalogUrl(
  url: URL,
  snapshot: LiveCatalogSnapshot,
  filters: CatalogUIState,
  page: number,
  activeProduct: CatalogProduct | null = null,
): URL {
  const params = url.searchParams;
  // Leave campaign parameters and the fragment intact.
  for (const key of ['cat', 'tag', 'brand', 'industry', 'q', 'sort', 'page', 'product']) params.delete(key);

  // Retired groups without an equivalent tag need their original slug to recover the exact subset.
  const category = filters.legacyCategory ??
    snapshot.categories.find((item) => item.id === filters.selectedCategoryId);
  if (category) params.set('cat', category.slug);

  function appendSlugs(key: string, items: Lookup[], ids: Set<number>): void {
    for (const id of ids) {
      const item = items.find((entry) => entry.id === id);
      if (item) params.append(key, item.slug);
    }
  }
  appendSlugs('tag', snapshot.tags, filters.tagIds);
  appendSlugs('brand', snapshot.brands, filters.brandIds);
  appendSlugs('industry', snapshot.industries, filters.industryIds);
  if (filters.q) params.set('q', filters.q);
  if (filters.sort !== 'featured') params.set('sort', filters.sort);
  if (page > 1) params.set('page', String(page));
  if (activeProduct) params.set('product', productUrlKey(activeProduct));
  return url;
}
