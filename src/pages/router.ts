import '../styles/public.css';
import { pushEntry, restorePosition, savePosition, selectEntry } from './history';
import { initHeader } from '../components/header';
import { fetchLiveCatalog } from '../api/liveCatalogApi';
import { API_CONFIG } from '../config/site';
import { buildMailtoUrl, buildWhatsAppUrl } from '../utils/contact';
import { getById } from '../utils/dom';

type Page = 'home' | 'catalog' | 'product';
type Show = () => void | Promise<void>;
const seo = 'title, meta[name="description"], meta[name="robots"], meta[property^="og:"], meta[name^="twitter:"], link[rel="canonical"], script[type="application/ld+json"]';
const heads = new Map<Page, Element[]>();
const views = new Map<Page, Promise<Show>>();

function route(path: string): Page | undefined {
  if (/^\/(?:index(?:\.html)?)?$/.test(path)) return 'home';
  if (/^\/catalogo(?:\.html|\/[a-z0-9-]+)?\/?$/.test(path)) return 'catalog';
  if (/^\/producto\/[^/]+\/?$/.test(path)) return 'product';
}

// Use the same source markup as the direct HTML entries. Only the selected
// view and metadata are imported, never another page's scripts or shell.
async function loadView(page: Page): Promise<Show> {
  if (page === 'product') {
    if (!document.getElementById('productView')) {
      const view = document.createElement('div');
      view.id = 'productView';
      view.hidden = true;
      view.innerHTML = (await import('../components/product.html?raw')).default;
      getById('contacto').before(view);
    }
    return (await import('./catalog/product')).showProduct;
  }
  const [source, show] = page === 'home'
    ? await Promise.all([import('../../index.html?raw'), import('./home/main').then(m => m.showHome)])
    : await Promise.all([import('../../catalogo.html?raw'), import('./catalog/main').then(m => m.showCatalog)]);
  const template = document.createElement('template');
  // When entering from /producto/:slug, relative images would resolve under /producto/.
  template.innerHTML = source.default
    .replaceAll('./assets/', '/assets/')
    .replaceAll('{{cataloguePdf}}', API_CONFIG.baseUrl + '/api/catalogue/download');
  const view = template.content.querySelector<HTMLElement>('#' + page + 'View')!;
  view.hidden = true;
  heads.set(page, [...template.content.querySelectorAll(seo)]);
  getById('contacto').before(view);
  return show;
}

function prepare(page: Page) {
  let view = views.get(page);
  if (!view) {
    view = loadView(page);
    views.set(page, view);
    view.catch(() => views.delete(page));
  }
  return view;
}

function updateShell(page: Page) {
  const home = page === 'home';
  const catalog = page === 'catalog';
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[data-home]')) {
    link.href = home ? '#top' : '/';
    if (home && link.closest('nav')) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[data-section]')) {
    link.href = (home ? '' : '/') + link.hash;
  }
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[data-catalog]')) {
    link.href = catalog ? '#top' : history.state?.catalogUrl ?? '/catalogo';
    if (catalog) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  getById('inquiryContext').classList.remove('show');
  getById<HTMLAnchorElement>('waCard').href = buildWhatsAppUrl(catalog
    ? 'Hola Celex, quisiera solicitar una cotización mayorista desde el catálogo web.' : undefined);
  getById<HTMLAnchorElement>('mailCard').href = buildMailtoUrl(catalog
    ? 'Solicitud de cotización - Catálogo Celex' : 'Consulta comercial - Celex Group');
}

export function startRouter(initial: Page, show: Show, product?: Show) {
  initHeader(url => void navigate(url, true));
  let current = initial;
  let version = 0;
  selectEntry();
  views.set(initial, Promise.resolve(show));
  if (product) views.set('product', Promise.resolve(product));
  if (initial !== 'product') heads.set(initial, [...document.head.querySelectorAll(seo)]);
  history.scrollRestoration = 'manual';
  if (initial === 'product') updateShell(initial);
  void Promise.resolve(show()).then(() => {
    if (!version && (history.state?.position || location.hash)) restorePosition();
  });

  async function navigate(url: URL, push: boolean) {
    const page = route(url.pathname);
    if (!page) return;
    const ticket = ++version;
    if (page === 'catalog' && current !== 'catalog') void fetchLiveCatalog().catch(() => {});
    const previous = location.href;
    const depth = history.state?.productDepth ?? 0;
    const catalogUrl = current === 'catalog' ? previous : history.state?.catalogUrl;
    try {
      const render = await prepare(page);
      if (ticket !== version) return;
      if (push) {
        const state = page === 'product' && catalogUrl ? { catalogUrl, productDepth: depth + 1 } : {};
        pushEntry(url, state);
      }
      document.querySelector<HTMLDialogElement>('#imageViewer[open]')?.close();
      getById(current + 'View').hidden = true;
      getById(page + 'View').hidden = false;
      document.body.dataset.page = page;
      current = page;
      document.head.querySelectorAll(seo).forEach(node => node.remove());
      document.head.append(...(heads.get(page) ?? []));
      updateShell(page);
      if (push) window.scrollTo({ top: 0, behavior: 'instant' });
      await render();
      if (ticket !== version) return;
      if (push && page === 'catalog' && url.searchParams.has('q') && !url.hash) {
        const results = getById('resultsCount');
        results.focus({ preventScroll: true });
        results.scrollIntoView({ behavior: 'instant' });
      } else {
        restorePosition();
      }
    } catch (error) {
      console.error('Could not load page', error);
      if (ticket !== version) return;
      if (push && location.href === previous) location.assign(url.href);
      else location.replace(url.href);
    }
  }

  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>('a[href]');
    if (!link || link.target || link.hasAttribute('download') || link.origin !== location.origin) return;
    const url = new URL(link.href);
    if (!route(url.pathname) || !link.getAttribute('href')) return;
    event.preventDefault();
    savePosition(link);
    const depth = history.state?.productDepth;
    if (depth && (link.id === 'backCatalog' || link.hasAttribute('data-catalog'))) {
      history.go(-depth);
    } else if (url.hash && url.pathname === location.pathname && url.search === location.search) {
      if (url.href !== location.href) {
        const state = depth ? { productDepth: depth + 1, catalogUrl: history.state.catalogUrl } : {};
        pushEntry(url, state);
      }
      restorePosition(true);
    } else {
      void navigate(url, true);
    }
  });
  window.addEventListener('popstate', () => {
    selectEntry();
    void navigate(new URL(location.href), false);
  });

  // Warm the catalog on intent only, never during the initial home render.
  const warm = (event: Event) => {
    if (current !== 'home' || document.readyState !== 'complete' || !(event.target instanceof Element)) return;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (connection?.saveData) return;
    const link = event.target.closest<HTMLAnchorElement>('a[href]');
    if (!link || link.origin !== location.origin || route(link.pathname) !== 'catalog') return;
    void prepare('catalog').catch(() => {});
    void fetchLiveCatalog().catch(() => {});
  };
  document.addEventListener('pointerover', warm);
  document.addEventListener('focusin', warm);
}
