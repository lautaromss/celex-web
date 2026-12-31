import { pushEntry } from '../history';
import { legacyTagOverrides } from './retiredFamilies';
import { hasFamilies, scopedFilters } from '../../config/catalogFilters';
import '../../styles/catalog.css';
import { productPath } from './productPath';
import { catalogCardUrl } from '../../api/imageUrl';
import { CATALOG_IMAGE_BASE_URL } from '../../config/site';
import { fetchLiveCatalog } from '../../api/liveCatalogApi';
import type { CatalogSort } from '../../types/catalog';
import type {
  ApiCategory,
  CatalogCategoryNode,
  CatalogProduct,
  LiveCatalogSnapshot,
} from '../../types/liveCatalog';
import { escapeHtml, getById, queryAll } from '../../utils/dom';
import { catalogUrl, defaultFilters, normalizeKey, readCatalogUrl } from './catalogUrl';
import { catalogPath, catalogPresentation, isFiltered, pageLinks, PRODUCTS_PER_PAGE, resultsCount } from './catalogSeo';

function updatePresentation(url: URL, page: number) {
  const category = categoryById.get(state.selectedCategoryId ?? -1);
  const { head, breadcrumb, heading, description } = catalogPresentation(
    snapshot.categories, category, page, isFiltered(url.searchParams));
  document.head.querySelectorAll('title, link[rel="canonical"], meta[name="description"], meta[name="robots"], meta[property="og:title"], meta[property="og:description"], meta[property="og:url"]').forEach(el => el.remove());
  document.head.insertAdjacentHTML('beforeend', head);
  const hero = getById('catalogView').querySelector('.catalog-hero')!;
  hero.querySelector('.breadcrumb')!.innerHTML = breadcrumb;
  hero.querySelector('h1')!.innerHTML = heading;
  hero.querySelector('.catalog-hero-lead')!.innerHTML = description;
}

