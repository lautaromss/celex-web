import { imageUrl } from './imageUrl';
import { byPosition, catalogOrder } from '../config/catalogOrder';
import { API_CONFIG, CATALOG_IMAGE_BASE_URL } from '../config/site';
import type {
  ApiBrand,
  ApiCategory,
  ApiIndustry,
  ApiProduct,
  ApiTag,
  CatalogImage,
  LiveCatalogSnapshot,
} from '../types/liveCatalog';
import { extractPlainText, sanitizeProductHtml } from '../utils/sanitize';

export const EXCLUDED_CATEGORY_SLUGS = new Set(['sin-categorizar']);
export const EXCLUDED_INDUSTRY_SLUGS = new Set(['ingresos']);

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

export function catalogImages(product: ApiProduct): CatalogImage[] {
  // Only the public presentation puts the primary first. Keep the saved order intact.
  return [...(product.images ?? [])]
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.sort_position - b.sort_position)
    .flatMap(image => {
      const url = resolveImageUrl(image.url);
      return url ? [{ url, alt: image.alt_text?.trim() || product.name }] : [];
    });
}

export function resolveImageUrl(url: string | undefined) {
  return imageUrl(url, CATALOG_IMAGE_BASE_URL);
}

// One session-local promise per resource also joins overlapping navigations.
// A failed speculative request must never poison a later visit.
export const CACHE_MS = 5 * 60_000;
function resource<T>(load: (first?: Promise<Response>) => Promise<T>) {
  let pending: Promise<T> | undefined;
  let until = 0;
  return (first?: Promise<Response>) => {
    if (!pending || Date.now() >= until) {
      until = Date.now() + CACHE_MS;
      const request = load(first);
      pending = request;
      request.catch(() => { if (pending === request) pending = undefined; });
    }
    return pending;
  };
}

const base = API_CONFIG.baseUrl;
const categoriesResource = resource(first => fetchDictionary<ApiCategory>(base, 'categories', 'categorías',
  first ?? publicFetch(base + '/api/categories?limit=100')));
const industriesResource = resource(first => fetchDictionary<ApiIndustry>(base, 'industries', 'industrias', first));
const brandsResource = resource(first =>
  parseJsonResponse<ApiBrand[]>(first ?? publicFetch(base + '/api/brands'), 'marcas'));
// Featured and related lists already contain the full public product rows.
const productRows = new Map<string, { row: ApiProduct; until: number }>();
function rememberProducts(rows: ApiProduct[]) {
  for (const row of rows) {
    if (row.published) productRows.set(row.slug, { row, until: Date.now() + CACHE_MS });
  }
  return rows;
}

const featuredResource = resource(first =>
  parseJsonResponse<ApiProduct[]>(first ?? publicFetch(base + '/api/products?featured=true'), 'destacados')
    .then(rememberProducts));

let cachedCatalog: LiveCatalogSnapshot | undefined;
let validUntil = 0;
function currentCatalog() {
  return Date.now() < validUntil ? cachedCatalog : undefined;
}

export async function homepageIndustries() {
  return (await industriesResource())
    .filter(i => !EXCLUDED_INDUSTRY_SLUGS.has(i.slug)).sort(byPosition);
}

export function categoryLabel(order: ReturnType<typeof catalogOrder>, ids: number[]) {
  const node = order.ordered[order.primary(ids)];
  return node && !EXCLUDED_CATEGORY_SLUGS.has(node.slug) ? node.name : null;
}

function firstFeatured<T extends { featured: boolean; sort_position: number; id: number }>(products: T[]) {
  // Match the products endpoint even when the cached catalog is grouped by category.
  return products.filter(item => item.featured)
    .sort((a, b) => a.sort_position - b.sort_position || b.id - a.id)
    .slice(0, 8);
}

