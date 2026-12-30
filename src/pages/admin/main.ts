import {
  bindOrder,
  createOrderDraftStore,
  focusOrderButton,
  orderMovedBadge,
  orderTools,
  type OrderKind,
  type OrderMoveEvent,
} from './ordering';
import { productTaxonomy } from './productTaxonomy';
import { categoryPath, hasFamilies } from '../../config/catalogFilters';
import { productPath } from '../catalog/productPath';
import '../../styles/admin.css';
import { catalogApi } from '../../api/catalogApi';
import { productGallery } from './productGallery';
import { setupProductRichText } from './richText';
import { setupBrandsModule } from './brands';
import { setupCataloguePdf } from './cataloguePdf';
import { setupPasswordModal } from './passwordModal';
import { startSession } from './session';
import { getErrorMessage } from './errors';
import { extractPlainText } from '../../utils/sanitize';
import {
  isValidSlug,
  SLUG_FORMAT_ERROR,
  slugify,
  subcategorySlugPrefix,
} from '../../utils/slug';
import type { CatalogData, CategoryId, Product, Subcategory } from '../../types/catalog';
import { escapeHtml, getById, queryAll } from '../../utils/dom';

type AdminView = 'products' | 'subcategories' | 'industries' | 'brands' | 'pdf';

interface AdminFilters {
  q: string;
  status: string;
  cat: string;
  brand: string;
  ind: string;
  featured: boolean;
  missingImage: boolean;
}

interface AdminUIState {
  view: AdminView;
  page: number;
  editingProductId: number | null;
  editingSubcatId: string | null;
  editingIndustryId: string | null;
  draftCategory: CategoryId;
  draftSubcats: Set<string>;
  draftIndustries: Set<string>;
  filters: AdminFilters;
}

const PRODUCTS_PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 150;

const VIEW_META: Record<AdminView, { kicker: string; title: string }> = {
  products: { kicker: '01 / Catálogo · Productos', title: 'Gestión de Productos' },
  subcategories: { kicker: '02 / Taxonomía · Subcategorías', title: 'Gestión de Subcategorías' },
  industries: { kicker: '03 / Taxonomía · Industrias', title: 'Gestión de Industrias' },
  brands: { kicker: '04 / Catálogo · Marcas', title: 'Gestión de Marcas' },
  pdf: { kicker: '05 / Catálogo · Publicación', title: 'Catálogo PDF' },
};

interface ProductDraftSnapshot {
  name: string;
  slug: string;
  sku: string;
  brand: string;
  description: string;
  characteristics: string;
  published: boolean;
  featured: boolean;
  category: CategoryId;
  subcategories: string[];
  industries: string[];
}

const UNSAVED_CONFIRM_MESSAGE = 'Tenés cambios sin guardar. ¿Descartarlos y cerrar?';
const ORDER_UNSAVED_CONFIRM_MESSAGE =
  'Tenés cambios de orden sin guardar. ¿Descartarlos y continuar?';
const ORDER_LOCKED_TITLE = 'Guardá o descartá los cambios de orden primero';

const orderDrafts = createOrderDraftStore();

let db: CatalogData;
let taxonomy: ReturnType<typeof productTaxonomy> | undefined;
let productInitialSnapshot: ProductDraftSnapshot | null = null;
let productSlugManual = false;

function activeOrderKindForView(view: AdminView): OrderKind | null {
  if (view === 'products') return 'products';
  if (view === 'subcategories') return 'categories';
  if (view === 'industries') return 'industries';
  return null;
}

function announceOrderMove(name: string, index: number, total: number, dirty: boolean): void {
  const region = document.getElementById('orderLiveRegion');
  if (!region) return;
  region.textContent = `${name ? `${name}: ` : ''}Posición ${index + 1} de ${total}${dirty ? ' (sin guardar)' : ''}.`;
}

function rerenderOrderKind(kind: OrderKind): void {
  if (!db) return;
  if (kind === 'products') renderProducts();
  else if (kind === 'categories') renderSubcategories();
  else renderIndustries();
}

function confirmDiscardOrderChanges(kind?: OrderKind): boolean {
  const hasDirty = kind ? orderDrafts.isDirty(kind) : orderDrafts.hasAnyDirty();
  if (!hasDirty) return true;
  if (orderDrafts.isSaving()) return false;
  if (!window.confirm(ORDER_UNSAVED_CONFIRM_MESSAGE)) return false;
  if (kind) {
    orderDrafts.clear(kind);
    rerenderOrderKind(kind);
  } else {
    const dirtyKinds: OrderKind[] = (['products', 'categories', 'industries'] as const).filter(
      (k) => orderDrafts.isDirty(k),
    );
    orderDrafts.clearAll();
    dirtyKinds.forEach((k) => rerenderOrderKind(k));
  }
  return true;
}

function syncTopbarHeight(): void {
  const topbar = document.querySelector<HTMLElement>('.topbar');
  if (!topbar) return;
  const height = Math.round(topbar.getBoundingClientRect().height);
  if (height > 0) {
    document.documentElement.style.setProperty('--topbar-h', `${height}px`);
  }
}

function categoryName(id: string) {
  return categoryPath(db.categories, Number(id)).slice(1).map(c => c.name).join(' › ');
}

let previews: Map<number, { description: string; specs: string }>;

function label(items: { id: number | string; name: string }[], id: string) {
  return items.find((item) => String(item.id) === id)?.name ?? '';
}

function categoryLabel(product: Product) {
  if (!product.category) return 'Sin categoría';
  return product.category === 'medicion' ? 'Medición' : 'Óptica';
}

const ui: AdminUIState = {
  view: 'products',
  page: 1,
  editingProductId: null,
  editingSubcatId: null,
  editingIndustryId: null,
  draftCategory: 'medicion',
  draftSubcats: new Set<string>(),
  draftIndustries: new Set<string>(),
  filters: { q: '', status: '', cat: '', brand: '', ind: '', featured: false, missingImage: false },
};

let toastTimer: number | undefined;
let searchDebounceTimer: number | undefined;

function cancelSearchDebounce(): void {
  if (searchDebounceTimer !== undefined) {
    window.clearTimeout(searchDebounceTimer);
    searchDebounceTimer = undefined;
  }
}

function formatProductLabel(sku: string | null | undefined, name: string): string {
  const cleanSku = sku?.trim();
  return cleanSku ? `${cleanSku} — ${name}` : name;
}

function showToast(title: string, msg: string): void {
  const toast = getById('toast');
  toast.innerHTML = `<strong>${escapeHtml(title)}</strong>${escapeHtml(msg)}`;
  toast.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('show'), 3200);
}

async function reloadCatalog(): Promise<void> {
  try {
    db = await catalogApi.getCatalog();
  } catch (error) {
    if (db) showToast('No se pudo actualizar la vista', 'Recargá la página para ver los cambios.');
    throw error;
  }
  previews = new Map(
    db.products.map((p) => [
      p.id,
      {
        description: extractPlainText(p.description).slice(0, 180),
        specs: extractPlainText(p.characteristics).slice(0, 120),
      },
    ]),
  );
  renderAll();
}

function syncFilterDropdowns(): void {
  const prevCat = ui.filters.cat;
  const prevBrandFilter = ui.filters.brand;
  const prevIndFilter = ui.filters.ind;

  const category = getById<HTMLSelectElement>('fCategory');
  category.innerHTML = '<option value="">Todas las categorías</option>' +
    db.categories.map(c => {
      const path = categoryPath(db.categories, c.id);
      const label = path.length > 2 ? path.slice(1).map(item => item.name).join(' › ') : c.name;
      return `<option value="${c.id}">${'  '.repeat(path.length - 1)}${escapeHtml(label)}</option>`;
    }).join('') + '<option value="none">Sin categoría</option>';
  category.value = ui.filters.cat;
  if (category.selectedIndex === -1) category.value = '';
  ui.filters.cat = category.value;
  const fBrand = getById<HTMLSelectElement>('fBrand');
  const prevBrand = fBrand.value;
  fBrand.innerHTML =
    `<option value="">Todas las marcas</option>` +
    db.brands
      .map((brand) => `<option value="${brand.id}">${escapeHtml(brand.name)}</option>`)
      .join('');
  fBrand.value = db.brands.some((brand) => String(brand.id) === prevBrand) ? prevBrand : '';
  ui.filters.brand = fBrand.value;

  const fInd = getById<HTMLSelectElement>('fIndustry');
  const prevInd = fInd.value;
  fInd.innerHTML =
    `<option value="">Todas las industrias</option>` +
    db.industries
      .map((ind) => `<option value="${escapeHtml(ind.id)}">${escapeHtml(ind.name)}</option>`)
      .join('');
  fInd.value = db.industries.some((ind) => ind.id === prevInd) ? prevInd : '';
  ui.filters.ind = fInd.value;

  if (
    ui.filters.cat !== prevCat ||
    ui.filters.brand !== prevBrandFilter ||
    ui.filters.ind !== prevIndFilter
  ) {
    ui.page = 1;
  }

  getById<HTMLSelectElement>('pBrand').innerHTML =
    '<option value="">Sin marca</option>' +
    db.brands
      .map((brand) => `<option value="${brand.id}">${escapeHtml(brand.name)}</option>`)
      .join('');

  syncOrderSubcatSelect();
}

function syncOrderSubcatSelect(): void {
  const select = getById<HTMLSelectElement>('orderSubcatSelect');
  const empty = getById('orderPickerEmpty');
  const divisions: Array<{ key: CategoryId; label: string }> = [
    { key: 'medicion', label: 'Instrumentos de Medición' },
    { key: 'optica', label: 'Instrumentos Ópticos' },
  ];

  let totalOptions = 0;
  const groupsHtml = divisions
    .map(({ key, label: divLabel }) => {
      const options = db.subcategories
        .filter((sc) => sc.category === key)
        .map((sc) => {
          const count = db.products.filter((p) =>
            p.source.category_ids.includes(Number(sc.id)),
          ).length;
          return { sc, count };
        })
        .filter(({ count }) => count >= 2)
        .map(({ sc, count }) => {
          totalOptions += 1;
          const display = categoryName(sc.id) || sc.name;
          const selected = ui.filters.cat === sc.id ? ' selected' : '';
          return `<option value="${escapeHtml(sc.id)}"${selected}>${escapeHtml(display)} (${count} productos)</option>`;
        })
        .join('');
      return options ? `<optgroup label="${escapeHtml(divLabel)}">${options}</optgroup>` : '';
    })
    .filter(Boolean)
    .join('');

  select.innerHTML =
    `<option value="">Elegí una subcategoría para ordenar…</option>` + groupsHtml;
  select.hidden = totalOptions === 0;
  empty.hidden = totalOptions > 0;
}

function setOrderPickerOpen(open: boolean): void {
  const bar = getById('orderPickerBar');
  const btn = getById<HTMLButtonElement>('openOrderPickerBtn');
  bar.hidden = !open;
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) {
    syncOrderSubcatSelect();
    const select = getById<HTMLSelectElement>('orderSubcatSelect');
    if (!select.hidden) select.focus();
  }
}