function plainClick(event: MouseEvent) {
  return !event.button && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

const HERO_SHORT_LABELS: Record<string, string> = {
  'instrumentos-de-medicion': 'Medición',
  'instrumentos-opticos': 'Óptica',
};

let state = defaultFilters();

let snapshot: LiveCatalogSnapshot = {
  products: [],
  categories: [],
  tags: [],
  categoryTree: [],
  categoryDescendants: new Map<number, Set<number>>(),
  brands: [],
  industries: [],
};

let categoryById = new Map<number, ApiCategory>();
let rootIdByCategoryId = new Map<number, number>();
let catalogReady = false;
let editingSearch = false;

function rebuildCategoryLookups(): void {
  categoryById = new Map(snapshot.categories.map((cat) => [cat.id, cat]));
  rootIdByCategoryId = new Map();

  for (const cat of snapshot.categories) {
    let cursor: ApiCategory | undefined = cat;
    let guard = 0;
    while (cursor && cursor.parent_id !== null && guard < 16) {
      cursor = categoryById.get(cursor.parent_id);
      guard += 1;
    }
    if (cursor) {
      rootIdByCategoryId.set(cat.id, cursor.id);
    }
  }
}

function renderSkeletonGrid(count = 6): void {
  const grid = getById('productsGrid');
  grid.hidden = false;
  grid.setAttribute('aria-busy', 'true');
  getById('emptyState').hidden = true;
  getById('errorState').hidden = true;
  getById('resultsCount').textContent = 'Cargando catálogo…';

  grid.innerHTML = Array.from({ length: count })
    .map(
      () => `
        <article class="product-card skeleton-card" aria-hidden="true">
          <div class="product-stage">
            <span class="skeleton-box skeleton-img"></span>
          </div>
          <div class="product-info">
            <span class="skeleton-line w-55"></span>
            <span class="skeleton-line h-lg w-95"></span>
            <span class="skeleton-line w-100"></span>
            <span class="skeleton-line w-80"></span>
            <span class="skeleton-line h-btn w-100"></span>
          </div>
        </article>
      `,
    )
    .join('');
}

function selectCategory(id: number | null): void {
  state.selectedCategoryId = id;
  state.legacyCategory = null;
  state.tagIds.clear();
  const applicable = scopedFilters(snapshot, id);
  for (const [key, ids] of state.facets) {
    if (!applicable.some(group => group.key === key) ||
        !snapshot.products.some(p => matchesCategory(p) && p.tagIds.some(tag => ids.has(tag)))) {
      state.facets.delete(key);
    }
  }
}

function renderHeroQuickCats(): void {
  const wrap = getById('heroQuickCats');
  const total = snapshot.products.length;
  const activeRootId =
    state.selectedCategoryId !== null
      ? (rootIdByCategoryId.get(state.selectedCategoryId) ?? null)
      : null;
  const isExactRoot =
    state.selectedCategoryId !== null && state.selectedCategoryId === activeRootId;

  const buttons = [
    `<a href="/catalogo" class="hero-cat-btn ${state.selectedCategoryId === null ? 'active' : ''}" data-hero-cat-id="all">Todos (${total})</a>`,
    ...snapshot.categoryTree.map((root) => {
      const label = HERO_SHORT_LABELS[root.slug] ?? root.name;
      const active = isExactRoot && state.selectedCategoryId === root.id;
      return `<a href="${catalogPath(root)}" class="hero-cat-btn ${active ? 'active' : ''}" data-hero-cat-id="${root.id}">${escapeHtml(label)} (${root.count})</a>`;
    }),
  ];

  wrap.innerHTML = buttons.join('');

  queryAll<HTMLAnchorElement>('[data-hero-cat-id]', wrap).forEach((btn) => {
    btn.addEventListener('click', event => {
      if (!plainClick(event)) return;
      event.preventDefault();
      const val = btn.dataset.heroCatId;
      selectCategory(val === 'all' || !val ? null : Number(val));
      refreshAll();
    });
  });
}

function renderCatTree(): void {
  const container = getById('catTree');
  const selected = state.selectedCategoryId;
  function branch(nodes: CatalogCategoryNode[], depth: number): string {
    return nodes.map(node => {
      // A family with a single visible type already shows all its products.
      const singleType = depth === 1 && node.children.length === 1 && node.children[0]?.count === node.count;
      const active = node.id === selected || (singleType && node.children[0]?.id === selected);
      const open = depth === 0 || (selected !== null && snapshot.categoryDescendants.get(node.id)?.has(selected));
      const family = depth > 0 && node.children.length > 0 && !singleType;
      const link = `<a href="${catalogPath(node)}" class="${depth ? 'subcat-btn' : 'cat-radio'}${active ? ' active' : ''}${family ? ' family-btn' : ''}"
        data-cat-id="${node.id}" ${family ? 'aria-expanded="' + !!open + '"' : ''}
        ${active ? 'aria-current="true"' : ''}>
          <span>${escapeHtml(node.name)}</span><span class="cnt">${node.count}</span>
        </a>`;
      if (!open || !node.children.length || singleType) return link;
      return link + `<div class="subcat-list">
        ${family ? `<a href="${catalogPath(node)}" class="subcat-btn view-all" data-cat-id="${node.id}">Ver todos</a>` : ''}
        ${branch(node.children, depth + 1)}
      </div>`;
    }).join('');
  }
  container.innerHTML = `
    <a href="/catalogo" class="cat-radio ${selected === null && !state.legacyCategory ? 'active' : ''}" data-cat-id="all">
      <span>Todos los instrumentos</span><span class="cnt">${snapshot.products.length}</span>
    </a>
    ${branch(snapshot.categoryTree, 0)}`;

  queryAll<HTMLAnchorElement>('[data-cat-id]', container).forEach(btn => {
    btn.addEventListener('click', event => {
      if (!plainClick(event)) return;
      event.preventDefault();
      const val = btn.dataset.catId;
      selectCategory(val === 'all' || !val ? null : Number(val));
      refreshAll();
      if (btn.classList.contains('family-btn')) {
        container.querySelector<HTMLAnchorElement>(`[data-cat-id="${val}"]`)?.focus({ preventScroll: true });
      } else if (isSubcategorySelected()) {
        closeFilterMobile();
        focusResults('resultsCount');
      }
    });
  });
}

function matchesCategory(product: CatalogProduct): boolean {
  const archived = state.legacyCategory?.legacyIds;
  if (archived && (product.legacyId === null || !archived.includes(product.legacyId))) {
    return false;
  }
  const id = state.selectedCategoryId;
  if (id === null) return true;
  const allowed = snapshot.categoryDescendants.get(id);
  return product.categoryIds.some((category) => category === id || allowed?.has(category));
}

function isSubcategorySelected(): boolean {
  return state.selectedCategoryId !== null &&
    categoryById.get(state.selectedCategoryId)?.parent_id != null;
}

function renderTags(): void {
  const block = getById('tagFilterBlock');
  const list = getById('tagList');
  block.hidden = true;
  list.replaceChildren();
  if (!isSubcategorySelected()) return;

  const family = snapshot.products.filter(matchesCategory);
  const counts = new Map<number, number>();
  for (const product of family) {
    for (const id of product.tagIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const tags = snapshot.tags.filter((tag) => counts.has(tag.id) || state.tagIds.has(tag.id));
  if (!tags.length) return;

  block.hidden = false;
  const pills = [{ id: null, name: 'Todas' }, ...tags];
  list.innerHTML = pills.map(({ id, name }) => `
    <button type="button" class="tag-pill" data-tag-id="${id ?? 'all'}"
      aria-pressed="${id === null ? state.tagIds.size === 0 : state.tagIds.has(id)}">
      ${escapeHtml(name)} <span>${id === null ? family.length : counts.get(id) ?? 0}</span>
    </button>
  `).join('');

  const buttons = queryAll<HTMLButtonElement>('[data-tag-id]', list);
  buttons.forEach((button) => {
    button.addEventListener('click', () => {
      const value = button.dataset.tagId;
      const id = Number(value);
      if (value === 'all') state.tagIds.clear();
      else if (state.tagIds.has(id)) state.tagIds.delete(id);
      else state.tagIds.add(id);
      for (const pill of buttons) {
        const key = pill.dataset.tagId;
        const pressed = key === 'all' ? state.tagIds.size === 0 : state.tagIds.has(Number(key));
        pill.setAttribute('aria-pressed', String(pressed));
      }
      renderProducts();
    });
  });
}

function filteredExcept(skip?: string): CatalogProduct[] {
  const query = normalizeKey(state.q);
  const nested = hasFamilies(snapshot.categories);
  const oldTags = snapshot.tags.filter(t => state.tagIds.has(t.id));
  return snapshot.products.filter(p => {
    if (!matchesCategory(p) || (query && !p.searchText.includes(query))) return false;
    if (state.tagIds.size && !oldTags.some(t => {
      const archived = nested && Object.hasOwn(legacyTagOverrides, t.slug) ? legacyTagOverrides[t.slug] : undefined;
      if (p.legacyId && archived?.exclude.includes(p.legacyId)) return false;
      return p.tagIds.includes(t.id) || archived?.include.includes(p.legacyId ?? -1);
    })) return false;
    if (skip !== 'brand' && state.brandIds.size && (p.brandId === null || !state.brandIds.has(p.brandId))) return false;
    if (skip !== 'industry' && state.industryIds.size && !p.industryIds.some(id => state.industryIds.has(id))) return false;
    for (const [key, ids] of state.facets) {
      if (key !== skip && ids.size && !p.tagIds.some(id => ids.has(id))) return false;
    }
    return true;
  });
}

function renderFacets(): void {
  const block = getById('tagFilterBlock');
  const list = getById('tagList');
  const groups = scopedFilters(snapshot, state.selectedCategoryId);
  getById('tagHeading').hidden = true;
  list.removeAttribute('role');
  list.removeAttribute('aria-labelledby');
  list.innerHTML = groups.map(group => {
    const pool = filteredExcept(group.key);
    const buttons = group.options.map(option => {
      const count = pool.filter(p => p.tagIds.includes(option.id)).length;
      const active = state.facets.get(group.key)?.has(option.id) ?? false;
      if (!active && (!count || count === pool.length)) return '';
      return `<button type="button" class="tag-pill" aria-pressed="${active}" data-facet="${group.key}" data-option="${option.id}">
        ${escapeHtml(option.label)} <span>${count}</span></button>`;
    }).join('');
    return buttons ? `<div role="group" aria-label="${escapeHtml(group.label)}" class="facet-group">
      <h2 class="filter-label">${escapeHtml(group.label)}</h2><div class="tag-list">${buttons}</div>
    </div>` : '';
  }).join('');
  block.hidden = !list.childElementCount;
  queryAll<HTMLButtonElement>('[data-facet]', list).forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.facet!;
      const id = Number(btn.dataset.option);
      const ids = state.facets.get(key) ?? new Set<number>();
      if (!ids.delete(id)) {
        if (key === 'lectura') ids.clear();
        ids.add(id);
      }
      if (ids.size) state.facets.set(key, ids);
      else state.facets.delete(key);
      renderProducts();
      list.querySelector<HTMLButtonElement>(`[data-option="${id}"]`)?.focus({ preventScroll: true });
    });
  });
}