export async function fetchFeaturedProducts() {
  const catalog = currentCatalog();
  if (catalog) {
    return firstFeatured(catalog.products).map(item => ({
      id: item.id, slug: item.slug, sku: item.sku ?? '', name: item.name,
      category: item.primaryCategoryLabel, imageUrl: item.images[0]?.url ?? null,
      imageAlt: item.images[0]?.alt ?? item.name, description: item.descriptionText,
    }));
  }
  const preload = window.__CELEX_FEATURED__;
  delete window.__CELEX_FEATURED__;
  const [products, categories] = await Promise.all([
    featuredResource(preload), categoriesResource().catch(() => []),
  ]);
  const order = catalogOrder(categories);
  return firstFeatured(products.filter(item => item.published)).map(item => {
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

async function loadRows() {
  const preload = window.__CELEX_CATALOG_PRELOAD__;
  delete window.__CELEX_CATALOG_PRELOAD__;
  const data = document.getElementById('catalogData');
  const embedded: { products: ApiProduct[]; categories: ApiCategory[] } | null =
    JSON.parse(data?.textContent || 'null');
  data?.remove();

  const [rawProducts, rawCategories, rawBrands, rawIndustries, tags] = await Promise.all([
    embedded?.products ?? parseJsonResponse<ApiProduct[]>(preload?.products ?? publicFetch(base + '/api/products'), 'productos'),
    embedded?.categories ?? categoriesResource(preload?.categories),
    brandsResource(preload?.brands),
    industriesResource(preload?.industries),
    fetchDictionary<ApiTag>(base, 'tags', 'etiquetas', preload?.tags),
  ]);

  return { rawProducts, rawCategories, rawBrands, rawIndustries, tags };
}

// Import the catalog indexer in parallel with the data, only on catalog intent.
export const fetchLiveCatalog = resource(async () => {
  const [rows, { buildSnapshot }] = await Promise.all([loadRows(), import('./catalogSnapshot')]);
  const snapshot = buildSnapshot(rows);
  productRows.clear();
  cachedCatalog = snapshot;
  validUntil = Date.now() + CACHE_MS;
  return snapshot;
});

// Prefer the complete catalog when available, including for related items.
export async function fetchProduct(slug: string, embedded: ApiProduct | null) {
  const cached = currentCatalog()?.products.find(product => product.slug === slug);
  if (cached) return cached;
  const saved = productRows.get(slug);
  const known = embedded ?? (saved && saved.until > Date.now() ? saved.row : null);
  const [rows, categories, brands] = await Promise.all([
    known ? [known] : parseJsonResponse<ApiProduct[]>(
      publicFetch(base + '/api/products?slug=' + encodeURIComponent(slug)), 'producto'),
    categoriesResource().catch(() => []),
    brandsResource().catch(() => []),
  ]);
  const item = rows.find(row => row.published && row.slug === slug);
  if (!item) return null;
  if (!known || embedded) rememberProducts([item]);
  const order = catalogOrder(categories);
  return {
    id: item.id, name: item.name, sku: item.sku, slug: item.slug,
    brandName: brands.find(b => b.id === item.brand_id)?.name ?? null,
    categoryId: order.ordered[order.primary(item.category_ids)]?.id,
    primaryCategoryLabel: categoryLabel(order, item.category_ids),
    descriptionHtml: sanitizeProductHtml(item.description),
    characteristics: item.characteristics,
    images: catalogImages(item),
  };
}

export type ProductDetail = NonNullable<Awaited<ReturnType<typeof fetchProduct>>>;

export async function fetchRelated(id: number, categoryId: number) {
  const catalog = currentCatalog();
  if (catalog) {
    return catalog.products.filter(row => row.id !== id && row.categoryIds.includes(categoryId))
      .slice(0, 3).map(row => ({
        id: row.id, slug: row.slug, name: row.name, sku: row.sku, image: row.images[0],
      }));
  }
  const url = API_CONFIG.baseUrl + '/api/products?category_id=' + categoryId + '&limit=4';
  const rows = rememberProducts(await parseJsonResponse<ApiProduct[]>(publicFetch(url), 'productos relacionados'));
  return rows.filter(row => row.published && row.id !== id && row.category_ids.includes(categoryId))
    .slice(0, 3).map(row => ({
      id: row.id, slug: row.slug, name: row.name, sku: row.sku, image: catalogImages(row)[0],
    }));
}