function enterProductReorderMode(subcategoryId: string): void {
  if (!db) return;
  const alreadySameSubcat = ui.view === 'products' && ui.filters.cat === subcategoryId;
  if (!alreadySameSubcat) {
    const currentKind = activeOrderKindForView(ui.view);
    if (currentKind && !confirmDiscardOrderChanges(currentKind)) return;
  }
  if (ui.view !== 'products') {
    switchView('products');
  }
  cancelSearchDebounce();
  ui.page = 1;
  ui.filters = {
    q: '',
    status: '',
    cat: subcategoryId,
    brand: '',
    ind: '',
    featured: false,
    missingImage: false,
  };
  getById<HTMLInputElement>('fSearch').value = '';
  getById<HTMLSelectElement>('fStatus').value = '';
  getById<HTMLSelectElement>('fCategory').value = subcategoryId;
  getById<HTMLSelectElement>('fBrand').value = '';
  getById<HTMLSelectElement>('fIndustry').value = '';
  getById<HTMLInputElement>('fFeatured').checked = false;
  getById<HTMLInputElement>('fMissingImage').checked = false;
  setOrderPickerOpen(false);
  renderProducts();
  const banner = getById('orderBanner');
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  banner.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' });
}

function exitProductReorderMode(): void {
  if (!confirmDiscardOrderChanges('products')) return;
  cancelSearchDebounce();
  ui.page = 1;
  ui.filters.cat = '';
  getById<HTMLSelectElement>('fCategory').value = '';
  setOrderPickerOpen(false);
  renderProducts();
}

function discardProductOrder(): void {
  if (!orderDrafts.isDirty('products') || orderDrafts.isSaving('products')) return;
  orderDrafts.clear('products');
  renderProducts();
  showToast('Cambios descartados', 'Se restauró el orden guardado de los productos.');
}

async function saveProductOrder(subcatName?: string): Promise<void> {
  await orderDrafts.save('products', {
    panel: getById('view-products'),
    reload: reloadCatalog,
    notify: showToast,
    onStateChange: () => renderProducts(),
    successDetail: (movedCount) => {
      const target = subcatName ? ` en ${subcatName}` : '';
      return `Se guardó el nuevo orden${target} (${movedCount} ${movedCount === 1 ? 'producto movido' : 'productos movidos'}).`;
    },
  });
}

function discardSubcatOrder(): void {
  if (!orderDrafts.isDirty('categories') || orderDrafts.isSaving('categories')) return;
  orderDrafts.clear('categories');
  renderSubcategories();
  showToast('Cambios descartados', 'Se restauró el orden guardado de subcategorías.');
}

async function saveSubcatOrder(): Promise<void> {
  await orderDrafts.save('categories', {
    panel: getById('view-subcategories'),
    reload: reloadCatalog,
    notify: showToast,
    onStateChange: () => renderSubcategories(),
    successDetail: (movedCount) =>
      `Se guardó el orden de subcategorías (${movedCount} ${movedCount === 1 ? 'elemento movido' : 'elementos movidos'}).`,
  });
}

function discardIndustryOrder(): void {
  if (!orderDrafts.isDirty('industries') || orderDrafts.isSaving('industries')) return;
  orderDrafts.clear('industries');
  renderIndustries();
  showToast('Cambios descartados', 'Se restauró el orden guardado de industrias.');
}

async function saveIndustryOrder(): Promise<void> {
  await orderDrafts.save('industries', {
    panel: getById('view-industries'),
    reload: reloadCatalog,
    notify: showToast,
    onStateChange: () => renderIndustries(),
    successDetail: (movedCount) =>
      `Se guardó el orden de industrias (${movedCount} ${movedCount === 1 ? 'industria movida' : 'industrias movidas'}).`,
  });
}

function renderSummary(): void {
  const drafts = db.products.filter((p) => !p.published).length;
  const published = db.products.length - drafts;
  const featured = db.products.filter((p) => p.featured).length;
  const medS = db.subcategories.filter((s) => s.category === 'medicion').length;
  const optS = db.subcategories.filter((s) => s.category === 'optica').length;

  getById('navCountProducts').textContent = String(db.products.length);
  getById('navCountSubcats').textContent = String(db.subcategories.length);
  getById('navCountIndustries').textContent = String(db.industries.length);
  getById('navCountBrands').textContent = String(db.brands.length);

  getById('kpiBrands').textContent = String(db.brands.length);
  getById('kpiTotal').textContent = String(db.products.length);
  getById('kpiSplit').textContent =
    `${published} publicados · ${drafts} borradores · ${featured} destacados`;
  getById('kpiSubcats').textContent = String(db.subcategories.length);
  getById('kpiSubSplit').textContent = `${medS} Medición · ${optS} Óptica`;
  getById('kpiIndustries').textContent = String(db.industries.length);
}

function liveProductUrl(product: Product): string | null {
  if (!product.published || !product.source.slug.trim()) return null;
  return productPath({ slug: product.source.slug, id: product.id });
}

function productStatusBadges(product: Product, disabled = false): string {
  const pubClass = product.published ? 'published-label' : 'draft-label';
  const pubText = product.published ? 'Publicado' : 'Borrador';
  const pubAria = product.published
    ? `Publicado — mover ${product.name} a borrador`
    : `Borrador — publicar ${product.name}`;
  const featClass = product.featured ? 'featured-label' : 'featured-off-label';
  const featText = product.featured
    ? '<span class="featured-star" aria-hidden="true">★</span> Destacado'
    : '<span class="featured-star-off" aria-hidden="true">☆</span> Destacar';
  const featAria = product.featured
    ? `Destacado — quitar ${product.name} de destacados`
    : `Destacar ${product.name}`;
  const disabledAttr = disabled ? ' disabled' : '';
  const pubTitle = disabled
    ? ORDER_LOCKED_TITLE
    : product.published
      ? 'Mover a borrador'
      : 'Publicar producto';
  const featTitle = disabled
    ? ORDER_LOCKED_TITLE
    : product.featured
      ? 'Quitar de destacados'
      : 'Marcar como destacado';

  return `<span class="prod-status-badges"><button type="button" class="status-toggle ${pubClass}" aria-pressed="${product.published ? 'true' : 'false'}" aria-label="${escapeHtml(pubAria)}" title="${escapeHtml(pubTitle)}" data-toggle-published="${product.id}"${disabledAttr}>${pubText}</button><button type="button" class="status-toggle ${featClass}" aria-pressed="${product.featured ? 'true' : 'false'}" aria-label="${escapeHtml(featAria)}" title="${escapeHtml(featTitle)}" data-toggle-featured="${product.id}"${disabledAttr}>${featText}</button></span>`;
}

function productLiveLinkHtml(product: Product): string {
  const url = liveProductUrl(product);
  if (!url) return '';
  return `<a href="${escapeHtml(url)}" class="btn btn-outline btn-sm prod-live-link" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(`Ver ${product.name} en el sitio`)}">Ver <span aria-hidden="true">↗</span></a>`;
}

function normalizeProductSearch(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/n\u0303/g, 'ñ') // Keep the Spanish letter ñ distinct from n.
    .replace(/\p{M}/gu, '');
}

function getFilteredProducts(): Product[] {
  const query = normalizeProductSearch(ui.filters.q.trim());
  const branch = new Set(db.categories
    .filter(c => categoryPath(db.categories, c.id).some(a => a.id === Number(ui.filters.cat)))
    .map(c => c.id));
  return db.products.filter((product) => {
    if (ui.filters.status && ui.filters.status !== (product.published ? 'published' : 'draft'))
      return false;
    if (ui.filters.featured && !product.featured) return false;
    if (ui.filters.missingImage && product.image) return false;
    if (ui.filters.cat === 'none' ? product.source.category_ids.length > 0 :
        ui.filters.cat && !product.source.category_ids.some(id => branch.has(id))) return false;
    if (ui.filters.brand && product.brand !== ui.filters.brand) return false;
    if (ui.filters.ind && !product.industries.includes(ui.filters.ind)) return false;
    if (query) {
      const hay = normalizeProductSearch(
        `#${product.id} ${product.id} ${product.sku} ${product.name} ${product.slug} ${product.description} ${product.characteristics} ${label(db.brands, product.brand)} ${product.subcategories.map((id) => categoryName(id)).join(' ')}`,
      );
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

function buildPaginationItems(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 5) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const pages = new Set<number>([1, total, current]);
  if (current > 1) pages.add(current - 1);
  if (current < total) pages.add(current + 1);
  if (current <= 2) pages.add(3);
  if (current >= total - 1) pages.add(total - 2);

  const sorted = Array.from(pages)
    .filter((page) => page >= 1 && page <= total)
    .sort((a, b) => a - b);

  const items: Array<number | 'ellipsis'> = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const page = sorted[i]!;
    const prev = sorted[i - 1];
    if (prev !== undefined) {
      if (page - prev === 2) items.push(prev + 1);
      else if (page - prev > 2) items.push('ellipsis');
    }
    items.push(page);
  }
  return items;
}

function goToProductsPage(page: number, focusHint?: 'prev' | 'next' | 'page'): void {
  ui.page = page;
  renderProducts(focusHint);
  const view = getById('view-products');
  const target = view.querySelector<HTMLElement>('.filter-bar') ?? view;
  if (target.getBoundingClientRect().top < 80) {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }
}

function renderProductsPagination(
  totalItems: number,
  totalPages: number,
  start: number,
  visibleCount: number,
  show: boolean,
  focusHint?: 'prev' | 'next' | 'page',
): void {
  const nav = getById('productsPagination');
  if (!show) {
    nav.hidden = true;
    nav.innerHTML = '';
    return;
  }

  const rangeStart = start + 1;
  const rangeEnd = start + visibleCount;
  const pagesHtml = buildPaginationItems(ui.page, totalPages)
    .map((item) => {
      if (item === 'ellipsis') {
        return '<span class="page-ellipsis" aria-hidden="true">…</span>';
      }
      const isCurrent = item === ui.page;
      return `<button type="button" class="page-btn${isCurrent ? ' active' : ''}" data-page="${item}" aria-label="Página ${item}"${isCurrent ? ' aria-current="page"' : ''}>${item}</button>`;
    })
    .join('');

  nav.hidden = false;
  nav.innerHTML = `
    <span class="admin-pagination-summary">Mostrando ${rangeStart}–${rangeEnd} de ${totalItems} · Página ${ui.page} de ${totalPages}</span>
    <div class="admin-pagination-controls">
      <button type="button" class="page-btn page-nav-btn" data-page-nav="prev" data-page="${ui.page - 1}" ${ui.page <= 1 ? 'disabled' : ''}>← Anterior</button>
      <div class="admin-pagination-pages">${pagesHtml}</div>
      <button type="button" class="page-btn page-nav-btn" data-page-nav="next" data-page="${ui.page + 1}" ${ui.page >= totalPages ? 'disabled' : ''}>Siguiente →</button>
    </div>
  `;

  queryAll<HTMLButtonElement>('[data-page]', nav).forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      const nextPage = Number(btn.dataset.page);
      if (!Number.isFinite(nextPage) || nextPage === ui.page) return;
      const navType = btn.dataset.pageNav as 'prev' | 'next' | undefined;
      goToProductsPage(nextPage, navType ?? 'page');
    });
  });

  if (focusHint) {
    const preferred =
      focusHint === 'prev'
        ? nav.querySelector<HTMLButtonElement>('[data-page-nav="prev"]:not(:disabled)')
        : focusHint === 'next'
          ? nav.querySelector<HTMLButtonElement>('[data-page-nav="next"]:not(:disabled)')
          : null;
    const fallback = nav.querySelector<HTMLButtonElement>('[aria-current="page"]');
    (preferred ?? fallback)?.focus({ preventScroll: true });
  }
}