function renderChecklists(): void {
  function checklist(key: 'brand' | 'industry', items: { id: number; name: string }[], ids: Set<number>) {
    const list = getById(key + 'List');
    const v1 = hasFamilies(snapshot.categories);
    const pool = v1 ? filteredExcept(key) : snapshot.products;
    list.innerHTML = items.map(item => {
      const count = pool.filter(p => key === 'brand' ? p.brandId === item.id : p.industryIds.includes(item.id)).length;
      const checked = ids.has(item.id);
      if (v1 && !checked && (!count || count === pool.length)) return '';
      return `<label class="check-item"><span class="check-item-left">
        <input type="checkbox" autocomplete="off" value="${item.id}" ${checked ? 'checked' : ''} />
        <span>${escapeHtml(item.name)}</span></span><span class="cnt">${count}</span></label>`;
    }).join('');
    getById(key + 'FilterBlock').hidden = !list.childElementCount;
    queryAll<HTMLInputElement>('input', list).forEach(input => {
      input.addEventListener('change', () => {
        const id = Number(input.value);
        if (input.checked) ids.add(id);
        else ids.delete(id);
        renderProducts();
        list.querySelector<HTMLInputElement>(`[value="${id}"]`)?.focus({ preventScroll: true });
      });
    });
  }
  checklist('brand', snapshot.brands, state.brandIds);
  checklist('industry', snapshot.industries, state.industryIds);
}

