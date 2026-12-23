import { CATALOG_IMAGE_BASE_URL } from '../config/site';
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

function getApiBase(): string {
  return (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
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

async function fetchTags(base: string, firstPage?: Promise<Response>): Promise<ApiTag[]> {
  const tags: ApiTag[] = [];
  for (;;) {
    const offset = tags.length;
    const page = await parseJsonResponse<ApiTag[]>(
      firstPage ?? publicFetch(`${base}/api/tags?limit=100&offset=${offset}`, {
        headers: { Accept: 'application/json' },
      }),
      'etiquetas',
    );
    firstPage = undefined;
    tags.push(...page);
    if (page.length < 100) return tags;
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

export function resolveImageUrl(url: string | undefined): string | null {
  if (!url?.trim()) return null;
  try {
    const image = new URL(url, CATALOG_IMAGE_BASE_URL);
    return image.protocol === 'https:' || image.protocol === 'http:' ? image.href : null;
  } catch {
    return null;
  }
}

function buildCategoryHelpers(categories: ApiCategory[]): {
  byId: Map<number, ApiCategory>;
  childrenByParent: Map<number, ApiCategory[]>;
  descendants: Map<number, Set<number>>;
  depthById: Map<number, number>;
} {
  const byId = new Map<number, ApiCategory>();
  const childrenByParent = new Map<number, ApiCategory[]>();

  for (const cat of categories) {
    byId.set(cat.id, cat);
    const parentKey = cat.parent_id ?? 0;
    const siblings = childrenByParent.get(parentKey);
    if (siblings) siblings.push(cat);
    else childrenByParent.set(parentKey, [cat]);
  }

  for (const siblings of childrenByParent.values()) {
    siblings.sort(
      (a, b) => a.sort_position - b.sort_position || a.name.localeCompare(b.name, 'es'),
    );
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

  const depthById = new Map<number, number>();
  const getDepth = (id: number, guard = 0): number => {
    if (guard > 16) return guard;
    const cached = depthById.get(id);
    if (cached !== undefined) return cached;
    const cat = byId.get(id);
    if (!cat || cat.parent_id === null) {
      depthById.set(id, 0);
      return 0;
    }
    const depth = getDepth(cat.parent_id, guard + 1) + 1;
    depthById.set(id, depth);
    return depth;
  };

  for (const cat of categories) {
    getDepth(cat.id);
  }

  return { byId, childrenByParent, descendants, depthById };
}

function pickPrimaryCategoryLabel(
  categoryIds: number[],
  byId: Map<number, ApiCategory>,
  depthById: Map<number, number>,
): string | null {
  let best: ApiCategory | null = null;
  let bestDepth = -1;

  for (const id of categoryIds) {
    const cat = byId.get(id);
    if (!cat || EXCLUDED_CATEGORY_SLUGS.has(cat.slug)) continue;
    const depth = depthById.get(id) ?? 0;
    if (depth >= bestDepth) {
      best = cat;
      bestDepth = depth;
    }
  }

  return best?.name ?? null;
}

export async function fetchFeaturedProducts() {
  const base = getApiBase();
  const [products, categories] = await Promise.all([
    parseJsonResponse<ApiProduct[]>(publicFetch(`${base}/api/products?featured=true`), 'destacados'),
    parseJsonResponse<ApiCategory[]>(publicFetch(`${base}/api/categories?limit=100`), 'categorías')
      .catch(() => []), // Category labels are optional on the homepage.
  ]);
  const { byId, depthById } = buildCategoryHelpers(categories);
  return products.filter(item => item.featured && item.published).map(item => {
    const image = catalogImages(item)[0];
    return {
      id: item.id,
      slug: item.slug?.trim() || '',
      sku: item.sku?.trim() || '',
      name: item.name,
      category: pickPrimaryCategoryLabel(item.category_ids, byId, depthById),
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

  const base = getApiBase();
  const headers = { Accept: 'application/json' };

  const productsPromise =
    preload?.products ?? publicFetch(`${base}/api/products`, { headers });
  const categoriesPromise =
    preload?.categories ?? publicFetch(`${base}/api/categories?limit=100`, { headers });
  const brandsPromise = preload?.brands ?? publicFetch(`${base}/api/brands`, { headers });
  const industriesPromise =
    preload?.industries ?? publicFetch(`${base}/api/industries`, { headers });

  const [rawProducts, rawCategories, rawBrands, rawIndustries, tags] = await Promise.all([
    parseJsonResponse<ApiProduct[]>(productsPromise, 'productos'),
    parseJsonResponse<ApiCategory[]>(categoriesPromise, 'categorías'),
    parseJsonResponse<ApiBrand[]>(brandsPromise, 'marcas'),
    parseJsonResponse<ApiIndustry[]>(industriesPromise, 'industrias'),
    fetchTags(base, preload?.tags),
  ]);

  const tagById = new Map(tags.map((tag) => [tag.id, tag]));
  const brandById = new Map<number, ApiBrand>(rawBrands.map((b) => [b.id, b]));
  const visibleIndustries = rawIndustries
    .filter((ind) => !EXCLUDED_INDUSTRY_SLUGS.has(ind.slug.toLowerCase()))
    .sort((a, b) => a.sort_position - b.sort_position || a.name.localeCompare(b.name, 'es'));
  const industryById = new Map<number, ApiIndustry>(visibleIndustries.map((i) => [i.id, i]));

  const { byId: categoryById, childrenByParent, descendants, depthById } =
    buildCategoryHelpers(rawCategories);

  const products: CatalogProduct[] = rawProducts
    .filter((item) => item.published !== false)
    // Keep the default catalogue order across filters and pages. Match the API's tie-break.
    .sort((a, b) => a.sort_position - b.sort_position || b.id - a.id)
    .map((item) => {
      const brand = item.brand_id !== null ? (brandById.get(item.brand_id) ?? null) : null;
      const validIndustryIds = item.industry_ids.filter((id) => industryById.has(id));
      const industryNames = validIndustryIds
        .map((id) => industryById.get(id)?.name ?? '')
        .filter((name) => name.length > 0);

      const descriptionHtml = sanitizeProductHtml(item.description);
      const descriptionText = extractPlainText(item.description);
      const sku = item.sku?.trim() || null;
      const tagIds = (item.tag_ids ?? []).filter((id) => tagById.has(id));
      const characteristics = item.characteristics?.trim() || null;
      const primaryCategoryLabel = pickPrimaryCategoryLabel(
        item.category_ids,
        categoryById,
        depthById,
      );

      const categoryNamesText = item.category_ids
        .map((id) => categoryById.get(id)?.name ?? '')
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

  // Build strictly 2-level category tree (roots + direct children), hiding 0-count nodes.
  const rootCategories = (childrenByParent.get(0) ?? []).filter(
    (cat) => !EXCLUDED_CATEGORY_SLUGS.has(cat.slug),
  );

  const categoryTree: CatalogCategoryNode[] = rootCategories
    .map((root): CatalogCategoryNode => {
      const children: CatalogCategoryNode[] = (childrenByParent.get(root.id) ?? [])
        .filter((child) => !EXCLUDED_CATEGORY_SLUGS.has(child.slug))
        .map((child) => ({
          id: child.id,
          name: child.name,
          slug: child.slug,
          parentId: child.parent_id,
          count: countForCategory(child.id),
          children: [],
        }))
        .filter((child) => child.count > 0);

      return {
        id: root.id,
        name: root.name,
        slug: root.slug,
        parentId: null,
        count: countForCategory(root.id),
        children,
      };
    })
    .filter((root) => root.count > 0);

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
