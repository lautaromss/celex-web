import redirects from './legacyRedirects.json' with { type: 'json' };
import { catalogOrder } from './config/catalogOrder';
import { categoryPath } from './config/catalogFilters';
import { catalogPath, catalogPresentation, isFiltered, pageLinks, PRODUCTS_PER_PAGE, replacedCategories, resultsCount } from './pages/catalog/catalogSeo';
import { productPath } from './pages/catalog/productPath';
import { catalogCardUrl, imageUrl } from './api/imageUrl';
import { productSeo } from './pages/catalog/productSeo';
import type { ApiCategory, ApiProduct } from './types/liveCatalog';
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

async function catalogResponse(url: URL, env: Env) {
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
  const sitemap = url.pathname === '/sitemap.xml';
  const [raw, categories, template] = await Promise.all([
    list<ApiProduct>('products'), categoriesList(),
    sitemap ? null : env.ASSETS.fetch(new Request(new URL('/catalogo', url))),
  ]);
  const products = raw.filter(p => p.published);
  const order = catalogOrder(categories);
  const groups = new Map<number, ApiProduct[]>();
  const paths = new Map(categories.map(c => [c.id, categoryPath(categories, c.id)]));
  for (const product of products.sort(order.compare)) {
    const ancestors = new Set(product.category_ids.flatMap(id => paths.get(id) ?? []));
    for (const c of ancestors) {
      const group = groups.get(c.id) ?? [];
      group.push(product);
      groups.set(c.id, group);
    }
  }
  const visible = order.ordered.filter(c => c.slug !== 'sin-categorizar' && groups.has(c.id));
  if (!template) {
    const entry = (path: string, date?: string) => '<url><loc>' + escapeHtml(origin + path) + '</loc>' +
      (date && Number.isFinite(Date.parse(date)) ? '<lastmod>' + new Date(date).toISOString() + '</lastmod>' : '') + '</url>';
    const entries = [entry('/'), entry('/catalogo'), ...visible.map(c => entry(catalogPath(c))),
      ...products.map(p => entry(productPath(p), p.updated_at))];
    return xml('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      entries.join('') + '</urlset>');
  }
  if (!template.ok) return template;
  const category = visible.find(c => catalogPath(c) === url.pathname);
  const rows = category ? groups.get(category.id)! : products;
  const pages = Math.ceil(rows.length / PRODUCTS_PER_PAGE);
  const number = url.searchParams.get('page') ?? '1';
  const page = Number(number);
  const filtered = isFiltered(url.searchParams);
  if ((!category && url.pathname !== '/catalogo') ||
      (!filtered && (!/^[1-9]\d*$/.test(number) || page > Math.max(1, pages)))) {
    return new Response('Página no encontrada.', { status: 404 });
  }
  const { head, heading, description, breadcrumb } = catalogPresentation(visible, category, filtered ? 1 : page, filtered);
  // Reuse the rows for hydration without another full catalog request.
  const data = JSON.stringify({ products, categories }).replaceAll('<', '\\u003c');
  let html = (await template.text())
    .replace(/<title>[^<]*<\/title>|<link rel="canonical"[^>]*>|<meta (?:name="description"|property="og:(?:title|description|url)")[^>]*>/g, '')
    .replace('</head>', () => head + '</head>')
    .replace('var embedded = false;', 'var embedded = true;')
    .replace('id="catalogData" type="application/json">null', () => 'id="catalogData" type="application/json">' + data)
    .replace(/<div class="breadcrumb">[\s\S]*?<\/div>/, () => '<div class="breadcrumb">' + breadcrumb + '</div>')
    .replace(/<h1>.*?<\/h1>/, () => '<h1>' + heading + '</h1>')
    .replace(/<p class="catalog-hero-lead">[\s\S]*?<\/p>/, () => '<p class="catalog-hero-lead">' + description + '</p>');
  if (!filtered) {
    const links = visible.filter(c => c.parent_id === (category?.id ?? null))
      .map(c => '<a class="cat-radio" href="' + catalogPath(c) + '">' + escapeHtml(c.name) + '</a>').join('');
    const start = (page - 1) * PRODUCTS_PER_PAGE;
    const cards = rows.slice(start, start + PRODUCTS_PER_PAGE).map(p => {
      const cover = [...p.images].sort((a, b) =>
        Number(b.is_primary) - Number(a.is_primary) || a.sort_position - b.sort_position)[0];
      const src = imageUrl(cover?.url, env.IMAGE_BASE_URL);
      const image = src ? '<img loading="lazy" src="' + escapeHtml(catalogCardUrl(src, env.IMAGE_BASE_URL)) + '" alt="">' : '';
      return '<article class="product-card"><a href="' + productPath(p) + '"><div class="product-stage">' +
        image + '</div><h3 class="product-info product-name">' + escapeHtml(p.name) + '</h3></a></article>';
    }).join('');
    html = html.replace('Cargando catálogo…', resultsCount(rows.length, start))
      .replace(/(<div [^>]*id="productsGrid"[^>]*>)/, (_, open) => open.replace('aria-busy="true"', 'aria-busy="false"') + cards)
      .replace(/(<div [^>]*id="catTree"[^>]*>)[\s\S]*?<\/div>\s*<\/div>/, (_, open) => open + links + '</div>');
    if (pages > 1) {
      html = html.replace(/(<nav [^>]*id="pagination"[^>]*) hidden>/,
        (_, open) => open + '>' + pageLinks(page, pages, n => catalogPath(category, n)));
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
      return await catalogResponse(url, env);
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
