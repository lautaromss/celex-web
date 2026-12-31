import { catalogPath, replacedCategories } from './catalogSeo';
import { industrySlugs, normalizeKey } from '../../config/industryLinks';
export { normalizeKey } from '../../config/industryLinks';
import { hasFamilies, scopedFilters } from '../../config/catalogFilters';
import { retiredFamilies } from './retiredFamilies';
import type { CatalogSort } from '../../types/catalog';
import type { CatalogProduct, LiveCatalogSnapshot } from '../../types/liveCatalog';
import { legacyCategories, type LegacyCategory } from './legacyCategories';

export interface CatalogUIState {
  selectedCategoryId: number | null;
  legacyCategory: LegacyCategory | null;
  tagIds: Set<number>;
  facets: Map<string, Set<number>>;
  brandIds: Set<number>;
  industryIds: Set<number>;
  q: string;
  sort: CatalogSort;
}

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
    facets: new Map(),
    brandIds: new Set(),
    industryIds: new Set(),
    q: '',
    sort: 'position',
  };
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
    const exact = (c: Lookup) => c.slug === slug || String(c.id) === slug;
    const v1 = hasFamilies(snapshot.categories);
    const archived = v1 ? [...legacyCategories, ...retiredFamilies] : legacyCategories;
    // "termometros" is a historical subset even though a new family has that name.
    const current = snapshot.categories.find(exact) ??
      snapshot.categories.find(c => c.slug === replacedCategories.get(slug)) ??
      (archived.some(exact) ? undefined : resolve(snapshot.categories, slug));
    if (current) {
      filters.selectedCategoryId = current.id;
    } else {
      const legacy = archived.find(exact) ?? resolve(archived, category);
      const family = snapshot.categories.find(c => c.slug === legacy?.family);
      const retired = v1 && retiredFamilies.find(c => c.slug === legacy?.family);
      if (legacy?.legacyIds) {
        filters.legacyCategory = legacy;
        if (!v1) filters.selectedCategoryId = family?.id ?? null;
      } else if (retired) {
        filters.legacyCategory = retired;
      } else if (family) {
        filters.selectedCategoryId = family.id;
      }
      if (legacy?.tag) tags.push(legacy.tag);
    }
  }
  const values = params.getAll('f');
  for (const group of scopedFilters(snapshot, filters.selectedCategoryId)) {
    const ids = values.flatMap(value => {
      const option = group.options.find(o => value === group.key + '.' + o.slug);
      return option ? [option.id] : [];
    });
    if (group.key === 'lectura' && ids.length > 1) ids.splice(0, ids.length - 1);
    if (ids.length) filters.facets.set(group.key, new Set(ids));
  }
  filters.tagIds = selectedIds(snapshot.tags, tags);
  const brands = params.getAll('brand').flatMap((value) => {
    const key = normalizeKey(value);
    return Object.hasOwn(BRAND_PARAM_ALIASES, key) ? BRAND_PARAM_ALIASES[key] ?? [] : [key];
  });
  filters.brandIds = selectedIds(snapshot.brands, brands);
  const industries = params.getAll('industry').flatMap(industrySlugs);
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
): URL {
  const params = url.searchParams;
  // Leave campaign parameters and the fragment intact.
  for (const key of ['cat', 'tag', 'f', 'brand', 'industry', 'q', 'sort', 'page', 'product']) params.delete(key);

  // Retired groups without an equivalent tag need their original slug to recover the exact subset.
  const category = filters.legacyCategory ??
    snapshot.categories.find((item) => item.id === filters.selectedCategoryId);
  url.pathname = catalogPath(filters.legacyCategory ? undefined : category);
  if (filters.legacyCategory) params.set('cat', filters.legacyCategory.slug);

  function appendSlugs(key: string, items: Lookup[], ids: Set<number>): void {
    for (const id of ids) {
      const item = items.find((entry) => entry.id === id);
      if (item) params.append(key, item.slug);
    }
  }
  appendSlugs('tag', snapshot.tags, filters.tagIds);
  for (const group of scopedFilters(snapshot, filters.selectedCategoryId)) {
    for (const option of group.options) {
      if (filters.facets.get(group.key)?.has(option.id)) params.append('f', group.key + '.' + option.slug);
    }
  }
  appendSlugs('brand', snapshot.brands, filters.brandIds);
  appendSlugs('industry', snapshot.industries, filters.industryIds);
  if (filters.q) params.set('q', filters.q);
  if (filters.sort !== 'position') params.set('sort', filters.sort);
  if (page > 1) params.set('page', String(page));
  return url;
}