function getFilteredProducts(): CatalogProduct[] {
  const list = filteredExcept();

  if (state.sort === 'brand') {
    list.sort((a, b) => {
      if (!a.brandName && !b.brandName) return a.name.localeCompare(b.name, 'es');
      if (!a.brandName) return 1;
      if (!b.brandName) return -1;
      return (
        a.brandName.localeCompare(b.brandName, 'es') ||
        a.name.localeCompare(b.name, 'es')
      );
    });
  } else if (state.sort === 'sku') {
    list.sort((a, b) => {
      if (!a.sku && !b.sku) return a.name.localeCompare(b.name, 'es');
      if (!a.sku) return 1;
      if (!b.sku) return -1;
      return a.sku.localeCompare(b.sku, 'es');
    });
  } else if (state.sort === 'name') {
    list.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  return list;
}

function renderChips(): void {
  interface ChipItem {
    label: string;
    clear: () => void;
  }

  const chips: ChipItem[] = [];

  if (state.selectedCategoryId !== null) {
    const selectedCat = categoryById.get(state.selectedCategoryId);
    if (selectedCat) {
      chips.push({
        label: selectedCat.name,
        clear: () => {
          selectCategory(null);
        },
      });
    }
  }

  if (state.legacyCategory) {
    chips.push({
      label: state.legacyCategory.name,
      clear: () => { state.legacyCategory = null; },
    });
  }
  // Standalone tag links still need removable chips when the pill group is hidden.
  for (const tag of snapshot.tags) {
    if ((hasFamilies(snapshot.categories) || !isSubcategorySelected()) && state.tagIds.has(tag.id)) {
      chips.push({ label: tag.name, clear: () => state.tagIds.delete(tag.id) });
    }
  }
  for (const group of scopedFilters(snapshot, state.selectedCategoryId)) {
    const ids = state.facets.get(group.key);
    for (const option of group.options) {
      if (ids?.has(option.id)) chips.push({ label: option.label, clear: () => ids.delete(option.id) });
    }
  }
  for (const brandId of state.brandIds) {
    const brand = snapshot.brands.find((b) => b.id === brandId);
    if (brand) {
      chips.push({
        label: brand.name,
        clear: () => state.brandIds.delete(brandId),
      });
    }
  }

  for (const industryId of state.industryIds) {
    const industry = snapshot.industries.find((i) => i.id === industryId);
    if (industry) {
      chips.push({
        label: industry.name,
        clear: () => state.industryIds.delete(industryId),
      });
    }
  }

  if (state.q.trim()) {
    chips.push({
      label: `"${state.q.trim()}"`,
      clear: () => {
        state.q = '';
      },
    });
  }

  const wrap = getById('activeChips');
  if (chips.length === 0) {
    wrap.classList.remove('show');
    wrap.innerHTML = '';
    return;
  }

  wrap.classList.add('show');
  wrap.innerHTML =
    chips
      .map(
        (chip, idx) =>
          `<span class="chip">${escapeHtml(chip.label)}<button type="button" data-chip-idx="${idx}" aria-label="Quitar filtro">×</button></span>`,
      )
      .join('') +
    `<button type="button" class="chip-clear-all" id="chipsClearAll">Limpiar todos</button>`;

  queryAll<HTMLButtonElement>('[data-chip-idx]', wrap).forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.chipIdx);
      chips[idx]?.clear();
      refreshAll();
    });
  });

  getById<HTMLButtonElement>('chipsClearAll').addEventListener('click', resetAll);
}