function renderProducts(focusHint?: 'prev' | 'next' | 'page'): void {
  const list = getFilteredProducts();
  const { cat, q, brand, ind, status, featured, missingImage } = ui.filters;
  const leaf = db.subcategories.find(s => s.id === cat);
  const filtered = Boolean(q.trim() || brand || ind || status || featured || missingImage);
  const complete = Boolean(leaf && !filtered && list.every(p => p.source.category_ids.length === 1));
  const reorderActive = complete && list.length >= 2;
  if (!reorderActive && orderDrafts.isDirty('products')) {
    orderDrafts.clear('products');
  }

  const orderedResult =
    reorderActive && leaf
      ? orderDrafts.applyOrder('products', Number(leaf.id), list, (p) => p.id)
      : { ordered: list, originalIndices: new Map<number, number>() };
  const orderedList = orderedResult.ordered;
  const originalIndices = orderedResult.originalIndices;
  const productsDirty = reorderActive && orderDrafts.isDirty('products');
  const productsSaving = orderDrafts.isSaving('products');
  const rowActionsDisabled = productsDirty || productsSaving;
  const movedCount = productsDirty ? orderDrafts.getMovedCount('products') : 0;

  const heroNewBtn = getById<HTMLButtonElement>('heroNewProductBtn');
  heroNewBtn.disabled = rowActionsDisabled;
  if (rowActionsDisabled) heroNewBtn.title = ORDER_LOCKED_TITLE;
  else heroNewBtn.removeAttribute('title');

  const totalPages = Math.max(1, Math.ceil(orderedList.length / PRODUCTS_PAGE_SIZE));
  ui.page = complete ? 1 : Math.min(Math.max(1, ui.page), totalPages);
  const start = complete ? 0 : (ui.page - 1) * PRODUCTS_PAGE_SIZE;
  const visible = complete ? orderedList : orderedList.slice(start, start + PRODUCTS_PAGE_SIZE);
  const showPagination = !complete && totalPages > 1;

  const tools = (p: Product, i: number) =>
    complete
      ? orderTools(p.sku.trim() || p.name, i, visible.length, {
          disabled: productsSaving,
          showPosition: reorderActive,
        })
      : '';
  const group = db.categories.find(c => c.id === Number(cat));
  const path = group ? categoryPath(db.categories, group.id).map(c => c.name).join(' › ') + ' · ' : '';
  const blockingProducts =
    leaf && !filtered && !complete
      ? list.filter((p) => p.source.category_ids.length !== 1)
      : [];
  const orderBanner = getById('orderBanner');
  const orderBannerActions = getById('orderBannerActions');
  const openOrderBtn = getById<HTMLButtonElement>('openOrderPickerBtn');
  openOrderBtn.classList.toggle('is-active', reorderActive);
  openOrderBtn.innerHTML = reorderActive
    ? '<span aria-hidden="true">⠿</span> Cambiar subcategoría'
    : '<span aria-hidden="true">⠿</span> Ordenar productos';

  const pageNote = showPagination
    ? ` · Página ${ui.page} de ${totalPages}`
    : complete && orderedList.length > PRODUCTS_PAGE_SIZE
      ? ' (vista completa para ordenar)'
      : '';
  if (productsSaving) {
    getById('orderHint').textContent = `Guardando nuevo orden · ${path}${orderedList.length} productos…`;
  } else if (productsDirty) {
    getById('orderHint').textContent =
      `Modo ordenamiento activo · ${path}Cambios sin guardar (${movedCount} ${movedCount === 1 ? 'producto cambió' : 'productos cambiaron'} de posición). Guardá o descartá antes de editar.`;
  } else {
    const hintPrefix = reorderActive ? 'Modo ordenamiento activo · ' : '';
    getById('orderHint').textContent =
      hintPrefix +
      path +
      `${orderedList.length} ${orderedList.length === 1 ? 'producto' : 'productos'}${pageNote} · ` +
      (!leaf
        ? 'Elegí una subcategoría para ordenar sus productos.'
        : filtered
          ? 'Quitá los demás filtros para ordenar la subcategoría completa.'
          : !complete
            ? 'Revisá los productos con más de una categoría antes de ordenar.'
            : orderedList.length < 2
              ? 'Se necesitan dos productos para cambiar el orden.'
              : 'Arrastrá los productos o usá las flechas y guardá cuando termines.');
  }

  orderBanner.dataset.orderDirty = productsDirty ? 'true' : 'false';
  if (reorderActive) {
    orderBanner.dataset.orderState = 'active';
    orderBannerActions.hidden = false;
    if (productsDirty || productsSaving) {
      orderBannerActions.innerHTML =
        `<button type="button" class="btn btn-outline btn-sm" id="discardProductOrderBtn"${productsSaving ? ' disabled' : ''}>Descartar cambios</button>` +
        `<button type="button" class="btn btn-primary btn-sm" id="saveProductOrderBtn"${productsSaving ? ' disabled' : ''}>${productsSaving ? 'Guardando…' : 'Guardar orden'}</button>`;
      getById('discardProductOrderBtn').addEventListener('click', discardProductOrder);
      getById('saveProductOrderBtn').addEventListener('click', () =>
        void saveProductOrder(leaf?.name),
      );
    } else {
      orderBannerActions.innerHTML =
        '<button type="button" class="btn btn-outline btn-sm" id="exitOrderModeBtn">Salir de ordenamiento</button>' +
        '<button type="button" class="btn btn-primary btn-sm" id="saveProductOrderBtn" disabled>Guardar orden</button>';
      getById('exitOrderModeBtn').addEventListener('click', exitProductReorderMode);
    }
  } else if (leaf && filtered) {
    orderBanner.dataset.orderState = 'blocked';
    orderBannerActions.hidden = false;
    orderBannerActions.innerHTML =
      '<button type="button" class="btn btn-primary btn-sm" id="clearFiltersForOrderBtn">Quitar filtros y ordenar</button>';
    getById('clearFiltersForOrderBtn').addEventListener('click', () =>
      enterProductReorderMode(leaf.id),
    );
  } else if (blockingProducts.length > 0) {
    orderBanner.dataset.orderState = 'blocked';
    orderBannerActions.hidden = false;
    orderBannerActions.innerHTML =
      '<span class="order-blocking-label">Con varias categorías:</span>' +
      blockingProducts
        .map(
          (p) =>
            `<button type="button" class="pdf-missing-chip" data-edit-blocking-prod="${p.id}">Editar: ${escapeHtml(formatProductLabel(p.sku, p.name))}</button>`,
        )
        .join('');
    queryAll<HTMLButtonElement>('[data-edit-blocking-prod]', orderBannerActions).forEach((btn) =>
      btn.addEventListener('click', () => openProductDrawer(Number(btn.dataset.editBlockingProd))),
    );
  } else {
    orderBanner.dataset.orderState = 'idle';
    orderBannerActions.hidden = true;
    orderBannerActions.innerHTML = '';
  }
  syncOrderSubcatSelect();
  getById('emptyProducts').hidden = orderedList.length > 0;

  const rowActionDisabledAttr = rowActionsDisabled
    ? ` disabled title="${escapeHtml(ORDER_LOCKED_TITLE)}"`
    : '';

  getById('productsTableBody').innerHTML = visible
    .map(
      (p, i) => {
        const origIdx = originalIndices.get(p.id);
        const movedClass = origIdx !== undefined ? ' class="is-order-moved"' : '';
        const movedBadge = orderMovedBadge(origIdx, i);
        const orderName = p.sku.trim() || p.name;
        return `
      <tr${movedClass} data-order-id="${p.id}" data-order-parent="${leaf?.id ?? ''}" data-order-name="${escapeHtml(orderName)}">
        <td>
          <div class="prod-cell-main">
            ${tools(p, i)}
            <div class="prod-thumb">
              ${p.image ? `<img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" loading="lazy" />` : `<span style="font-size:10px;color:var(--ink-light);">N/A</span>`}
            </div>
            <div style="min-width:0;">
              <div class="prod-sku">${productStatusBadges(p, rowActionsDisabled)}${movedBadge}<span>${escapeHtml(p.sku)}</span><span class="prod-brand-inline">${p.sku.trim() ? ' · ' : ''}${escapeHtml(label(db.brands, p.brand) || 'Sin marca')}</span></div>
              <div class="prod-name">${escapeHtml(p.name)}</div>
              <div class="prod-desc-short">${escapeHtml(previews.get(p.id)?.description)}</div>
              ${p.characteristics ? `<div class="prod-char-short">${escapeHtml(previews.get(p.id)?.specs)}</div>` : ''}
            </div>
          </div>
        </td>
        <td style="font-weight:600;">${escapeHtml(label(db.brands, p.brand) || 'Sin marca')}</td>
        <td>
          <span class="cat-badge ${p.category}">${categoryLabel(p)}</span>
          <div class="tag-list">
            ${p.subcategories.map((s) => `<span class="mini-tag">${escapeHtml(categoryName(s))}</span>`).join('') || '<span class="mini-tag">Sin subcategoría</span>'}
          </div>
        </td>
        <td>
          <div class="tag-list">
            ${p.industries
              .slice(0, 3)
              .map((i) => `<span class="mini-tag">${escapeHtml(label(db.industries, i))}</span>`)
              .join('')}
            ${p.industries.length > 3 ? `<span class="mini-tag">+${p.industries.length - 3}</span>` : ''}
          </div>
        </td>
        <td>
          <div class="row-actions">
            ${productLiveLinkHtml(p)}
            <button type="button" class="btn btn-outline btn-sm" data-edit-prod="${p.id}"${rowActionDisabledAttr}>Editar</button>
            <button type="button" class="btn btn-outline btn-sm" data-dup-prod="${p.id}"${rowActionDisabledAttr}>Duplicar</button>
            <button type="button" class="btn btn-danger-outline btn-sm" data-del-prod="${p.id}"${rowActionDisabledAttr}>Eliminar</button>
          </div>
        </td>
      </tr>
    `;
      },
    )
    .join('');

  const mobileList = getById('mobileProductsList');
  mobileList.classList.toggle('mobile-cards--reordering', reorderActive);
  mobileList.innerHTML = visible.length
    ? visible
        .map(
          (p, i) => {
            const origIdx = originalIndices.get(p.id);
            const movedClass = origIdx !== undefined ? ' is-order-moved' : '';
            const movedBadge = orderMovedBadge(origIdx, i);
            const orderName = p.sku.trim() || p.name;
            return `
        <article class="m-prod-card${movedClass}" data-order-id="${p.id}" data-order-parent="${leaf?.id ?? ''}" data-order-name="${escapeHtml(orderName)}">
          <div class="m-prod-top">
            <div class="prod-thumb">${p.image ? `<img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" loading="lazy" />` : ''}</div>
            <div style="min-width:0;flex:1;">
              <div class="prod-sku">${productStatusBadges(p, rowActionsDisabled)}${movedBadge}<span>${p.sku.trim() ? `${escapeHtml(p.sku.trim())} · ` : ''}${escapeHtml(label(db.brands, p.brand) || 'Sin marca')}</span></div>
              <div class="prod-name">${escapeHtml(p.name)}</div>
              <span class="cat-badge ${p.category}" style="margin-top:4px;">${categoryLabel(p)}</span>
            </div>
          </div>
          <div class="prod-desc-short">${escapeHtml(previews.get(p.id)?.description)}</div>
          <div class="tag-list">${p.subcategories.map((s) => `<span class="mini-tag">${escapeHtml(categoryName(s))}</span>`).join('')}</div>
          <div class="m-prod-actions">
            ${tools(p, i)}
            ${productLiveLinkHtml(p)}
            <button type="button" class="btn btn-outline btn-sm" data-edit-prod="${p.id}"${rowActionDisabledAttr}>Editar</button>
            <button type="button" class="btn btn-outline btn-sm" data-dup-prod="${p.id}"${rowActionDisabledAttr}>Duplicar</button>
            <button type="button" class="btn btn-danger-outline btn-sm" data-del-prod="${p.id}"${rowActionDisabledAttr}>Eliminar</button>
          </div>
        </article>
      `;
          },
        )
        .join('')
    : `<div class="empty-banner" style="background:#fff;border:1px solid var(--rule);"><h3>Sin productos</h3><p>Limpiá los filtros o creá uno nuevo.</p></div>`;

  renderProductsPagination(orderedList.length, totalPages, start, visible.length, showPagination, focusHint);

  if (reorderActive) {
    const onProductMove = (move: OrderMoveEvent): void => {
      const res = orderDrafts.recordMove(
        'products',
        move.parent,
        move.currentIds,
        move.fromIndex,
        move.toIndex,
      );
      if (!res) return;
      renderProducts();
      announceOrderMove(move.name, res.toIndex, res.total, res.dirty);
      if (move.source === 'button') {
        focusOrderButton(move.container, res.id, move.step);
      }
    };
    bindOrder(getById('productsTableBody'), { disabled: productsSaving, onMove: onProductMove });
    bindOrder(getById('mobileProductsList'), { disabled: productsSaving, onMove: onProductMove });
  }
  queryAll<HTMLButtonElement>('[data-toggle-published]').forEach((btn) =>
    btn.addEventListener('click', () => {
      if (rowActionsDisabled) return;
      void toggleProductFlag(Number(btn.dataset.togglePublished), 'published', btn);
    }),
  );
  queryAll<HTMLButtonElement>('[data-toggle-featured]').forEach((btn) =>
    btn.addEventListener('click', () => {
      if (rowActionsDisabled) return;
      void toggleProductFlag(Number(btn.dataset.toggleFeatured), 'featured', btn);
    }),
  );
  queryAll<HTMLButtonElement>('[data-edit-prod]').forEach((btn) =>
    btn.addEventListener('click', () => {
      if (rowActionsDisabled) return;
      openProductDrawer(Number(btn.dataset.editProd));
    }),
  );
  queryAll<HTMLButtonElement>('[data-dup-prod]').forEach((btn) =>
    btn.addEventListener('click', () => {
      if (rowActionsDisabled) return;
      openProductDrawer(null, { duplicateFromId: Number(btn.dataset.dupProd) });
    }),
  );
  queryAll<HTMLButtonElement>('[data-del-prod]').forEach((btn) =>
    btn.addEventListener('click', () => {
      if (rowActionsDisabled) return;
      void deleteProduct(Number(btn.dataset.delProd));
    }),
  );
}

async function toggleProductFlag(
  id: number,
  field: 'published' | 'featured',
  button: HTMLButtonElement,
): Promise<void> {
  const product = db.products.find((item) => item.id === id);
  if (!product || button.disabled) return;
  const nextValue = !product[field];
  button.disabled = true;
  try {
    await catalogApi.patchProduct(id, { [field]: nextValue });
  } catch (error) {
    button.disabled = false;
    showToast(
      'No se pudo actualizar',
      getErrorMessage(error, 'Error al actualizar el estado del producto.'),
    );
    return;
  }

  try {
    await reloadCatalog();
  } catch {
    button.disabled = false;
    return;
  }

  const display = product.sku.trim() || product.name;
  if (field === 'published') {
    showToast(
      nextValue ? 'Producto publicado' : 'Movido a borrador',
      `${display} ${nextValue ? 'ya está visible en el catálogo público.' : 'se ocultó del catálogo público.'}`,
    );
  } else {
    showToast(
      nextValue ? 'Producto destacado' : 'Quitado de destacados',
      `${display} ${nextValue ? 'se marcó como destacado.' : 'ya no figura como destacado.'}`,
    );
  }
}

async function deleteProduct(id: number): Promise<void> {
  const product = db.products.find((item) => item.id === id);
  if (!product) return;
  const display = formatProductLabel(product.sku, product.name);
  if (!window.confirm(`¿Eliminar el producto "${display}" del catálogo?`)) {
    return;
  }

  try {
    await catalogApi.deleteProduct(id);
    await reloadCatalog();
    showToast('Producto eliminado', `${display} fue removido del catálogo.`);
  } catch (error) {
    showToast('Error al eliminar', getErrorMessage(error, 'No se pudo eliminar el producto.'));
  }
}

function parentChoices(selected?: number, family?: boolean) {
  const roots = db.categories.filter(c => Object.values(db.roots).includes(c.id));
  return roots.map(root => {
    const options = [];
    if (family !== false || !hasFamilies(db.categories)) {
      options.push(`<option value="${root.id}" ${selected === root.id ? 'selected' : ''}>${hasFamilies(db.categories) ? '+ Familia en ' : ''}${escapeHtml(root.name)}</option>`);
    }
    if (!family) {
      for (const item of db.families.filter(f => f.parentId === root.id)) {
        options.push(`<option value="${item.id}" ${selected === Number(item.id) ? 'selected' : ''}>${escapeHtml(item.name)}</option>`);
      }
    }
    return `<optgroup label="${escapeHtml(root.name)}">${options.join('')}</optgroup>`;
  }).join('');
}

function computeNewSubcatSlug(name: string, parentId: number, customSlug: string): string {
  const custom = customSlug.trim();
  if (custom) return custom;
  if (!name.trim() || !db) return '';
  const parentFamily = db.families.find((f) => Number(f.id) === parentId);
  const prefix = subcategorySlugPrefix(hasFamilies(db.categories), parentFamily?.slug);
  return slugify(prefix + name);
}

function syncNewSubcatSlugPreview(): void {
  const name = getById<HTMLInputElement>('newSubcatName').value;
  const parent = Number(getById<HTMLSelectElement>('newSubcatCat').value);
  const custom = getById<HTMLInputElement>('newSubcatSlug').value;
  const preview = computeNewSubcatSlug(name, parent, custom);
  getById('newSubcatSlugPreview').innerHTML = `URL pública: <code>/catalogo/${escapeHtml(preview || '—')}</code>`;
}

function syncNewIndustrySlugPreview(): void {
  const name = getById<HTMLInputElement>('newIndustryName').value;
  const custom = getById<HTMLInputElement>('newIndustrySlug').value.trim();
  const preview = custom || slugify(name);
  getById('newIndustrySlugPreview').innerHTML = `URL pública: <code>/catalogo?industry=${escapeHtml(preview || '—')}</code>`;
}

function renderSubcategories(): void {
  const addParent = getById<HTMLSelectElement>('newSubcatCat');
  addParent.innerHTML = parentChoices(Number(addParent.value) || Number(db.families[0]?.id));
  syncNewSubcatSlugPreview();
  const med = db.subcategories.filter((s) => s.category === 'medicion');
  const opt = db.subcategories.filter((s) => s.category === 'optica');
  getById('subCountMedicion').textContent = `${med.length} subcategorías`;
  getById('subCountOptica').textContent = `${opt.length} subcategorías`;

  const subcatsDirty = orderDrafts.isDirty('categories');
  const subcatsSaving = orderDrafts.isSaving('categories');
  const rowActionsDisabled = subcatsDirty || subcatsSaving;
  const movedCount = subcatsDirty ? orderDrafts.getMovedCount('categories') : 0;

  const addSubcatSubmit = getById('addSubcatForm').querySelector<HTMLButtonElement>('button[type="submit"]');
  if (addSubcatSubmit) {
    addSubcatSubmit.disabled = rowActionsDisabled;
    if (rowActionsDisabled) addSubcatSubmit.title = ORDER_LOCKED_TITLE;
    else addSubcatSubmit.removeAttribute('title');
  }

  let hasReorderableGroup = false;

  const renderList = (leaves: Subcategory[], category: CategoryId, containerId: string): void => {
    const rootId = db.roots[category];
    const originalIndices = new Map<number, number>();
    let items: Subcategory[];
    if (hasFamilies(db.categories)) {
      const rootFamilies = db.families.filter((f) => f.category === category);
      const orderedFams = orderDrafts.applyOrder(
        'categories',
        rootId,
        rootFamilies,
        (f) => Number(f.id),
      );
      orderedFams.originalIndices.forEach((origIdx, id) => originalIndices.set(id, origIdx));
      if (orderedFams.ordered.length >= 2) hasReorderableGroup = true;
      items = orderedFams.ordered.flatMap((f) => {
        const children = leaves.filter((l) => l.parentId === Number(f.id));
        const orderedChildren = orderDrafts.applyOrder(
          'categories',
          Number(f.id),
          children,
          (l) => Number(l.id),
        );
        orderedChildren.originalIndices.forEach((origIdx, id) => originalIndices.set(id, origIdx));
        if (orderedChildren.ordered.length >= 2) hasReorderableGroup = true;
        return [f, ...orderedChildren.ordered];
      });
    } else {
      const orderedLeaves = orderDrafts.applyOrder(
        'categories',
        rootId,
        leaves,
        (l) => Number(l.id),
      );
      orderedLeaves.originalIndices.forEach((origIdx, id) => originalIndices.set(id, origIdx));
      if (orderedLeaves.ordered.length >= 2) hasReorderableGroup = true;
      items = orderedLeaves.ordered;
    }

    const container = getById(containerId);
    if (items.length === 0) {
      container.innerHTML = `<div class="tax-row" style="color:var(--ink-light);">Sin subcategorías en esta categoría.</div>`;
      return;
    }

    const lockAttr = rowActionsDisabled ? ` disabled title="${escapeHtml(ORDER_LOCKED_TITLE)}"` : '';

    container.innerHTML = items
      .map((sc) => {
        const family = db.families.includes(sc);
        const peers = items.filter((item) => item.parentId === sc.parentId);
        const index = peers.indexOf(sc);
        const children = leaves.filter((l) => l.parentId === Number(sc.id));
        const linked = new Set([sc.id, ...children.map((l) => l.id)]);
        const count = db.products.filter((p) => p.subcategories.some((id) => linked.has(id))).length;

        if (ui.editingSubcatId === sc.id) {
          return `
            <div class="tax-row tax-row-editing">
              <div class="inline-edit-wrap">
                <div class="inline-edit-fields">
                  <input type="text" class="field-input" id="editSubName" aria-label="Nombre de subcategoría" value="${escapeHtml(sc.name)}" />
                  <select class="field-select" id="editSubCat" aria-label="Categoría padre">
                    ${parentChoices(sc.parentId, family)}
                  </select>
                  <input
                    type="text"
                    class="field-input field-mono"
                    id="editSubSlug"
                    maxlength="200"
                    autocapitalize="none"
                    autocomplete="off"
                    spellcheck="false"
                    aria-label="Slug de subcategoría"
                    value="${escapeHtml(sc.slug)}"
                  />
                </div>
                <p class="slug-warn inline-slug-warn" id="editSubSlugWarn" hidden>
                  Cambiar el slug modifica la URL pública (<code>/catalogo/${escapeHtml(sc.slug)}</code>) y puede romper enlaces existentes.
                </p>
              </div>
              <div class="row-actions">
                <button type="button" class="btn btn-primary btn-sm" data-save-sub="${escapeHtml(sc.id)}">Guardar</button>
                <button type="button" class="btn btn-outline btn-sm" id="cancelEditSub">Cancelar</button>
              </div>
            </div>
          `;
        }

        const origIdx = originalIndices.get(Number(sc.id));
        const movedClass = origIdx !== undefined ? ' is-order-moved' : '';
        const movedBadge = orderMovedBadge(origIdx, index);
        const delBlocked = Boolean(children.length || count);
        const delAttr = delBlocked
          ? 'disabled title="Contiene productos o subcategorías"'
          : lockAttr;

        return `
          <div class="tax-row ${family ? 'tax-family' : ''}${movedClass}" data-order-id="${sc.id}" data-order-parent="${sc.parentId}" data-order-name="${escapeHtml(sc.name)}">
            ${ui.editingSubcatId ? '' : orderTools(sc.name, index, peers.length, { disabled: subcatsSaving })}
            <div class="tax-row-info">
              <span class="tax-idx">${family ? '▾' : String(index + 1).padStart(2, '0')}</span>
              <div class="tax-name-block">
                <span class="tax-name">${escapeHtml(sc.name)}</span>
                <span class="tax-slug">${escapeHtml(sc.slug)}</span>
              </div>
              <span class="tax-usage">${count} ${count === 1 ? 'prod.' : 'prods.'}</span>
              ${movedBadge}
            </div>
            <div class="row-actions">
              ${!family && count >= 2 ? `<button type="button" class="btn btn-outline btn-sm" data-order-sub-products="${escapeHtml(sc.id)}" aria-label="${escapeHtml(`Ordenar productos de ${sc.name}`)}"${lockAttr}>Ordenar productos</button>` : ''}
              <button type="button" class="btn btn-outline btn-sm" data-edit-sub="${escapeHtml(sc.id)}"${lockAttr}>Editar</button>
              <button type="button" class="btn btn-danger-outline btn-sm" data-del-sub="${escapeHtml(sc.id)}" ${delAttr}>Eliminar</button>
            </div>
          </div>
        `;
      })
      .join('');
    bindOrder(container, {
      disabled: subcatsSaving || Boolean(ui.editingSubcatId),
      onMove: (move) => {
        const res = orderDrafts.recordMove(
          'categories',
          move.parent,
          move.currentIds,
          move.fromIndex,
          move.toIndex,
        );
        if (!res) return;
        renderSubcategories();
        announceOrderMove(move.name, res.toIndex, res.total, res.dirty);
        if (move.source === 'button') {
          focusOrderButton(getById(containerId), res.id, move.step);
        }
      },
    });
  };

  renderList(med, 'medicion', 'subcatListMedicion');
  renderList(opt, 'optica', 'subcatListOptica');

  const subcatBanner = getById('subcatOrderBanner');
  const subcatHint = getById('subcatOrderHint');
  const subcatActions = getById('subcatOrderActions');
  const discardSubcatBtn = getById<HTMLButtonElement>('discardSubcatOrderBtn');
  const saveSubcatBtn = getById<HTMLButtonElement>('saveSubcatOrderBtn');
  subcatBanner.dataset.orderDirty = subcatsDirty ? 'true' : 'false';
  subcatActions.hidden = !hasReorderableGroup && !subcatsDirty;
  discardSubcatBtn.hidden = !subcatsDirty && !subcatsSaving;
  discardSubcatBtn.disabled = subcatsSaving;
  saveSubcatBtn.disabled = !subcatsDirty || subcatsSaving;
  saveSubcatBtn.textContent = subcatsSaving ? 'Guardando…' : 'Guardar orden';
  if (subcatsSaving) {
    subcatHint.textContent = 'Guardando nuevo orden de subcategorías…';
  } else if (subcatsDirty) {
    subcatHint.textContent = `Cambios sin guardar · ${movedCount} ${movedCount === 1 ? 'elemento cambió' : 'elementos cambiaron'} de posición. Guardá o descartá antes de editar.`;
  } else {
    subcatHint.textContent =
      'Arrastrá las familias dentro de su categoría y las subcategorías dentro de su familia, o usá las flechas. Guardá cuando termines.';
  }

  queryAll<HTMLButtonElement>('[data-order-sub-products]').forEach((btn) =>
    btn.addEventListener('click', () => {
      if (rowActionsDisabled) return;
      const id = btn.dataset.orderSubProducts;
      if (id) enterProductReorderMode(id);
    }),
  );

  queryAll<HTMLButtonElement>('[data-edit-sub]').forEach((btn) =>
    btn.addEventListener('click', () => {
      if (rowActionsDisabled) return;
      ui.editingSubcatId = btn.dataset.editSub ?? null;
      renderSubcategories();
      document.getElementById('editSubName')?.focus();
    }),
  );

  const editSubSlug = document.getElementById('editSubSlug') as HTMLInputElement | null;
  const editSubSlugWarn = document.getElementById('editSubSlugWarn');
  if (editSubSlug && editSubSlugWarn && ui.editingSubcatId) {
    const current = [...db.families, ...db.subcategories].find((item) => item.id === ui.editingSubcatId);
    if (current) {
      editSubSlug.addEventListener('input', () => {
        const changed = editSubSlug.value.trim() !== current.slug;
        editSubSlugWarn.hidden = !changed;
        if (changed) editSubSlug.setAttribute('aria-describedby', 'editSubSlugWarn');
        else editSubSlug.removeAttribute('aria-describedby');
      });
    }
  }

  document.getElementById('cancelEditSub')?.addEventListener('click', () => {
    ui.editingSubcatId = null;
    renderSubcategories();
  });

  queryAll<HTMLButtonElement>('[data-save-sub]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const id = btn.dataset.saveSub;
      const sc = [...db.families, ...db.subcategories].find((item) => item.id === id);
      const nameEl = getById<HTMLInputElement>('editSubName');
      const slugEl = getById<HTMLInputElement>('editSubSlug');
      const newName = nameEl.value.trim();
      const newCat = Number(getById<HTMLSelectElement>('editSubCat').value);
      const newSlug = slugEl.value.trim();
      if (!sc) return;
      if (!newName) {
        showToast('Nombre obligatorio', 'Completá el nombre de la subcategoría.');
        nameEl.focus();
        return;
      }
      if (!newSlug || !isValidSlug(newSlug)) {
        showToast('Slug inválido', SLUG_FORMAT_ERROR);
        slugEl.focus();
        return;
      }

      try {
        await catalogApi.updateSubcategory(sc, { name: newName, parent_id: newCat, slug: newSlug });
        ui.editingSubcatId = null;
        await reloadCatalog();
        showToast(
          'Subcategoría actualizada',
          `"${newName}" se guardó y actualizó en los productos asociados.`,
        );
      } catch (error) {
        showToast(
          'No se pudo actualizar',
          getErrorMessage(
            error,
            'Error al actualizar la subcategoría.',
            'Ya existe una subcategoría con ese slug. Probá ingresando un slug diferente.',
          ),
        );
      }
    }),
  );

  queryAll<HTMLButtonElement>('[data-del-sub]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const id = btn.dataset.delSub;
      const sc = [...db.families, ...db.subcategories].find((item) => item.id === id);
      if (!sc) return;
      const isFamily = db.families.includes(sc);
      const confirmMsg = isFamily
        ? `¿Eliminar la familia "${sc.name}"? Esta acción no se puede deshacer.`
        : `¿Eliminar la subcategoría "${sc.name}"? Esta acción no se puede deshacer.`;
      if (!window.confirm(confirmMsg)) {
        return;
      }

      try {
        await catalogApi.deleteSubcategory(sc.id);
        await reloadCatalog();
        showToast(
          isFamily ? 'Familia eliminada' : 'Subcategoría eliminada',
          `"${sc.name}" fue eliminada.`,
        );
      } catch (error) {
        showToast(
          'Error al eliminar',
          getErrorMessage(
            error,
            isFamily ? 'No se pudo eliminar la familia.' : 'No se pudo eliminar la subcategoría.',
          ),
        );
      }
    }),
  );
}

function renderIndustries(): void {
  syncNewIndustrySlugPreview();
  getById('indTotalBadge').textContent = `${db.industries.length} rubros`;

  const industriesDirty = orderDrafts.isDirty('industries');
  const industriesSaving = orderDrafts.isSaving('industries');
  const rowActionsDisabled = industriesDirty || industriesSaving;
  const movedCount = industriesDirty ? orderDrafts.getMovedCount('industries') : 0;

  const addIndustrySubmit = getById('addIndustryForm').querySelector<HTMLButtonElement>(
    'button[type="submit"]',
  );
  if (addIndustrySubmit) {
    addIndustrySubmit.disabled = rowActionsDisabled;
    if (rowActionsDisabled) addIndustrySubmit.title = ORDER_LOCKED_TITLE;
    else addIndustrySubmit.removeAttribute('title');
  }

  const { ordered: orderedIndustries, originalIndices } = orderDrafts.applyOrder(
    'industries',
    null,
    db.industries,
    (ind) => Number(ind.id),
  );
  const lockAttr = rowActionsDisabled ? ` disabled title="${escapeHtml(ORDER_LOCKED_TITLE)}"` : '';

  getById('industriesManageList').innerHTML = orderedIndustries
    .map((ind, idx) => {
      const count = db.products.filter((p) => p.industries.includes(ind.id)).length;
      if (ui.editingIndustryId === ind.id) {
        return `
          <div class="tax-row tax-row-editing">
            <div class="inline-edit-wrap">
              <div class="inline-edit-fields">
                <span class="tax-idx">${String(idx + 1).padStart(2, '0')}</span>
                <input type="text" class="field-input" id="editIndName" aria-label="Nombre de industria" value="${escapeHtml(ind.name)}" />
                <input
                  type="text"
                  class="field-input field-mono"
                  id="editIndSlug"
                  maxlength="200"
                  autocapitalize="none"
                  autocomplete="off"
                  spellcheck="false"
                  aria-label="Slug de industria"
                  value="${escapeHtml(ind.slug)}"
                />
              </div>
              <p class="slug-warn inline-slug-warn" id="editIndSlugWarn" hidden>
                Cambiar el slug modifica la URL pública (<code>/catalogo?industry=${escapeHtml(ind.slug)}</code>) y puede romper enlaces existentes.
              </p>
            </div>
            <div class="row-actions">
              <button type="button" class="btn btn-primary btn-sm" data-save-ind="${escapeHtml(ind.id)}">Guardar</button>
              <button type="button" class="btn btn-outline btn-sm" id="cancelEditInd">Cancelar</button>
            </div>
          </div>
        `;
      }

      const origIdx = originalIndices.get(Number(ind.id));
      const movedClass = origIdx !== undefined ? ' is-order-moved' : '';
      const movedBadge = orderMovedBadge(origIdx, idx);

      return `
        <div class="tax-row${movedClass}" data-order-id="${ind.id}" data-order-name="${escapeHtml(ind.name)}">
          ${ui.editingIndustryId ? '' : orderTools(ind.name, idx, orderedIndustries.length, { disabled: industriesSaving })}
          <div class="tax-row-info">
            <span class="tax-idx">${String(idx + 1).padStart(2, '0')}</span>
            <div class="tax-name-block">
              <span class="tax-name">${escapeHtml(ind.name)}</span>
              <span class="tax-slug">${escapeHtml(ind.slug)}</span>
            </div>
            <span class="tax-usage">${count} ${count === 1 ? 'producto' : 'productos'}</span>
            ${movedBadge}
          </div>
          <div class="row-actions">
            <button type="button" class="btn btn-outline btn-sm" data-edit-ind="${escapeHtml(ind.id)}"${lockAttr}>Editar</button>
            <button type="button" class="btn btn-danger-outline btn-sm" data-del-ind="${escapeHtml(ind.id)}"${lockAttr}>Eliminar</button>
          </div>
        </div>
      `;
    })
    .join('');

  const industryBanner = getById('industryOrderBanner');
  const industryHint = getById('industryOrderHint');
  const industryActions = getById('industryOrderActions');
  const discardIndustryBtn = getById<HTMLButtonElement>('discardIndustryOrderBtn');
  const saveIndustryBtn = getById<HTMLButtonElement>('saveIndustryOrderBtn');
  industryBanner.dataset.orderDirty = industriesDirty ? 'true' : 'false';
  industryActions.hidden = orderedIndustries.length < 2 && !industriesDirty;
  discardIndustryBtn.hidden = !industriesDirty && !industriesSaving;
  discardIndustryBtn.disabled = industriesSaving;
  saveIndustryBtn.disabled = !industriesDirty || industriesSaving;
  saveIndustryBtn.textContent = industriesSaving ? 'Guardando…' : 'Guardar orden';
  if (industriesSaving) {
    industryHint.textContent = 'Guardando nuevo orden de industrias…';
  } else if (industriesDirty) {
    industryHint.textContent = `Cambios sin guardar · ${movedCount} ${movedCount === 1 ? 'industria cambió' : 'industrias cambiaron'} de posición. Guardá o descartá antes de editar.`;
  } else {
    industryHint.textContent =
      'Arrastrá una industria o usá las flechas para cambiar su posición. Guardá cuando termines.';
  }

  bindOrder(getById('industriesManageList'), {
    disabled: industriesSaving || Boolean(ui.editingIndustryId),
    onMove: (move) => {
      const res = orderDrafts.recordMove(
        'industries',
        null,
        move.currentIds,
        move.fromIndex,
        move.toIndex,
      );
      if (!res) return;
      renderIndustries();
      announceOrderMove(move.name, res.toIndex, res.total, res.dirty);
      if (move.source === 'button') {
        focusOrderButton(getById('industriesManageList'), res.id, move.step);
      }
    },
  });
  queryAll<HTMLButtonElement>('[data-edit-ind]').forEach((btn) =>
    btn.addEventListener('click', () => {
      if (rowActionsDisabled) return;
      ui.editingIndustryId = btn.dataset.editInd ?? null;
      renderIndustries();
      document.getElementById('editIndName')?.focus();
    }),
  );

  const editIndSlug = document.getElementById('editIndSlug') as HTMLInputElement | null;
  const editIndSlugWarn = document.getElementById('editIndSlugWarn');
  if (editIndSlug && editIndSlugWarn && ui.editingIndustryId) {
    const current = db.industries.find((item) => item.id === ui.editingIndustryId);
    if (current) {
      editIndSlug.addEventListener('input', () => {
        const changed = editIndSlug.value.trim() !== current.slug;
        editIndSlugWarn.hidden = !changed;
        if (changed) editIndSlug.setAttribute('aria-describedby', 'editIndSlugWarn');
        else editIndSlug.removeAttribute('aria-describedby');
      });
    }
  }

  document.getElementById('cancelEditInd')?.addEventListener('click', () => {
    ui.editingIndustryId = null;
    renderIndustries();
  });

  queryAll<HTMLButtonElement>('[data-save-ind]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const id = btn.dataset.saveInd;
      const ind = db.industries.find((item) => item.id === id);
      const nameEl = getById<HTMLInputElement>('editIndName');
      const slugEl = getById<HTMLInputElement>('editIndSlug');
      const newName = nameEl.value.trim();
      const newSlug = slugEl.value.trim();
      if (!ind) return;
      if (!newName) {
        showToast('Nombre obligatorio', 'Completá el nombre de la industria.');
        nameEl.focus();
        return;
      }
      if (!newSlug || !isValidSlug(newSlug)) {
        showToast('Slug inválido', SLUG_FORMAT_ERROR);
        slugEl.focus();
        return;
      }

      try {
        await catalogApi.updateIndustry(ind, { name: newName, slug: newSlug });
        ui.editingIndustryId = null;
        await reloadCatalog();
        showToast('Industria actualizada', `"${newName}" fue actualizada en todo el catálogo.`);
      } catch (error) {
        showToast(
          'No se pudo actualizar',
          getErrorMessage(
            error,
            'Error al actualizar la industria.',
            'Ya existe una industria con ese slug. Probá ingresando un slug diferente.',
          ),
        );
      }
    }),
  );

  queryAll<HTMLButtonElement>('[data-del-ind]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const id = btn.dataset.delInd;
      const ind = db.industries.find((item) => item.id === id);
      if (!ind) return;
      const count = db.products.filter((p) => p.industries.includes(ind.id)).length;
      const confirmMsg =
        count > 0
          ? `¿Eliminar la industria "${ind.name}"? Se quitará de ${count} ${count === 1 ? 'producto asociado' : 'productos asociados'}.`
          : `¿Eliminar la industria "${ind.name}"? No tiene productos asociados.`;
      if (!window.confirm(confirmMsg)) {
        return;
      }

      try {
        await catalogApi.deleteIndustry(ind.id);
        await reloadCatalog();
        showToast('Industria eliminada', `"${ind.name}" fue eliminada.`);
      } catch (error) {
        showToast('Error al eliminar', getErrorMessage(error, 'No se pudo eliminar la industria.'));
      }
    }),
  );
}

function renderDrawerSubcategories(): void {
  const options = db.subcategories.filter((s) => s.category === ui.draftCategory);
  const validIds = new Set(options.map((o) => o.id));
  Array.from(ui.draftSubcats).forEach((name) => {
    if (!validIds.has(name)) ui.draftSubcats.delete(name);
  });

  const grid = getById('pSubcatsGrid');
  if (options.length === 0) {
    grid.innerHTML = `<div style="grid-column:1/-1;font-size:13px;color:var(--ink-muted);">No hay subcategorías creadas para esta categoría. Agregá una en el módulo Subcategorías.</div>`;
    return;
  }

  grid.innerHTML = options
    .map((sc) => {
      const checked = ui.draftSubcats.has(sc.id);
      return `
        <label class="multi-pill ${checked ? 'checked' : ''}">
          <input type="checkbox" value="${escapeHtml(sc.id)}" ${checked ? 'checked' : ''} />
          <span>${escapeHtml(sc.name)}</span>
        </label>
      `;
    })
    .join('');

  queryAll<HTMLInputElement>('input', grid).forEach((input) => {
    input.addEventListener('change', () => {
      if (input.checked) ui.draftSubcats.add(input.value);
      else ui.draftSubcats.delete(input.value);
      input.closest('.multi-pill')?.classList.toggle('checked', input.checked);
    });
  });
}

function renderDrawerIndustries(): void {
  const grid = getById('pIndustriesGrid');
  grid.innerHTML = db.industries
    .map((ind) => {
      const checked = ui.draftIndustries.has(ind.id);
      return `
        <label class="multi-pill ${checked ? 'checked' : ''}">
          <input type="checkbox" value="${escapeHtml(ind.id)}" ${checked ? 'checked' : ''} />
          <span>${escapeHtml(ind.name)}</span>
        </label>
      `;
    })
    .join('');

  queryAll<HTMLInputElement>('input', grid).forEach((input) => {
    input.addEventListener('change', () => {
      if (input.checked) ui.draftIndustries.add(input.value);
      else ui.draftIndustries.delete(input.value);
      input.closest('.multi-pill')?.classList.toggle('checked', input.checked);
    });
  });
}

function syncCategoryRadioUI(): void {
  queryAll<HTMLLabelElement>('.cat-option', getById('pCategoryRadios')).forEach((label) => {
    const input = label.querySelector<HTMLInputElement>('input');
    if (!input) return;
    input.checked = input.value === ui.draftCategory;
    label.classList.toggle('selected', input.checked);
  });
}

function sortedSet(set: Set<string>): string[] {
  return Array.from(set).sort();
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function syncProductSlugUI(): void {
  const slugInput = getById<HTMLInputElement>('pSlug');
  const preview = getById('pSlugPreview');
  const warn = getById('pSlugWarn');
  const value = slugInput.value.trim();
  preview.innerHTML = `URL pública: <code>/producto/${escapeHtml(value || '—')}</code>`;
  const existing =
    ui.editingProductId !== null
      ? db.products.find((item) => item.id === ui.editingProductId)
      : undefined;
  const showWarn = Boolean(existing && value !== existing.source.slug);
  warn.hidden = !showWarn;
  slugInput.setAttribute(
    'aria-describedby',
    showWarn ? 'pSlugPreview pSlugWarn' : 'pSlugPreview',
  );
}

function captureProductSnapshot(): ProductDraftSnapshot {
  return {
    name: getById<HTMLInputElement>('pName').value,
    slug: getById<HTMLInputElement>('pSlug').value,
    sku: getById<HTMLInputElement>('pSku').value,
    brand: getById<HTMLSelectElement>('pBrand').value,
    description: getById<HTMLTextAreaElement>('pDescription').value,
    characteristics: getById<HTMLTextAreaElement>('pCharacteristics').value,
    published: getById<HTMLInputElement>('pPublished').checked,
    featured: getById<HTMLInputElement>('pFeatured').checked,
    category: ui.draftCategory,
    subcategories: sortedSet(ui.draftSubcats),
    industries: sortedSet(ui.draftIndustries),
  };
}

function isProductDrawerOpen(): boolean {
  return getById('productDrawerBackdrop').classList.contains('open');
}

function hasProductUnsavedChanges(): boolean {
  if (!isProductDrawerOpen() || !productInitialSnapshot) return false;
  const snap = productInitialSnapshot;
  if (getById<HTMLInputElement>('pName').value !== snap.name) return true;
  if (getById<HTMLInputElement>('pSlug').value !== snap.slug) return true;
  if (getById<HTMLInputElement>('pSku').value !== snap.sku) return true;
  if (getById<HTMLSelectElement>('pBrand').value !== snap.brand) return true;
  if (getById<HTMLTextAreaElement>('pDescription').value !== snap.description) return true;
  if (getById<HTMLTextAreaElement>('pCharacteristics').value !== snap.characteristics) return true;
  if (getById<HTMLInputElement>('pPublished').checked !== snap.published) return true;
  if (getById<HTMLInputElement>('pFeatured').checked !== snap.featured) return true;
  if (ui.draftCategory !== snap.category) return true;
  if (!sameList(sortedSet(ui.draftIndustries), snap.industries)) return true;
  if (taxonomy) {
    if (taxonomy.hasChanges()) return true;
  } else if (!sameList(sortedSet(ui.draftSubcats), snap.subcategories)) {
    return true;
  }
  if (productGallery.hasChanges()) return true;
  return false;
}

function hasInlineTaxonomyUnsavedChanges(): boolean {
  if (!db) return false;
  if (ui.editingSubcatId) {
    const sc = [...db.families, ...db.subcategories].find((item) => item.id === ui.editingSubcatId);
    const nameEl = document.getElementById('editSubName') as HTMLInputElement | null;
    const catEl = document.getElementById('editSubCat') as HTMLSelectElement | null;
    const slugEl = document.getElementById('editSubSlug') as HTMLInputElement | null;
    if (sc && nameEl && catEl) {
      if (
        nameEl.value.trim() !== sc.name ||
        Number(catEl.value) !== sc.parentId ||
        (slugEl && slugEl.value.trim() !== sc.slug)
      ) {
        return true;
      }
    }
  }
  if (ui.editingIndustryId) {
    const ind = db.industries.find((item) => item.id === ui.editingIndustryId);
    const nameEl = document.getElementById('editIndName') as HTMLInputElement | null;
    const slugEl = document.getElementById('editIndSlug') as HTMLInputElement | null;
    if (ind && nameEl) {
      if (nameEl.value.trim() !== ind.name || (slugEl && slugEl.value.trim() !== ind.slug)) {
        return true;
      }
    }
  }
  return false;
}

function openProductDrawer(
  productId: number | null = null,
  options: { duplicateFromId?: number } = {},
): void {
  const duplicateSource =
    productId === null && options.duplicateFromId !== undefined
      ? db.products.find((item) => item.id === options.duplicateFromId)
      : undefined;
  if (options.duplicateFromId !== undefined && !duplicateSource) return;

  const existing =
    productId !== null ? db.products.find((item) => item.id === productId) : undefined;
  if (productId !== null && !existing) return;

  ui.editingProductId = productId;
  getById('formError').textContent = '';
  getById<HTMLInputElement>('pPublished').checked = existing?.published ?? false;
  getById<HTMLInputElement>('pFeatured').checked = existing?.featured ?? false;

  const pName = getById<HTMLInputElement>('pName');
  const pSlug = getById<HTMLInputElement>('pSlug');
  const pSku = getById<HTMLInputElement>('pSku');
  const pBrand = getById<HTMLSelectElement>('pBrand');
  const pDescription = getById<HTMLTextAreaElement>('pDescription');
  const pCharacteristics = getById<HTMLTextAreaElement>('pCharacteristics');

  if (existing) {
    const p = existing;
    getById('drawerKicker').textContent = `Editando · ${p.sku.trim() || p.name}`;
    getById('drawerHeading').textContent = 'Modificar Producto';
    getById('saveProductBtn').textContent = 'Guardar Cambios';
    pName.value = p.name;
    pSlug.value = p.source.slug;
    productSlugManual = true;
    pSku.value = p.sku;
    pBrand.value = p.brand;
    pDescription.value = p.description;
    pCharacteristics.value = p.characteristics || '';
    ui.draftCategory = p.category ?? 'medicion';
    ui.draftSubcats = new Set(p.subcategories);
    ui.draftIndustries = new Set(p.industries);
  } else if (duplicateSource) {
    const source = duplicateSource;
    const copyName = `${source.name} (copia)`;
    getById('drawerKicker').textContent = `Duplicando · ${source.sku.trim() || source.name}`;
    getById('drawerHeading').textContent = 'Duplicar Producto';
    getById('saveProductBtn').textContent = 'Crear Producto';
    pName.value = copyName;
    pSlug.value = slugify(copyName);
    productSlugManual = false;
    pSku.value = '';
    pBrand.value = source.brand;
    pDescription.value = source.description;
    pCharacteristics.value = source.characteristics || '';
    ui.draftCategory = source.category ?? 'medicion';
    ui.draftSubcats = new Set(source.subcategories);
    ui.draftIndustries = new Set(source.industries);
  } else {
    getById('drawerKicker').textContent = 'Nuevo Producto';
    getById('drawerHeading').textContent = 'Cargar Nuevo Instrumento';
    getById('saveProductBtn').textContent = 'Crear Producto';
    pName.value = '';
    pSlug.value = '';
    productSlugManual = false;
    pSku.value = '';
    pBrand.value = '';
    pDescription.value = '';
    pCharacteristics.value = '';
    ui.draftCategory = 'medicion';
    ui.draftSubcats = new Set<string>();
    ui.draftIndustries = new Set<string>();
  }

  const liveLink = getById<HTMLAnchorElement>('pLiveLink');
  const draftHint = getById('pDraftHint');
  const liveUrl = existing ? liveProductUrl(existing) : null;
  if (liveUrl) {
    liveLink.href = liveUrl;
    liveLink.hidden = false;
    draftHint.hidden = true;
  } else {
    liveLink.hidden = true;
    liveLink.href = '#';
    draftHint.hidden = !(existing && !existing.published);
  }

  syncProductSlugUI();
  productRichText.reset();
  if (duplicateSource) {
    productGallery.reset(duplicateSource.source.images ?? [], { seed: true });
  } else {
    productGallery.reset(existing?.source.images ?? []);
  }
  syncCategoryRadioUI();
  taxonomy = hasFamilies(db.categories)
    ? productTaxonomy(db, existing, duplicateSource)
    : undefined;
  getById('subcatLabel').hidden = !!taxonomy;
  getById('pSubcatsGrid').className = taxonomy ? 'taxonomy-picker' : 'multi-grid';
  if (taxonomy) taxonomy.render(ui.draftCategory);
  else renderDrawerSubcategories();
  renderDrawerIndustries();
  productInitialSnapshot = captureProductSnapshot();
  getById('kpiGrid').hidden = true;
  queryAll<HTMLElement>('.view-panel').forEach((panel) => {
    panel.hidden = true;
  });
  const editorPage = getById('productDrawerBackdrop');
  editorPage.hidden = false;
  editorPage.classList.add('open');
  getById('topbarKicker').textContent = existing
    ? '01 / Catálogo · Editar Producto'
    : duplicateSource
      ? '01 / Catálogo · Duplicar Producto'
      : '01 / Catálogo · Nuevo Producto';
  getById('topbarTitle').textContent = existing
    ? 'Modificar Producto'
    : duplicateSource
      ? 'Duplicar Producto'
      : 'Cargar Nuevo Instrumento';
  window.scrollTo(0, 0);
  pName.focus();
}

function closeProductDrawer(force = false): boolean {
  if (!isProductDrawerOpen() || getById('productForm').inert) return false;
  if (!force && hasProductUnsavedChanges()) {
    if (!window.confirm(UNSAVED_CONFIRM_MESSAGE)) return false;
  }
  productInitialSnapshot = null;
  productSlugManual = false;
  ui.editingProductId = null;
  taxonomy = undefined;
  productRichText.reset();
  productGallery.reset([]);
  getById<HTMLAnchorElement>('pLiveLink').hidden = true;
  getById('pDraftHint').hidden = true;
  const editorPage = getById('productDrawerBackdrop');
  editorPage.classList.remove('open');
  editorPage.hidden = true;
  getById('kpiGrid').hidden = false;
  queryAll<HTMLElement>('.view-panel').forEach((panel) => {
    panel.hidden = panel.id !== `view-${ui.view}`;
  });
  const meta = VIEW_META[ui.view];
  getById('topbarKicker').textContent = meta.kicker;
  getById('topbarTitle').textContent = meta.title;
  return true;
}

const productRichText = setupProductRichText();

const brandsModule = setupBrandsModule({
  getCatalog: () => db,
  reloadCatalog,
  showToast,
  getErrorMessage,
});

const showCataloguePdf = setupCataloguePdf({
  getCatalog: () => db,
  onEditProduct: (id) => {
    if (!db?.products.some((item) => item.id === id)) {
      showToast('Producto no encontrado', `El producto #${id} no figura en el catálogo actual.`);
      return;
    }
    if (isProductDrawerOpen() && !closeProductDrawer()) return;
    if (brandsModule.isModalOpen() && !brandsModule.closeModal()) return;
    switchView('products');
    openProductDrawer(id);
  },
  onEditBrand: (id) => {
    if (!db?.brands.some((item) => item.id === id)) {
      showToast('Marca no encontrada', `La marca #${id} no figura en el catálogo actual.`);
      return;
    }
    if (isProductDrawerOpen() && !closeProductDrawer()) return;
    if (brandsModule.isModalOpen() && !brandsModule.closeModal()) return;
    switchView('brands');
    brandsModule.openEditBrand(id);
  },
  onFilterMissingImages: () => {
    if (isProductDrawerOpen() && !closeProductDrawer()) return;
    if (brandsModule.isModalOpen() && !brandsModule.closeModal()) return;
    cancelSearchDebounce();
    ui.page = 1;
    ui.filters = {
      q: '',
      status: 'published',
      cat: '',
      brand: '',
      ind: '',
      featured: false,
      missingImage: true,
    };
    getById<HTMLInputElement>('fSearch').value = '';
    getById<HTMLSelectElement>('fStatus').value = 'published';
    getById<HTMLSelectElement>('fCategory').value = '';
    getById<HTMLSelectElement>('fBrand').value = '';
    getById<HTMLSelectElement>('fIndustry').value = '';
    getById<HTMLInputElement>('fFeatured').checked = false;
    getById<HTMLInputElement>('fMissingImage').checked = true;
    switchView('products');
    renderProducts();
  },
});

