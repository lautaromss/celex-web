import redirects from './legacyRedirects.json' with { type: 'json' };
import { catalogOrder } from './config/catalogOrder';
import { categoryPath } from './config/catalogFilters';
import { catalogPath, catalogPresentation, isFiltered, PRODUCTS_PER_PAGE, replacedCategories, resultsCount } from './pages/catalog/catalogSeo';
import { productPath } from './pages/catalog/productPath';
import { workerDescription } from './utils/workerDescription';
import { categoryLinks, heroLinks, paginationLinks, renderProductCard } from './pages/catalog/catalogMarkup';
import { imageUrl } from './api/imageUrl';
import { productSeo } from './pages/catalog/productSeo';
import type { ApiCategory, ApiProduct, CatalogCategoryNode } from './types/liveCatalog';
import { escapeHtml } from './utils/dom';

interface Binding { fetch(request: Request): Promise<Response> }
interface Env { ASSETS: Binding; API: Binding; IMAGE_BASE_URL: string }

function plainText(raw: string) {
  return raw.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]+>/g, ' ').replaceAll('&nbsp;', ' ').replaceAll('&amp;', '&')
    .replaceAll('&quot;', '"').replaceAll('&#39;', "'").replace(/\s+/g, ' ').trim();
}

async function productResponse(request: Request, env: Env, url: URL) {
  const slug = url.pathname.split('/')[2] ?? '';
  const template = await env.ASSETS.fetch(new Request(new URL('/ficha', url)));
  if (!template.ok) return template;
  let html = await template.text();
  let status = 404;
  let content = 'Producto no encontrado.';
  if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) && slug.length <= 200 && url.pathname === '/producto/' + slug) {
    try {
      // Never forward session cookies. Only public products may be indexed.
      const response = await env.API.fetch(new Request(new URL('/api/products?slug=' + slug, url)));
      if (!response.ok) throw new Error('Product API returned ' + response.status);
      const rows: ApiProduct[] = await response.json();
      const product = rows.find(row => row.published && row.slug === slug);
      if (product) {
        const text = plainText(product.description ?? '');
        const images = product.images.sort((a, b) =>
          Number(b.is_primary) - Number(a.is_primary) || a.sort_position - b.sort_position)
          .map(i => imageUrl(i.url, env.IMAGE_BASE_URL)).filter((src): src is string => !!src);
        const seo = productSeo(product, text, images);
        html = html.replace(/<title>[^<]*<\/title>\s*<meta name="robots" content="noindex" \/>/, () => seo);
        const data = JSON.stringify(product).replaceAll('<', '\\u003c');
        html = html.replace('type="application/json">null', () => 'type="application/json">' + data);
        const cover = images[0] ? '<img src="' + escapeHtml(images[0]) + '" alt="">' : '';
        content = '<div class="sheet-top"><div class="sheet-img-box">' + cover +
          '</div><div><h1>' + escapeHtml(product.name) + '</h1></div></div><p>' + escapeHtml(text) + '</p>';
        status = 200;
      }
    } catch (error) {
      console.error(error);
      status = 503;
      content = 'No se pudo cargar el producto.';
    }
  }
  html = html.replace(/<div id="sheetStatus"[\s\S]*?(?=<article id="sheetProduct")/,
    () => '<div id="sheetStatus" role="status">' + content + '</div>');
  return new Response(request.method === 'HEAD' ? null : html, {
    status, headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

const origin = 'https://www.celex.com.ar';
const legacy = new Map<string, string>(Object.entries(redirects));
for (const [previous, current] of replacedCategories) {
  const from = catalogPath({ slug: previous });
  const to = catalogPath({ slug: current });
  if (from !== to) legacy.set(from, to);
}

function redirect(url: URL) {
  const target = new URL(url);
  if (['celex.com.ar', 'www.celex.com.ar'].includes(url.hostname)) {
    target.protocol = 'https:';
    target.host = 'www.celex.com.ar';
  }
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const mapped = legacy.get(path);
  if (mapped) {
    const destination = new URL(mapped, origin);
    if (path.startsWith('/catalogo/')) target.searchParams.delete('page');
    target.pathname = destination.pathname;
    target.hash = destination.hash;
    destination.searchParams.forEach((v, k) => target.searchParams.set(k, v));
  } else if (path === '/index.html' || path === '/index') {
    target.pathname = '/';
  } else if (path === '/catalogo.html' || path === '/catalogo' || path.startsWith('/catalogo/')) {
    target.pathname = path === '/catalogo.html' ? '/catalogo' : path;
    if (target.searchParams.get('page') === '1') target.searchParams.delete('page');
  } else if (path.startsWith('/producto/') || path === '/admin') {
    target.pathname = path;
  }
  if (target.href !== url.href) return Response.redirect(target.href, 301);
}

function xml(body: string) {
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}

async function sitemapResponse(url: URL, env: Env) {
  // Always use anonymous requests, even when an administrator visits the catalog.
  async function list<T>(path: string): Promise<T[]> {
    const response = await env.API.fetch(new Request(new URL('/api/' + path, url)));
    if (!response.ok) throw new Error(path + ' returned ' + response.status);
    return response.json();
  }
  async function categoriesList() {
    const rows: ApiCategory[] = [];
    for (;;) {
      const batch = await list<ApiCategory>('categories?limit=100&offset=' + rows.length);
      rows.push(...batch);
      if (batch.length < 100) return rows;
    }
  }
  const [raw, categories] = await Promise.all([list<ApiProduct>('products'), categoriesList()]);
  const products = raw.filter(p => p.published);
  const order = catalogOrder(categories);
  const active = new Set(products.flatMap(p => p.category_ids)
    .flatMap(id => categoryPath(categories, id).map(c => c.id)));
  const visible = order.ordered.filter(c => c.slug !== 'sin-categorizar' && active.has(c.id));
  products.sort(order.compare);
  const entry = (path: string, date?: string) => '<url><loc>' + escapeHtml(origin + path) + '</loc>' +
    (date && Number.isFinite(Date.parse(date)) ? '<lastmod>' + new Date(date).toISOString() + '</lastmod>' : '') + '</url>';
  const entries = [entry('/'), entry('/catalogo'), ...visible.map(c => entry(catalogPath(c))),
    ...products.map(p => entry(productPath(p), p.updated_at))];
  return xml('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    entries.join('') + '</urlset>');
}

interface CatalogPage {
  total: number;
  totalPages: number;
  products: (Pick<ApiProduct, 'id' | 'name' | 'slug' | 'sku' | 'description'> & {
    image: string | null;
    imageAlt: string | null;
    category: string | null;
    brand: string | null;
    industries: { id: number; name: string }[];
  })[];
  categories: (Omit<ApiCategory, 'image_url'> & { count: number })[];
}

function menuTree(categories: CatalogPage['categories'], parent: number | null = null): CatalogCategoryNode[] {
  // The endpoint already orders siblings and counts distinct products in each subtree.
  return categories.filter(c => c.parent_id === parent).map(c => ({
    id: c.id, parentId: parent, name: c.name, slug: c.slug, count: c.count,
    children: menuTree(categories, c.id),
  }));
}

async function catalogPage(url: URL, env: Env, page: number, limit: number, category?: string) {
  const api = new URL('/api/catalog', url);
  api.searchParams.set('page', String(page));
  api.searchParams.set('limit', String(limit));
  if (category) api.searchParams.set('category', category);
  const response = await env.API.fetch(new Request(api));
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Catalog API returned ' + response.status);
  return await response.json() as CatalogPage;
}

async function catalogResponse(url: URL, env: Env) {
  const missing = () => new Response('Página no encontrada.', { status: 404 });
  const filtered = isFiltered(url.searchParams);
  const number = filtered ? '1' : url.searchParams.get('page') ?? '1';
  const page = Number(number);
  if (!/^[1-9]\d*$/.test(number) || !Number.isSafeInteger((page - 1) * PRODUCTS_PER_PAGE)) return missing();

  // Public paths strip taxonomy prefixes. Resolve them from the active menu before
  // requesting a category page. Search and filter URLs only need the menu for metadata.
  const scoped = url.pathname !== '/catalogo';
  const [initial, template] = await Promise.all([
    scoped || filtered ? catalogPage(url, env, 1, 1) : catalogPage(url, env, page, PRODUCTS_PER_PAGE),
    env.ASSETS.fetch(new Request(new URL('/catalogo', url))),
  ]);
  if (!initial) return missing();
  if (!template.ok) return template;
  const visible = catalogOrder(initial.categories.map(c => ({ ...c, image_url: null }))).ordered;
  const category = visible.find(c => catalogPath(c) === url.pathname);
  if (scoped && !category) return missing();
  const { head, heading, description, breadcrumb } = catalogPresentation(visible, category, page, filtered);
  let html = (await template.text())
    .replace(/<title>[^<]*<\/title>|<link rel="canonical"[^>]*>|<meta (?:name="description"|property="og:(?:title|description|url)")[^>]*>/g, '')
    .replace('</head>', () => head + '</head>')
    .replace(/<div class="breadcrumb">[\s\S]*?<\/div>/, () => '<div class="breadcrumb">' + breadcrumb + '</div>')
    .replace(/<h1>.*?<\/h1>/, () => '<h1>' + heading + '</h1>')
    .replace(/<p class="catalog-hero-lead">[\s\S]*?<\/p>/, () => '<p class="catalog-hero-lead">' + description + '</p>');
  const roots = menuTree(initial.categories);
  const selected = category?.id ?? null;
  const activePath = new Set(categoryPath(visible, selected ?? -1).map(c => c.id));
  html = html
    .replace(/(<div [^>]*id="heroQuickCats"[^>]*>)[\s\S]*?<\/div>/,
      (_, open) => open + heroLinks(roots, initial.total, selected) + '</div>')
    .replace(/(<div [^>]*id="catTree"[^>]*>)[\s\S]*?<\/div>\s*<\/div>/,
      (_, open) => open + categoryLinks(roots, initial.total, selected, activePath) + '</div>');

  if (!filtered) {
    const data = category ? await catalogPage(url, env, page, PRODUCTS_PER_PAGE, category.slug) : initial;
    if (!data) return missing();
    const start = (page - 1) * PRODUCTS_PER_PAGE;
    const cards = data.products.map(p => {
      const src = imageUrl(p.image ?? undefined, env.IMAGE_BASE_URL);
      return renderProductCard({
        id: p.id, name: p.name, slug: p.slug, sku: p.sku?.trim() || null,
        primaryCategoryLabel: p.category, brandName: p.brand,
        descriptionHtml: workerDescription(p.description),
        images: src ? [{ url: src, alt: p.imageAlt?.trim() || p.name }] : [],
        industryIds: p.industries.map(i => i.id),
        industryNames: p.industries.map(i => i.name),
      }, env.IMAGE_BASE_URL);
    }).join('');
    html = html.replace('Cargando catálogo…', resultsCount(data.total, start))
      .replace(/(<div [^>]*id="productsGrid"[^>]*>)/, (_, open) => open.replace('aria-busy="true"', 'aria-busy="false" data-server-cards') + cards);
    if (data.totalPages > 1) {
      const links = paginationLinks(page, data.totalPages, n => catalogPath(category, n));
      html = html
        .replace(/(<div [^>]*id="pageShortcuts") hidden>[\s\S]*?<\/div>/,
          (_, open) => open + '>' + links.shortcuts + '</div>')
        .replace(/(<nav [^>]*id="pagination"[^>]*) hidden>/, (_, open) => open + '>' + links.navigation);
    }
  }
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

async function serve(request: Request, env: Env, url: URL) {
  const moved = redirect(url);
  if (moved) return moved;
  const path = url.pathname;
  if (path === '/robots.txt') {
    return new Response('User-agent: *\nAllow: /\n\nSitemap: ' + origin + '/sitemap.xml\n');
  }
  if (path === '/sitemap.xml' || path === '/catalogo' || path.startsWith('/catalogo/')) {
    try {
      return path === '/sitemap.xml' ? await sitemapResponse(url, env) : await catalogResponse(url, env);
    } catch (error) {
      console.error(error);
      return new Response('Catálogo temporalmente no disponible.', { status: 503 });
    }
  }
  if (path.startsWith('/producto/')) return productResponse(request, env, url);
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    const response = await serve(request, env, url);
    const exclude = url.origin !== origin || /^\/admin(?:\.html|\/|$)/.test(url.pathname) || response.status >= 400;
    if (!exclude && request.method !== 'HEAD') return response;
    const result = new Response(request.method === 'HEAD' ? null : response.body, response);
    if (exclude) result.headers.set('X-Robots-Tag', 'noindex');
    return result;
  },
};