function renderProductCard(product: CatalogProduct): string {
  const pillHtml = product.primaryCategoryLabel
    ? `<span class="cat-pill-tag">${escapeHtml(product.primaryCategoryLabel)}</span>`
    : '';

  const cover = product.images[0];
  const imgHtml = cover
    ? `<img src="${escapeHtml(catalogCardUrl(cover.url, CATALOG_IMAGE_BASE_URL))}" data-original="${escapeHtml(cover.url)}" alt="${escapeHtml(cover.alt)}" loading="lazy" />`
    : `<span class="product-img-fallback">Sin imagen</span>`;

  const codeRowParts: string[] = [];
  if (product.sku) {
    codeRowParts.push(`<span>${escapeHtml(product.sku)}</span>`);
  }
  if (product.brandName) {
    codeRowParts.push(`<span class="brand-tag">${escapeHtml(product.brandName)}</span>`);
  }
  const codeRowHtml =
    codeRowParts.length > 0
      ? `<div class="product-code">${codeRowParts.join('')}</div>`
      : '';

  const descHtml = product.descriptionHtml
    ? `<div class="product-spec">${product.descriptionHtml}</div>`
    : '';

  const industryTagsHtml =
    product.industryIds.length > 0
      ? `
        <div class="industry-tags">
          ${product.industryIds
            .slice(0, 3)
            .map((indId, index) => {
              const name = product.industryNames[index] ?? '';
              return `<button type="button" class="ind-tag" data-ind-id="${indId}">${escapeHtml(name)}</button>`;
            })
            .join('')}
        </div>
      `
      : '';

  return `
    <article class="product-card">
      <a id="product-photo-${product.id}" href="${productPath(product)}" class="product-stage" data-quote-id="${product.id}">
        <span class="product-stage-label">Ver ficha de ${escapeHtml(product.name)}</span>
        ${pillHtml}
        ${imgHtml}
      </a>
      <div class="product-info">
        ${codeRowHtml}
        <h3 class="product-name"><a id="product-name-${product.id}" href="${productPath(product)}" data-quote-id="${product.id}">${escapeHtml(product.name)}</a></h3>
        ${descHtml}
        ${industryTagsHtml}
        <div class="product-footer">
          <a id="product-quote-${product.id}" href="${productPath(product)}" class="quote-trigger" data-quote-id="${product.id}">Ver ficha y cotizar →</a>
        </div>
      </div>
    </article>
  `;
}

function focusResults(id: 'resultsCount' | 'productsGrid'): void {
  const results = getById(id);
  results.focus({ preventScroll: true });
  results.scrollIntoView({ block: 'start', behavior: 'instant' });
}

function renderPagination(page: number, pages: number): void {
  const shortcuts = getById('pageShortcuts');
  const nav = getById('pagination');
  shortcuts.hidden = nav.hidden = pages <= 1;
  if (pages <= 1) {
    nav.replaceChildren();
    return;
  }

  const href = (n: number) => {
    const url = catalogUrl(new URL(location.href), snapshot, state, n);
    return url.pathname + url.search + url.hash;
  };
  function shortcut(id: string, n: number) {
    const link = getById<HTMLAnchorElement>(id);
    link.dataset.page = String(n);
    if (n < 1 || n > pages) {
      link.removeAttribute('href');
      link.setAttribute('aria-disabled', 'true');
    } else {
      link.href = href(n);
      link.removeAttribute('aria-disabled');
    }
    return link.cloneNode(true) as HTMLAnchorElement;
  }
  nav.innerHTML = pageLinks(page, pages, href);
  const before = shortcut('previousPage', page - 1);
  const after = shortcut('nextPage', page + 1);
  before.removeAttribute('id');
  after.removeAttribute('id');
  nav.prepend(before);
  nav.append(after);
}

