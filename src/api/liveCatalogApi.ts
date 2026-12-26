import { byPosition, catalogOrder } from '../config/catalogOrder';
import { categoryPath } from '../config/catalogFilters';
import { API_CONFIG, CATALOG_IMAGE_BASE_URL } from '../config/site';
import type {
  ApiBrand,
  ApiCategory,
  ApiIndustry,
  ApiProduct,
  ApiTag,
  CatalogCategoryNode,
  CatalogImage,
  CatalogProduct,
  LiveCatalogSnapshot,
} from '../types/liveCatalog';
import { extractPlainText, sanitizeProductHtml } from '../utils/sanitize';

const EXCLUDED_CATEGORY_SLUGS = new Set(['sin-categorizar']);
const EXCLUDED_INDUSTRY_SLUGS = new Set(['ingresos']);

// Public pages must not request drafts when an administrator is signed in.
function publicFetch(url: string, options?: RequestInit) {
  return fetch(url, { ...options, credentials: 'omit' });
}

async function parseJsonResponse<T>(
  promise: Promise<Response>,
  label: string,
): Promise<T> {
  const response = await promise;
  if (!response.ok) {
    throw new Error(`Error al cargar ${label} (HTTP ${response.status}).`);
  }
  return (await response.json()) as T;
}

async function fetchDictionary<T>(base: string, path: string, label: string, firstPage?: Promise<Response>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const offset = rows.length;
    const page = await parseJsonResponse<T[]>(
      firstPage ?? publicFetch(`${base}/api/${path}?limit=100&offset=${offset}`, {
        headers: { Accept: 'application/json' },
      }),
      label,
    );
    firstPage = undefined;
    rows.push(...page);
    if (page.length < 100) return rows;
  }
}

function catalogImages(product: ApiProduct): CatalogImage[] {
  // Only the public presentation puts the primary first. Keep the saved order intact.
  return [...(product.images ?? [])]
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.sort_position - b.sort_position)
    .flatMap(image => {
      const url = resolveImageUrl(image.url);
      return url ? [{ url, alt: image.alt_text?.trim() || product.name }] : [];
    });
}

// Older uploads were saved as absolute URLs in D1. Only remap our own bucket.
const legacyImageOrigin = 'https://pub-29851300e9324ee98cc150048ee23ec7.r2.dev';

export function resolveImageUrl(url: string | undefined): string | null {
  if (!url?.trim()) return null;
  try {
    const ref = url.trim();
    const image = ref.startsWith(legacyImageOrigin + '/')
      ? new URL(CATALOG_IMAGE_BASE_URL.replace(/\/+$/, '') + ref.slice(legacyImageOrigin.length))
      : new URL(ref, CATALOG_IMAGE_BASE_URL);
    return image.protocol === 'https:' || image.protocol === 'http:' ? image.href : null;
  } catch {
    return null;
  }
}

function buildCategoryHelpers(categories: ApiCategory[]): {
  childrenByParent: Map<number, ApiCategory[]>;
  descendants: Map<number, Set<number>>;
} {
  const childrenByParent = new Map<number, ApiCategory[]>();

  for (const cat of categories) {
    const parentKey = cat.parent_id ?? 0;
    const siblings = childrenByParent.get(parentKey);
    if (siblings) siblings.push(cat);
    else childrenByParent.set(parentKey, [cat]);
  }

  for (const siblings of childrenByParent.values()) {
    siblings.sort(byPosition);
  }

  const descendants = new Map<number, Set<number>>();
  const collectDescendants = (id: number, visited = new Set<number>()): Set<number> => {
    const cached = descendants.get(id);
    if (cached) return cached;
    const set = new Set<number>([id]);
    visited.add(id);
    for (const child of childrenByParent.get(id) ?? []) {
      if (visited.has(child.id)) continue;
      for (const descId of collectDescendants(child.id, visited)) {
        set.add(descId);
      }
    }
    descendants.set(id, set);
    return set;
  };

  for (const cat of categories) {
    collectDescendants(cat.id);
  }

  return { childrenByParent, descendants };
}

export async function homepageIndustries() {
  return (await fetchDictionary<ApiIndustry>(API_CONFIG.baseUrl, 'industries', 'industrias'))
    .filter(i => !EXCLUDED_INDUSTRY_SLUGS.has(i.slug)).sort(byPosition);
}

function categoryLabel(order: ReturnType<typeof catalogOrder>, ids: number[]) {
  const node = order.ordered[order.primary(ids)];
  return node && !EXCLUDED_CATEGORY_SLUGS.has(node.slug) ? node.name : null;
}

export async function fetchFeaturedProducts() {
  const base = API_CONFIG.baseUrl;
  const [products, categories] = await Promise.all([
    parseJsonResponse<ApiProduct[]>(publicFetch(`${base}/api/products?featured=true`), 'destacados'),
    fetchDictionary<ApiCategory>(base, 'categories', 'categorías', publicFetch(`${base}/api/categories?limit=100`))
      .catch(() => []), // Category labels are optional on the homepage.
  ]);
  const order = catalogOrder(categories);
  return products.filter(item => item.featured && item.published).sort(order.compare).map(item => {
    const image = catalogImages(item)[0];
    return {
      id: item.id,
      slug: item.slug?.trim() || '',
      sku: item.sku?.trim() || '',
      name: item.name,
      category: categoryLabel(order, item.category_ids),
      imageUrl: image?.url ?? null,
      imageAlt: image?.alt ?? item.name,
      description: extractPlainText(
        sanitizeProductHtml(item.description).replace(/<br\s*\/?>|<\/(?:p|li|div)>/gi, ' '),
      ),
    };
  });
}