function switchView(view: AdminView): void {
  if (isProductDrawerOpen() && !closeProductDrawer()) return;
  if (view !== ui.view) {
    const currentKind = activeOrderKindForView(ui.view);
    if (currentKind && !confirmDiscardOrderChanges(currentKind)) return;
  }
  ui.view = view;
  getById('kpiGrid').hidden = false;
  queryAll<HTMLButtonElement>('.nav-item').forEach((btn) =>
    btn.classList.toggle('active', btn.dataset.view === view),
  );
  queryAll<HTMLElement>('.view-panel').forEach((panel) => {
    panel.hidden = panel.id !== `view-${view}`;
  });

  showCataloguePdf(view === 'pdf');
  const meta = VIEW_META[view];
  getById('topbarKicker').textContent = meta.kicker;
  getById('topbarTitle').textContent = meta.title;
  window.scrollTo(0, 0);
  getById('adminRail').classList.remove('open');
  getById('openRailBtn').setAttribute('aria-expanded', 'false');
  syncTopbarHeight();
}

function renderAll(): void {
  syncFilterDropdowns();
  renderSummary();
  renderProducts();
  renderSubcategories();
  renderIndustries();
  brandsModule.render();
  syncTopbarHeight();
}

function wireEvents(): void {
  queryAll<HTMLButtonElement>('.nav-item').forEach((btn) =>
    btn.addEventListener('click', () => {
      const view = btn.dataset.view as AdminView | undefined;
      if (view) switchView(view);
    }),
  );

  getById('heroNewProductBtn').addEventListener('click', () => {
    if (orderDrafts.isDirty('products') || orderDrafts.isSaving('products')) return;
    openProductDrawer(null);
  });
  getById('closeDrawerBtn').addEventListener('click', () => closeProductDrawer());
  getById('cancelDrawerBtn').addEventListener('click', () => closeProductDrawer());

  getById('discardSubcatOrderBtn').addEventListener('click', discardSubcatOrder);
  getById('saveSubcatOrderBtn').addEventListener('click', () => void saveSubcatOrder());
  getById('discardIndustryOrderBtn').addEventListener('click', discardIndustryOrder);
  getById('saveIndustryOrderBtn').addEventListener('click', () => void saveIndustryOrder());

  syncTopbarHeight();
  const topbarEl = document.querySelector<HTMLElement>('.topbar');
  if (topbarEl && typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => syncTopbarHeight()).observe(topbarEl);
  }
  window.addEventListener('resize', syncTopbarHeight);

  const adminRail = getById('adminRail');
  const openRailBtn = getById<HTMLButtonElement>('openRailBtn');
  const closeAdminRail = (): void => {
    adminRail.classList.remove('open');
    openRailBtn.setAttribute('aria-expanded', 'false');
  };
  const passwordModal = setupPasswordModal({
    onBeforeOpen: closeAdminRail,
    onSuccess: showToast,
  });

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;
    if (event.key === 'Escape' && !passwordModal.isOpen() && !brandsModule.isModalOpen()) {
      if (isProductDrawerOpen()) {
        closeProductDrawer();
      } else if (!getById('orderPickerBar').hidden) {
        setOrderPickerOpen(false);
        getById('openOrderPickerBtn').focus();
      } else {
        closeAdminRail();
      }
    }
  });

  openRailBtn.addEventListener('click', () => {
    adminRail.classList.add('open');
    openRailBtn.setAttribute('aria-expanded', 'true');
  });
  getById('closeRailBtn').addEventListener('click', closeAdminRail);

  queryAll<HTMLInputElement>('input[name="pCategory"]', getById('pCategoryRadios')).forEach(
    (radio) => {
      radio.addEventListener('change', () => {
        ui.draftCategory = radio.value as CategoryId;
        syncCategoryRadioUI();
        if (taxonomy) taxonomy.changeDivision(ui.draftCategory);
        else renderDrawerSubcategories();
      });
    },
  );

  // Product slug auto-sync & preview
  const pNameInput = getById<HTMLInputElement>('pName');
  const pSlugInput = getById<HTMLInputElement>('pSlug');
  pNameInput.addEventListener('input', () => {
    if (ui.editingProductId === null && !productSlugManual) {
      pSlugInput.value = slugify(pNameInput.value);
      syncProductSlugUI();
    }
  });
  pSlugInput.addEventListener('input', () => {
    if (ui.editingProductId === null) {
      productSlugManual = pSlugInput.value.trim().length > 0;
    }
    syncProductSlugUI();
  });

  // Save product
  getById<HTMLFormElement>('productForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = pNameInput.value.trim();
    const slug = pSlugInput.value.trim();
    const sku = getById<HTMLInputElement>('pSku').value.trim();
    const brand = getById<HTMLSelectElement>('pBrand').value;
    const description = getById<HTMLTextAreaElement>('pDescription').value;
    const characteristics = getById<HTMLTextAreaElement>('pCharacteristics').value;
    const category = ui.draftCategory;
    const published = getById<HTMLInputElement>('pPublished').checked;
    const industries = Array.from(ui.draftIndustries);

    if (!name) {
      getById('formError').textContent = 'Completá el nombre del producto.';
      pNameInput.focus();
      return;
    }
    if (!slug) {
      getById('formError').textContent =
        'Completá el slug del producto (solo letras minúsculas, números y guiones).';
      pSlugInput.focus();
      return;
    }
    if (!isValidSlug(slug)) {
      getById('formError').textContent = SLUG_FORMAT_ERROR;
      pSlugInput.focus();
      return;
    }
    const existing = db.products.find((item) => item.id === ui.editingProductId);
    if (ui.editingProductId !== null && !existing) {
      getById('formError').textContent = 'El producto ya no está disponible.';
      return;
    }
    const selection = taxonomy ? taxonomy.value(published) : { subcategories: Array.from(ui.draftSubcats) };
    if (!selection || (!taxonomy && selection.subcategories.length === 0 && (!existing || existing.subcategories.length > 0))) {
      getById('formError').textContent = 'Seleccioná al menos una subcategoría.';
      return;
    }

    const payload = {
      name,
      slug,
      sku,
      brand,
      description,
      characteristics,
      published,
      featured: getById<HTMLInputElement>('pFeatured').checked,
      category,
      ...selection,
      industries,
    };

    const save = getById<HTMLButtonElement>('saveProductBtn');
    if (save.disabled) return;
    const form = getById('productForm');
    const caption = save.textContent;
    getById('formError').textContent = '';
    save.disabled = form.inert = true;
    save.textContent = 'Guardando…';
    try {
      const images = await productGallery.resolve((index, count) => {
        save.textContent = `Subiendo ${index} de ${count}…`;
      });
      const input = { ...payload, images };
      save.textContent = 'Guardando…';
      const display = formatProductLabel(sku, name);
      if (existing) {
        await catalogApi.updateProduct(existing, input);
        showToast('Producto actualizado', `${display} se guardó correctamente.`);
      } else {
        await catalogApi.createProduct(input);
        showToast('Producto creado', `${display} se agregó al catálogo.`);
      }
    } catch (error) {
      getById('formError').textContent = getErrorMessage(
        error,
        'No se pudo guardar el producto.',
        'Ya existe un producto con ese slug o SKU. Podés editar el campo Slug / URL sin cambiar el nombre del producto.',
      );
      return;
    } finally {
      save.disabled = form.inert = false;
      save.textContent = caption;
    }
    closeProductDrawer(true);
    await reloadCatalog().catch(() => {
      /* reloadCatalog displays a retry message. */
    });
  });

  // Add subcategory
  getById<HTMLInputElement>('newSubcatName').addEventListener('input', syncNewSubcatSlugPreview);
  getById<HTMLSelectElement>('newSubcatCat').addEventListener('change', syncNewSubcatSlugPreview);
  getById<HTMLInputElement>('newSubcatSlug').addEventListener('input', syncNewSubcatSlugPreview);

  getById<HTMLFormElement>('addSubcatForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (orderDrafts.isDirty('categories') || orderDrafts.isSaving('categories')) return;
    const nameInput = getById<HTMLInputElement>('newSubcatName');
    const catSelect = getById<HTMLSelectElement>('newSubcatCat');
    const slugInput = getById<HTMLInputElement>('newSubcatSlug');
    const name = nameInput.value.trim();
    const parent = Number(catSelect.value);
    const customSlug = slugInput.value.trim();
    if (!name) return;

    if (customSlug && !isValidSlug(customSlug)) {
      showToast('Slug inválido', SLUG_FORMAT_ERROR);
      slugInput.focus();
      return;
    }

    try {
      const parentFamily = db.families.find((f) => Number(f.id) === parent);
      const prefix = subcategorySlugPrefix(hasFamilies(db.categories), parentFamily?.slug);
      await catalogApi.createSubcategory(name, parent, prefix, customSlug || undefined);
      nameInput.value = '';
      slugInput.value = '';
      syncNewSubcatSlugPreview();
      await reloadCatalog();
      showToast(
        'Subcategoría agregada',
        `"${name}" ahora está disponible en el formulario de productos.`,
      );
    } catch (error) {
      showToast(
        'Subcategoría no agregada',
        getErrorMessage(
          error,
          'Error al crear la subcategoría.',
          'Ya existe una subcategoría con ese slug. Podés ingresar un slug alternativo en el campo opcional.',
        ),
      );
    }
  });

  // Add industry
  getById<HTMLInputElement>('newIndustryName').addEventListener('input', syncNewIndustrySlugPreview);
  getById<HTMLInputElement>('newIndustrySlug').addEventListener('input', syncNewIndustrySlugPreview);

  getById<HTMLFormElement>('addIndustryForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (orderDrafts.isDirty('industries') || orderDrafts.isSaving('industries')) return;
    const nameInput = getById<HTMLInputElement>('newIndustryName');
    const slugInput = getById<HTMLInputElement>('newIndustrySlug');
    const name = nameInput.value.trim();
    const customSlug = slugInput.value.trim();
    if (!name) return;

    if (customSlug && !isValidSlug(customSlug)) {
      showToast('Slug inválido', SLUG_FORMAT_ERROR);
      slugInput.focus();
      return;
    }

    try {
      await catalogApi.createIndustry({ name, slug: customSlug || undefined });
      nameInput.value = '';
      slugInput.value = '';
      syncNewIndustrySlugPreview();
      await reloadCatalog();
      showToast('Industria agregada', `"${name}" ahora puede asignarse a los productos.`);
    } catch (error) {
      showToast(
        'Industria no agregada',
        getErrorMessage(
          error,
          'Error al crear la industria.',
          'Ya existe una industria con ese slug. Podés ingresar un slug alternativo en el campo opcional.',
        ),
      );
    }
  });

  // Filter bindings
  const fSearch = getById<HTMLInputElement>('fSearch');
  const fStatus = getById<HTMLSelectElement>('fStatus');
  const fCategory = getById<HTMLSelectElement>('fCategory');
  const fBrand = getById<HTMLSelectElement>('fBrand');
  const fIndustry = getById<HTMLSelectElement>('fIndustry');
  const fFeatured = getById<HTMLInputElement>('fFeatured');
  const fMissingImage = getById<HTMLInputElement>('fMissingImage');

  const guardProductFilterChange = (revert: () => void): boolean => {
    if (!orderDrafts.isDirty('products')) return true;
    if (confirmDiscardOrderChanges('products')) return true;
    revert();
    return false;
  };

  const applyImmediateFilter = (update: () => void, revert: () => void): void => {
    if (!guardProductFilterChange(revert)) return;
    cancelSearchDebounce();
    ui.filters.q = fSearch.value;
    update();
    ui.page = 1;
    renderProducts();
  };

  fSearch.addEventListener('input', () => {
    if (
      !guardProductFilterChange(() => {
        fSearch.value = ui.filters.q;
      })
    ) {
      return;
    }
    cancelSearchDebounce();
    searchDebounceTimer = window.setTimeout(() => {
      searchDebounceTimer = undefined;
      ui.filters.q = fSearch.value;
      ui.page = 1;
      renderProducts();
    }, SEARCH_DEBOUNCE_MS);
  });
  fSearch.addEventListener('search', () => {
    if (
      !guardProductFilterChange(() => {
        fSearch.value = ui.filters.q;
      })
    ) {
      return;
    }
    if (fSearch.value === '' || searchDebounceTimer !== undefined) {
      cancelSearchDebounce();
      ui.filters.q = fSearch.value;
      ui.page = 1;
      renderProducts();
    }
  });
  fStatus.addEventListener('change', () =>
    applyImmediateFilter(
      () => {
        ui.filters.status = fStatus.value;
      },
      () => {
        fStatus.value = ui.filters.status;
      },
    ),
  );
  fCategory.addEventListener('change', () =>
    applyImmediateFilter(
      () => {
        ui.filters.cat = fCategory.value;
      },
      () => {
        fCategory.value = ui.filters.cat;
      },
    ),
  );
  fBrand.addEventListener('change', () =>
    applyImmediateFilter(
      () => {
        ui.filters.brand = fBrand.value;
      },
      () => {
        fBrand.value = ui.filters.brand;
      },
    ),
  );
  fIndustry.addEventListener('change', () =>
    applyImmediateFilter(
      () => {
        ui.filters.ind = fIndustry.value;
      },
      () => {
        fIndustry.value = ui.filters.ind;
      },
    ),
  );
  fFeatured.addEventListener('change', () =>
    applyImmediateFilter(
      () => {
        ui.filters.featured = fFeatured.checked;
      },
      () => {
        fFeatured.checked = ui.filters.featured;
      },
    ),
  );
  fMissingImage.addEventListener('change', () =>
    applyImmediateFilter(
      () => {
        ui.filters.missingImage = fMissingImage.checked;
      },
      () => {
        fMissingImage.checked = ui.filters.missingImage;
      },
    ),
  );
  getById('fClear').addEventListener('click', () => {
    if (!confirmDiscardOrderChanges('products')) return;
    cancelSearchDebounce();
    ui.page = 1;
    ui.filters = { q: '', status: '', cat: '', brand: '', ind: '', featured: false, missingImage: false };
    fSearch.value = '';
    fStatus.value = '';
    fCategory.value = '';
    fBrand.value = '';
    fIndustry.value = '';
    fFeatured.checked = false;
    fMissingImage.checked = false;
    setOrderPickerOpen(false);
    renderProducts();
  });

  getById('openOrderPickerBtn').addEventListener('click', () => {
    const bar = getById('orderPickerBar');
    setOrderPickerOpen(bar.hidden);
  });
  getById('closeOrderPickerBtn').addEventListener('click', () => {
    setOrderPickerOpen(false);
    getById('openOrderPickerBtn').focus();
  });
  getById<HTMLSelectElement>('orderSubcatSelect').addEventListener('change', (event) => {
    const select = event.currentTarget as HTMLSelectElement;
    const value = select.value;
    if (!value) return;
    if (value === ui.filters.cat) {
      setOrderPickerOpen(false);
      return;
    }
    if (
      !guardProductFilterChange(() => {
        select.value = ui.filters.cat;
      })
    ) {
      return;
    }
    enterProductReorderMode(value);
  });
}

function hasUnsavedChanges(): boolean {
  return (
    hasProductUnsavedChanges() ||
    brandsModule.hasUnsavedChanges() ||
    hasInlineTaxonomyUnsavedChanges() ||
    orderDrafts.hasAnyDirty()
  );
}

wireEvents();
startSession(reloadCatalog, {
  hasUnsavedChanges,
  notify: showToast,
});