type HistoryMode = 'push' | 'restore' | 'search';

function syncUrl(page: number, mode: HistoryMode): void {
  if (!catalogReady) return;
  const url = catalogUrl(new URL(window.location.href), snapshot, state, page);
  const replace = mode === 'restore' || (mode === 'search' && editingSearch);
  editingSearch = mode === 'search';
  renderedRoute = url.pathname + url.search;
  updatePresentation(url, page);
  if (url.href === window.location.href) return;
  if (replace) history.replaceState(history.state, '', url);
  else pushEntry(url);
}

// UI changes start at page one unless a page button or a history entry requests another page.
function renderProducts(requestedPage = 1, mode: HistoryMode = 'push'): void {
  renderChecklists();
  if (hasFamilies(snapshot.categories)) renderFacets();
  const list = getFilteredProducts();
  const pages = Math.ceil(list.length / PRODUCTS_PER_PAGE);
  const page = Math.max(1, Math.min(requestedPage, pages));
  const start = (page - 1) * PRODUCTS_PER_PAGE;
  const visible = list.slice(start, start + PRODUCTS_PER_PAGE);
  getById('resultsCount').innerHTML = resultsCount(list.length, start);
  syncUrl(page, mode);
  renderPagination(page, pages);
  renderChips();

  const grid = getById('productsGrid');
  const emptyState = getById('emptyState');
  getById('errorState').hidden = true;
  grid.setAttribute('aria-busy', 'false');

  if (list.length === 0) {
    grid.innerHTML = '';
    grid.hidden = true;
    emptyState.hidden = false;
    return;
  }

  grid.hidden = false;
  emptyState.hidden = true;
  grid.innerHTML = visible.map(renderProductCard).join('');

  queryAll<HTMLImageElement>('.product-stage img', grid).forEach((img) => {
    img.addEventListener('error', () => {
      const original = img.dataset.original;
      if (original && img.src !== original) {
        delete img.dataset.original;
        img.src = original;
        return;
      }
      const stage = img.parentElement;
      if (!stage) return;
      img.remove();
      const fallback = document.createElement('span');
      fallback.className = 'product-img-fallback';
      fallback.textContent = 'Sin imagen';
      stage.appendChild(fallback);
    });
  });

  queryAll<HTMLButtonElement>('[data-ind-id]', grid).forEach((btn) => {
    btn.addEventListener('click', () => {
      const indId = Number(btn.dataset.indId);
      if (Number.isNaN(indId)) return;
      state.industryIds.clear();
      state.industryIds.add(indId);
      refreshAll();
    });
  });
}

function resetAll(): void {
  state = defaultFilters();
  refreshAll();
}

function refreshAll(page = 1, mode: HistoryMode = 'push'): void {
  getById<HTMLInputElement>('searchInput').value = state.q;
  getById<HTMLSelectElement>('sortSelect').value = state.sort;
  renderHeroQuickCats();
  renderCatTree();
  if (!hasFamilies(snapshot.categories)) renderTags();
  renderProducts(page, mode);
}

function restoreFromUrl(): void {
  const params = new URLSearchParams(location.search);
  const path = location.pathname.replace(/\/$/, '');
  if (path.startsWith('/catalogo/')) {
    const category = snapshot.categories.find(c => catalogPath(c) === path);
    if (!category) {
      showErrorState(new Error('Categoría no encontrada.'));
      renderedRoute = undefined;
      return;
    }
    params.set('cat', category.slug);
  }
  const { filters, page, product } = readCatalogUrl(params, snapshot);
  state = filters;
  if (product) {
    location.replace(productPath(product));
    return;
  }
  refreshAll(page, 'restore');
}