export async function fetchLiveCatalog(usePreload = true): Promise<LiveCatalogSnapshot> {
  const preload = usePreload ? window.__CELEX_CATALOG_PRELOAD__ : undefined;
  if (preload) {
    delete window.__CELEX_CATALOG_PRELOAD__;
  }

  const base = API_CONFIG.baseUrl;
  const headers = { Accept: 'application/json' };

  const productsPromise =
    preload?.products ?? publicFetch(`${base}/api/products`, { headers });
  const categoriesPromise =
    preload?.categories ?? publicFetch(`${base}/api/categories?limit=100`, { headers });
  const brandsPromise = preload?.brands ?? publicFetch(`${base}/api/brands`, { headers });
  const industriesPromise =
    preload?.industries ?? publicFetch(`${base}/api/industries?limit=100`, { headers });

  const [rawProducts, rawCategories, rawBrands, rawIndustries, tags] = await Promise.all([
    parseJsonResponse<ApiProduct[]>(productsPromise, 'productos'),
    fetchDictionary<ApiCategory>(base, 'categories', 'categorías', categoriesPromise),
    parseJsonResponse<ApiBrand[]>(brandsPromise, 'marcas'),
    fetchDictionary<ApiIndustry>(base, 'industries', 'industrias', industriesPromise),
    fetchDictionary<ApiTag>(base, 'tags', 'etiquetas', preload?.tags),
  ]);

  const tagById = new Map(tags.map((tag) => [tag.id, tag]));
  const brandById = new Map<number, ApiBrand>(rawBrands.map((b) => [b.id, b]));
  const visibleIndustries = rawIndustries
    .filter((ind) => !EXCLUDED_INDUSTRY_SLUGS.has(ind.slug.toLowerCase()))
    .sort(byPosition);
  const industryById = new Map<number, ApiIndustry>(visibleIndustries.map((i) => [i.id, i]));

  const order = catalogOrder(rawCategories);
  const { childrenByParent, descendants } =
    buildCategoryHelpers(rawCategories);

  const products: CatalogProduct[] = rawProducts
    .filter((item) => item.published !== false)
    .sort(order.compare)
    .map((item) => {
      const brand = item.brand_id !== null ? (brandById.get(item.brand_id) ?? null) : null;
      const validIndustryIds = visibleIndustries.filter(i => item.industry_ids.includes(i.id)).map(i => i.id);
      const industryNames = validIndustryIds
        .map((id) => industryById.get(id)?.name ?? '')
        .filter((name) => name.length > 0);

      const descriptionHtml = sanitizeProductHtml(item.description);
      const descriptionText = extractPlainText(item.description);
      const sku = item.sku?.trim() || null;
      const tagIds = (item.tag_ids ?? []).filter((id) => tagById.has(id));
      const characteristics = item.characteristics?.trim() || null;
      const primaryCategoryLabel = categoryLabel(order, item.category_ids);

      const categoryNamesText = item.category_ids
        .flatMap(id => categoryPath(rawCategories, id).map(c => c.name))
        .join(' ');

      const searchText = [
        sku ?? '',
        item.name,
        brand?.name ?? '',
        descriptionText,
        characteristics ?? '',
        categoryNamesText,
        ...tagIds.map((id) => tagById.get(id)?.name),
        industryNames.join(' '),
      ]
        .join(' ')
        .toLowerCase()
        .normalize('NFD')
        .replace(/\p{M}/gu, '');

      return {
        id: item.id,
        legacyId: item.legacy_id,
        name: item.name,
        slug: item.slug,
        sku,
        brandId: brand?.id ?? null,
        brandName: brand?.name ?? null,
        categoryIds: item.category_ids,
        tagIds,
        primaryCategoryLabel,
        industryIds: validIndustryIds,
        industryNames,
        images: catalogImages(item),
        descriptionHtml,
        descriptionText,
        characteristics,
        featured: item.featured,
        searchText,
      };
    });

  const countForCategory = (categoryId: number): number => {
    const allowed = descendants.get(categoryId);
    if (!allowed) return 0;
    return products.filter((p) => p.categoryIds.some((id) => allowed.has(id))).length;
  };

  function branch(parentId: number): CatalogCategoryNode[] {
    return (childrenByParent.get(parentId) ?? [])
      .filter(c => !EXCLUDED_CATEGORY_SLUGS.has(c.slug))
      .map(c => ({
        id: c.id, name: c.name, slug: c.slug, parentId: c.parent_id,
        count: countForCategory(c.id), children: branch(c.id),
      }))
      .filter(node => node.count > 0);
  }
  const categoryTree = branch(0);

  const brandsWithProducts = [...rawBrands]
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
    .filter((brand) => products.some((p) => p.brandId === brand.id));

  const industriesWithProducts = visibleIndustries.filter((industry) =>
    products.some((p) => p.industryIds.includes(industry.id)),
  );

  return {
    products,
    categories: rawCategories,
    tags: tags.sort((a, b) => a.name.localeCompare(b.name, 'es')),
    categoryTree,
    categoryDescendants: descendants,
    brands: brandsWithProducts,
    industries: industriesWithProducts,
  };
}