function showErrorState(error: unknown): void {
  const grid = getById('productsGrid');
  grid.innerHTML = '';
  grid.hidden = true;
  grid.setAttribute('aria-busy', 'false');
  getById('emptyState').hidden = true;
  getById('resultsCount').textContent = 'Error al cargar el catálogo';
  getById('errorStateMessage').textContent =
    error instanceof Error && error.message
      ? `${error.message} Verificá tu conexión e intentá nuevamente.`
      : 'Ocurrió un problema al consultar el servidor de productos. Intentá nuevamente.';
  getById('errorState').hidden = false;
}

async function loadCatalog(): Promise<void> {
  if (!catalogReady && !getById('productsGrid').childElementCount) renderSkeletonGrid();

  try {
    const next = await fetchLiveCatalog();
    if (document.body.dataset.page !== 'catalog') return;
    if (snapshot !== next) {
      snapshot = next;
      rebuildCategoryLookups();
      catalogReady = true;
      for (const id of ['searchInput', 'sortSelect', 'resetAllBtn']) getById(id).removeAttribute('disabled');
      renderedRoute = undefined;
    }
    if (renderedRoute !== location.pathname + location.search) restoreFromUrl();
    else updatePresentation(new URL(location.href), Number(new URLSearchParams(location.search).get('page') ?? 1));
  } catch (error) {
    if (document.body.dataset.page !== 'catalog') return;
    console.error('Error loading live catalog:', error);
    // The rendered page is still usable when the interactive catalog fails.
    if (!catalogReady && document.querySelector('#productsGrid .product-card:not(.skeleton-card)')) {
      const alert = getById('errorState');
      alert.querySelector('h3')!.textContent = 'No pudimos cargar los filtros';
      getById('errorStateMessage').textContent = 'Podés seguir navegando por los productos y las categorías.';
      alert.hidden = false;
    } else {
      showErrorState(error);
    }
  }
}

function closeFilterMobile(): void {
  getById('filterRail').classList.remove('mobile-open');
  getById('openFilterMobile').setAttribute('aria-expanded', 'false');
}

function wireEvents(): void {
  // Leave server-rendered links to the browser until local navigation can take over.
  getById('catalogView').addEventListener('click', event => {
    if (!catalogReady && event.target instanceof Element && event.target.closest('a[href]')) {
      event.stopPropagation();
    }
  });
  for (const id of ['pagination', 'pageShortcuts']) {
    getById(id).addEventListener('click', (event) => {
      if (!catalogReady || !(event.target instanceof HTMLAnchorElement) || !event.target.dataset.page || !plainClick(event)) return;
      event.preventDefault();
      if (!event.target.hasAttribute('href')) return;
      if (event.target.hasAttribute('aria-current')) return;
      renderProducts(Number(event.target.dataset.page));
      if (id === 'pagination') {
        focusResults('productsGrid');
      } else if (!event.target.hasAttribute('href')) {
        getById('resultsCount').focus({ preventScroll: true });
      }
    });
  }

  const searchInput = getById<HTMLInputElement>('searchInput');
  const sortSelect = getById<HTMLSelectElement>('sortSelect');

  // Group a continuous search edit into one Back step.
  searchInput.addEventListener('input', () => {
    state.q = searchInput.value;
    renderProducts(1, 'search');
  });
  searchInput.addEventListener('blur', () => { editingSearch = false; });
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') editingSearch = false;
  });

  sortSelect.addEventListener('change', () => {
    state.sort = sortSelect.value as CatalogSort;
    renderProducts();
  });

  getById('resetAllBtn').addEventListener('click', resetAll);
  getById('emptyResetBtn').addEventListener('click', resetAll);
  getById('retryLoadBtn').addEventListener('click', () => {
    void loadCatalog();
  });

  const filterRail = getById('filterRail');
  const openFilterBtn = getById<HTMLButtonElement>('openFilterMobile');

  openFilterBtn.addEventListener('click', () => {
    filterRail.classList.add('mobile-open');
    openFilterBtn.setAttribute('aria-expanded', 'true');
  });
  getById('closeFilterMobile').addEventListener('click', closeFilterMobile);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeFilterMobile();
    }
  });
}

let initialized = false;
let renderedRoute: string | undefined;

export function showCatalog() {
  if (!initialized) {
    wireEvents();
    initialized = true;
  }
  closeFilterMobile();
  return loadCatalog();
}
