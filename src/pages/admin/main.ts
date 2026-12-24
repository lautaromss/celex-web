import '../../styles/admin.css';
import { catalogApi } from '../../api/catalogApi';
import { productGallery } from './productGallery';
import { setupCataloguePdf } from './cataloguePdf';
import { startSession } from './session';
import { ApiError } from '../../api/client';
import { extractPlainText } from '../../utils/sanitize';
import type { CatalogData, CategoryId, Product, Subcategory } from '../../types/catalog';
import { escapeHtml, getById, queryAll } from '../../utils/dom';

type AdminView = 'products' | 'subcategories' | 'industries' | 'pdf';

interface AdminFilters {
  q: string;
  status: string;
  cat: '' | CategoryId;
  brand: string;
  ind: string;
}

interface AdminUIState {
  view: AdminView;
  editingProductId: number | null;
  editingSubcatId: string | null;
  editingIndustryId: string | null;
  draftCategory: CategoryId;
  draftSubcats: Set<string>;
  draftIndustries: Set<string>;
  filters: AdminFilters;
}

const VIEW_META: Record<AdminView, { kicker: string; title: string }> = {
  products: { kicker: '01 / Catálogo · Productos', title: 'Gestión de Productos' },
  subcategories: { kicker: '02 / Taxonomía · Subcategorías', title: 'Gestión de Subcategorías' },
  pdf: { kicker: '04 / Catálogo · Publicación', title: 'Catálogo PDF' },
  industries: { kicker: '03 / Taxonomía · Industrias', title: 'Gestión de Industrias' },
};

let db: CatalogData;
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
  editingProductId: null,
  editingSubcatId: null,
  editingIndustryId: null,
  draftCategory: 'medicion',
  draftSubcats: new Set<string>(),
  draftIndustries: new Set<string>(),
  filters: { q: '', status: '', cat: '', brand: '', ind: '' },
};

let toastTimer: number | undefined;

function showToast(title: string, msg: string): void {
  const toast = getById('toast');
  toast.innerHTML = `<strong>${escapeHtml(title)}</strong>${escapeHtml(msg)}`;
  toast.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('show'), 3200);
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.status === 409)
      return 'Ya existe un registro con ese identificador o tiene relaciones pendientes.';
    if (error.status === 400) return 'Revisá los campos, la longitud del texto y las URL.';
    if (error.status === 403) return 'No tenés permiso para realizar esta acción.';
    return fallback;
  }
  return error instanceof Error && error.message ? error.message : fallback;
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
  const fBrand = getById<HTMLSelectElement>('fBrand');
  const prevBrand = fBrand.value;
  fBrand.innerHTML =
    `<option value="">Todas las marcas</option>` +
    db.brands
      .map((brand) => `<option value="${brand.id}">${escapeHtml(brand.name)}</option>`)
      .join('');
  fBrand.value = prevBrand;

  const fInd = getById<HTMLSelectElement>('fIndustry');
  const prevInd = fInd.value;
  fInd.innerHTML =
    `<option value="">Todas las industrias</option>` +
    db.industries
      .map((ind) => `<option value="${escapeHtml(ind.id)}">${escapeHtml(ind.name)}</option>`)
      .join('');
  fInd.value = db.industries.some((ind) => ind.id === prevInd) ? prevInd : '';
  ui.filters.ind = fInd.value;

  getById<HTMLSelectElement>('pBrand').innerHTML =
    '<option value="">Sin marca</option>' +
    db.brands
      .map((brand) => `<option value="${brand.id}">${escapeHtml(brand.name)}</option>`)
      .join('');
}

function renderSummary(): void {
  const drafts = db.products.filter((p) => !p.published).length;
  const medS = db.subcategories.filter((s) => s.category === 'medicion').length;
  const optS = db.subcategories.filter((s) => s.category === 'optica').length;

  getById('navCountProducts').textContent = String(db.products.length);
  getById('navCountSubcats').textContent = String(db.subcategories.length);
  getById('navCountIndustries').textContent = String(db.industries.length);

  getById('kpiBrands').textContent = String(db.brands.length);
  getById('kpiTotal').textContent = String(db.products.length);
  getById('kpiSplit').textContent =
    `${db.products.length - drafts} publicados · ${drafts} borradores`;
  getById('kpiSubcats').textContent = String(db.subcategories.length);
  getById('kpiSubSplit').textContent = `${medS} Medición · ${optS} Óptica`;
  getById('kpiIndustries').textContent = String(db.industries.length);
}

function getFilteredProducts(): Product[] {
  const query = ui.filters.q.trim().toLowerCase();
  return db.products.filter((product) => {
    if (ui.filters.status && ui.filters.status !== (product.published ? 'published' : 'draft'))
      return false;
    if (ui.filters.cat && product.category !== ui.filters.cat) return false;
    if (ui.filters.brand && product.brand !== ui.filters.brand) return false;
    if (ui.filters.ind && !product.industries.includes(ui.filters.ind)) return false;
    if (query) {
      const hay =
        `${product.sku} ${product.name} ${product.description} ${product.characteristics} ${label(db.brands, product.brand)} ${product.subcategories.map((id) => label(db.subcategories, id)).join(' ')}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

function renderProducts(): void {
  const list = getFilteredProducts();
  getById('emptyProducts').hidden = list.length > 0;

  getById('productsTableBody').innerHTML = list
    .map(
      (p) => `
      <tr>
        <td>
          <div class="prod-cell-main">
            <div class="prod-thumb">
              ${p.image ? `<img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" loading="lazy" />` : `<span style="font-size:10px;color:var(--ink-light);">N/A</span>`}
            </div>
            <div style="min-width:0;">
              <div class="prod-sku">${p.published ? '' : '<span class="draft-label">Borrador</span> '}${escapeHtml(p.sku)}</div>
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
            ${p.subcategories.map((s) => `<span class="mini-tag">${escapeHtml(label(db.subcategories, s))}</span>`).join('') || '<span class="mini-tag">Sin subcategoría</span>'}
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
            <button type="button" class="btn btn-outline btn-sm" data-edit-prod="${p.id}">Editar</button>
            <button type="button" class="btn btn-danger-outline btn-sm" data-del-prod="${p.id}">Eliminar</button>
          </div>
        </td>
      </tr>
    `,
    )
    .join('');

  getById('mobileProductsList').innerHTML = list.length
    ? list
        .map(
          (p) => `
        <article class="m-prod-card">
          <div class="m-prod-top">
            <div class="prod-thumb">${p.image ? `<img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" loading="lazy" />` : ''}</div>
            <div style="min-width:0;flex:1;">
              <div class="prod-sku">${p.published ? '' : '<span class="draft-label">Borrador</span> '}${escapeHtml(p.sku)} · ${escapeHtml(label(db.brands, p.brand) || 'Sin marca')}</div>
              <div class="prod-name">${escapeHtml(p.name)}</div>
              <span class="cat-badge ${p.category}" style="margin-top:4px;">${categoryLabel(p)}</span>
            </div>
          </div>
          <div class="prod-desc-short">${escapeHtml(previews.get(p.id)?.description)}</div>
          <div class="tag-list">${p.subcategories.map((s) => `<span class="mini-tag">${escapeHtml(label(db.subcategories, s))}</span>`).join('')}</div>
          <div class="m-prod-actions">
            <button type="button" class="btn btn-outline btn-sm" data-edit-prod="${p.id}">Editar</button>
            <button type="button" class="btn btn-danger-outline btn-sm" data-del-prod="${p.id}">Eliminar</button>
          </div>
        </article>
      `,
        )
        .join('')
    : `<div class="empty-banner" style="background:#fff;border:1px solid var(--rule);"><h3>Sin productos</h3><p>Limpiá los filtros o creá uno nuevo.</p></div>`;

  queryAll<HTMLButtonElement>('[data-edit-prod]').forEach((btn) =>
    btn.addEventListener('click', () => openProductDrawer(Number(btn.dataset.editProd))),
  );
  queryAll<HTMLButtonElement>('[data-del-prod]').forEach((btn) =>
    btn.addEventListener('click', () => void deleteProduct(Number(btn.dataset.delProd))),
  );
}

async function deleteProduct(id: number): Promise<void> {
  const product = db.products.find((item) => item.id === id);
  if (!product) return;
  if (!window.confirm(`¿Eliminar el producto "${product.sku} — ${product.name}" del catálogo?`)) {
    return;
  }

  try {
    await catalogApi.deleteProduct(id);
    await reloadCatalog();
    showToast('Producto eliminado', `${product.sku} fue removido del catálogo.`);
  } catch (error) {
    showToast('Error al eliminar', getErrorMessage(error, 'No se pudo eliminar el producto.'));
  }
}

function renderSubcategories(): void {
  const med = db.subcategories.filter((s) => s.category === 'medicion');
  const opt = db.subcategories.filter((s) => s.category === 'optica');
  getById('subCountMedicion').textContent = `${med.length} subcategorías`;
  getById('subCountOptica').textContent = `${opt.length} subcategorías`;

  const renderList = (items: Subcategory[], containerId: string): void => {
    const container = getById(containerId);
    if (items.length === 0) {
      container.innerHTML = `<div class="tax-row" style="color:var(--ink-light);">Sin subcategorías en esta categoría.</div>`;
      return;
    }

    container.innerHTML = items
      .map((sc, idx) => {
        const count = db.products.filter(
          (p) => p.category === sc.category && p.subcategories.includes(sc.id),
        ).length;

        if (ui.editingSubcatId === sc.id) {
          return `
            <div class="tax-row">
              <div class="inline-edit-wrap">
                <input type="text" class="field-input" id="editSubName" value="${escapeHtml(sc.name)}" />
                <select class="field-select" id="editSubCat">
                  <option value="medicion" ${sc.category === 'medicion' ? 'selected' : ''}>Medición</option>
                  <option value="optica" ${sc.category === 'optica' ? 'selected' : ''}>Óptica</option>
                </select>
              </div>
              <div class="row-actions">
                <button type="button" class="btn btn-primary btn-sm" data-save-sub="${escapeHtml(sc.id)}">Guardar</button>
                <button type="button" class="btn btn-outline btn-sm" id="cancelEditSub">Cancelar</button>
              </div>
            </div>
          `;
        }

        return `
          <div class="tax-row">
            <div class="tax-row-info">
              <span class="tax-idx">${String(idx + 1).padStart(2, '0')}</span>
              <span class="tax-name">${escapeHtml(sc.name)}</span>
              <span class="tax-usage">${count} ${count === 1 ? 'prod.' : 'prods.'}</span>
            </div>
            <div class="row-actions">
              <button type="button" class="btn btn-outline btn-sm" data-edit-sub="${escapeHtml(sc.id)}">Editar</button>
              <button type="button" class="btn btn-danger-outline btn-sm" data-del-sub="${escapeHtml(sc.id)}">Eliminar</button>
            </div>
          </div>
        `;
      })
      .join('');
  };

  renderList(med, 'subcatListMedicion');
  renderList(opt, 'subcatListOptica');

  queryAll<HTMLButtonElement>('[data-edit-sub]').forEach((btn) =>
    btn.addEventListener('click', () => {
      ui.editingSubcatId = btn.dataset.editSub ?? null;
      renderSubcategories();
      document.getElementById('editSubName')?.focus();
    }),
  );

  document.getElementById('cancelEditSub')?.addEventListener('click', () => {
    ui.editingSubcatId = null;
    renderSubcategories();
  });

  queryAll<HTMLButtonElement>('[data-save-sub]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const id = btn.dataset.saveSub;
      const newName = getById<HTMLInputElement>('editSubName').value.trim();
      const newCat = getById<HTMLSelectElement>('editSubCat').value as CategoryId;
      if (!id || !newName) return;

      try {
        await catalogApi.updateSubcategory(id, newName, db.roots[newCat]);
        ui.editingSubcatId = null;
        await reloadCatalog();
        showToast(
          'Subcategoría actualizada',
          `"${newName}" se guardó y actualizó en los productos asociados.`,
        );
      } catch (error) {
        showToast(
          'No se pudo actualizar',
          getErrorMessage(error, 'Error al actualizar la subcategoría.'),
        );
      }
    }),
  );

  queryAll<HTMLButtonElement>('[data-del-sub]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const id = btn.dataset.delSub;
      const sc = db.subcategories.find((item) => item.id === id);
      if (!sc) return;
      if (
        !window.confirm(
          `¿Eliminar la subcategoría "${sc.name}"? Primero debés desvincularla de todos los productos.`,
        )
      ) {
        return;
      }

      try {
        await catalogApi.deleteSubcategory(sc.id);
        await reloadCatalog();
        showToast('Subcategoría eliminada', `"${sc.name}" fue eliminada.`);
      } catch (error) {
        showToast(
          'Error al eliminar',
          getErrorMessage(error, 'No se pudo eliminar la subcategoría.'),
        );
      }
    }),
  );
}

function renderIndustries(): void {
  getById('indTotalBadge').textContent = `${db.industries.length} rubros`;
  getById('industriesManageList').innerHTML = db.industries
    .map((ind, idx) => {
      const count = db.products.filter((p) => p.industries.includes(ind.id)).length;
      if (ui.editingIndustryId === ind.id) {
        return `
          <div class="tax-row">
            <div class="inline-edit-wrap">
              <span class="tax-idx">${String(idx + 1).padStart(2, '0')}</span>
              <input type="text" class="field-input" id="editIndName" value="${escapeHtml(ind.name)}" />
            </div>
            <div class="row-actions">
              <button type="button" class="btn btn-primary btn-sm" data-save-ind="${escapeHtml(ind.id)}">Guardar</button>
              <button type="button" class="btn btn-outline btn-sm" id="cancelEditInd">Cancelar</button>
            </div>
          </div>
        `;
      }

      return `
        <div class="tax-row">
          <div class="tax-row-info">
            <span class="tax-idx">${String(idx + 1).padStart(2, '0')}</span>
            <span class="tax-name">${escapeHtml(ind.name)}</span>
            <span class="tax-usage">${count} ${count === 1 ? 'producto' : 'productos'}</span>
          </div>
          <div class="row-actions">
            <button type="button" class="btn btn-outline btn-sm" data-edit-ind="${escapeHtml(ind.id)}">Editar</button>
            <button type="button" class="btn btn-danger-outline btn-sm" data-del-ind="${escapeHtml(ind.id)}">Eliminar</button>
          </div>
        </div>
      `;
    })
    .join('');

  queryAll<HTMLButtonElement>('[data-edit-ind]').forEach((btn) =>
    btn.addEventListener('click', () => {
      ui.editingIndustryId = btn.dataset.editInd ?? null;
      renderIndustries();
      document.getElementById('editIndName')?.focus();
    }),
  );

  document.getElementById('cancelEditInd')?.addEventListener('click', () => {
    ui.editingIndustryId = null;
    renderIndustries();
  });

  queryAll<HTMLButtonElement>('[data-save-ind]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const id = btn.dataset.saveInd;
      const newName = getById<HTMLInputElement>('editIndName').value.trim();
      if (!id || !newName) return;

      try {
        await catalogApi.updateIndustry(id, { name: newName });
        ui.editingIndustryId = null;
        await reloadCatalog();
        showToast('Industria actualizada', `"${newName}" fue actualizada en todo el catálogo.`);
      } catch (error) {
        showToast(
          'No se pudo actualizar',
          getErrorMessage(error, 'Error al actualizar la industria.'),
        );
      }
    }),
  );

  queryAll<HTMLButtonElement>('[data-del-ind]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const id = btn.dataset.delInd;
      const ind = db.industries.find((item) => item.id === id);
      if (!ind) return;
      if (
        !window.confirm(
          `¿Eliminar la industria "${ind.name}"? Se quitará de los productos asociados.`,
        )
      ) {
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

function openProductDrawer(productId: number | null = null): void {
  ui.editingProductId = productId;
  getById('formError').textContent = '';
  const existing = db.products.find((item) => item.id === productId);
  getById<HTMLInputElement>('pPublished').checked = existing?.published ?? false;
  getById<HTMLInputElement>('pFeatured').checked = existing?.featured ?? false;

  const pName = getById<HTMLInputElement>('pName');
  const pSku = getById<HTMLInputElement>('pSku');
  const pBrand = getById<HTMLSelectElement>('pBrand');
  const pDescription = getById<HTMLTextAreaElement>('pDescription');
  const pCharacteristics = getById<HTMLTextAreaElement>('pCharacteristics');

  if (productId !== null) {
    if (!existing) return;
    const p = existing;
    getById('drawerKicker').textContent = `Editando · ${p.sku}`;
    getById('drawerHeading').textContent = 'Modificar Producto';
    getById('saveProductBtn').textContent = 'Guardar Cambios';
    pName.value = p.name;
    pSku.value = p.sku;
    pBrand.value = p.brand;
    pDescription.value = p.description;
    pCharacteristics.value = p.characteristics || '';
    ui.draftCategory = p.category ?? 'medicion';
    ui.draftSubcats = new Set(p.subcategories);
    ui.draftIndustries = new Set(p.industries);
  } else {
    getById('drawerKicker').textContent = 'Nuevo Producto';
    getById('drawerHeading').textContent = 'Cargar Nuevo Instrumento';
    getById('saveProductBtn').textContent = 'Crear Producto';
    pName.value = '';
    pSku.value = '';
    pBrand.value = '';
    pDescription.value = '';
    pCharacteristics.value = '';
    ui.draftCategory = 'medicion';
    ui.draftSubcats = new Set<string>();
    ui.draftIndustries = new Set<string>();
  }

  productGallery.reset(existing?.source.images ?? []);
  syncCategoryRadioUI();
  renderDrawerSubcategories();
  renderDrawerIndustries();
  getById('productDrawerBackdrop').classList.add('open');
  window.setTimeout(() => pName.focus(), 50);
}

function closeProductDrawer(): void {
  if (getById('productForm').inert) return;
  productGallery.reset([]);
  getById('productDrawerBackdrop').classList.remove('open');
}

const showCataloguePdf = setupCataloguePdf();

function switchView(view: AdminView): void {
  ui.view = view;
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
  getById('adminRail').classList.remove('open');
  getById('openRailBtn').setAttribute('aria-expanded', 'false');
}

function renderAll(): void {
  syncFilterDropdowns();
  renderSummary();
  renderProducts();
  renderSubcategories();
  renderIndustries();
}

function wireEvents(): void {
  queryAll<HTMLButtonElement>('.nav-item').forEach((btn) =>
    btn.addEventListener('click', () => {
      const view = btn.dataset.view as AdminView | undefined;
      if (view) switchView(view);
    }),
  );

  getById('heroNewProductBtn').addEventListener('click', () => openProductDrawer(null));
  getById('closeDrawerBtn').addEventListener('click', closeProductDrawer);
  getById('cancelDrawerBtn').addEventListener('click', closeProductDrawer);

  const drawerBackdrop = getById('productDrawerBackdrop');
  drawerBackdrop.addEventListener('click', (event) => {
    if (event.target === drawerBackdrop) closeProductDrawer();
  });
  const adminRail = getById('adminRail');
  const openRailBtn = getById<HTMLButtonElement>('openRailBtn');
  const closeAdminRail = (): void => {
    adminRail.classList.remove('open');
    openRailBtn.setAttribute('aria-expanded', 'false');
  };

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeProductDrawer();
      closeAdminRail();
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
        renderDrawerSubcategories();
      });
    },
  );

  // Save product
  getById<HTMLFormElement>('productForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = getById<HTMLInputElement>('pName').value.trim();
    const sku = getById<HTMLInputElement>('pSku').value.trim();
    const brand = getById<HTMLSelectElement>('pBrand').value;
    const description = getById<HTMLTextAreaElement>('pDescription').value;
    const characteristics = getById<HTMLTextAreaElement>('pCharacteristics').value;
    const category = ui.draftCategory;
    const subcategories = Array.from(ui.draftSubcats);
    const industries = Array.from(ui.draftIndustries);

    if (!name) {
      getById('formError').textContent = 'Completá el nombre del producto.';
      return;
    }
    const existing = db.products.find((item) => item.id === ui.editingProductId);
    if (ui.editingProductId !== null && !existing) {
      getById('formError').textContent = 'El producto ya no está disponible.';
      return;
    }
    if (subcategories.length === 0 && (!existing || existing.subcategories.length > 0)) {
      getById('formError').textContent = 'Seleccioná al menos una subcategoría.';
      return;
    }

    const payload = {
      name,
      sku,
      brand,
      description,
      characteristics,
      published: getById<HTMLInputElement>('pPublished').checked,
      featured: getById<HTMLInputElement>('pFeatured').checked,
      category,
      subcategories,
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
      if (existing) {
        await catalogApi.updateProduct(existing, input);
        showToast('Producto actualizado', `${sku} — ${name} se guardó correctamente.`);
      } else {
        await catalogApi.createProduct(input);
        showToast('Producto creado', `${sku} — ${name} se agregó al catálogo.`);
      }
    } catch (error) {
      getById('formError').textContent = getErrorMessage(error, 'No se pudo guardar el producto.');
      return;
    } finally {
      save.disabled = form.inert = false;
      save.textContent = caption;
    }
    closeProductDrawer();
    await reloadCatalog().catch(() => {
      /* reloadCatalog displays a retry message. */
    });
  });

  // Add subcategory
  getById<HTMLFormElement>('addSubcatForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const nameInput = getById<HTMLInputElement>('newSubcatName');
    const catSelect = getById<HTMLSelectElement>('newSubcatCat');
    const name = nameInput.value.trim();
    const category = catSelect.value as CategoryId;
    if (!name) return;

    try {
      await catalogApi.createSubcategory(name, db.roots[category]);
      nameInput.value = '';
      await reloadCatalog();
      showToast(
        'Subcategoría agregada',
        `"${name}" ahora está disponible en el formulario de productos.`,
      );
    } catch (error) {
      showToast(
        'Subcategoría no agregada',
        getErrorMessage(error, 'Error al crear la subcategoría.'),
      );
    }
  });

  // Add industry
  getById<HTMLFormElement>('addIndustryForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const nameInput = getById<HTMLInputElement>('newIndustryName');
    const name = nameInput.value.trim();
    if (!name) return;

    try {
      await catalogApi.createIndustry({ name });
      nameInput.value = '';
      await reloadCatalog();
      showToast('Industria agregada', `"${name}" ahora puede asignarse a los productos.`);
    } catch (error) {
      showToast('Industria no agregada', getErrorMessage(error, 'Error al crear la industria.'));
    }
  });

  // Filter bindings
  const fSearch = getById<HTMLInputElement>('fSearch');
  const fStatus = getById<HTMLSelectElement>('fStatus');
  fStatus.addEventListener('change', () => {
    ui.filters.status = fStatus.value;
    renderProducts();
  });
  const fCategory = getById<HTMLSelectElement>('fCategory');
  const fBrand = getById<HTMLSelectElement>('fBrand');
  const fIndustry = getById<HTMLSelectElement>('fIndustry');

  fSearch.addEventListener('input', () => {
    ui.filters.q = fSearch.value;
    renderProducts();
  });
  fCategory.addEventListener('change', () => {
    ui.filters.cat = fCategory.value as '' | CategoryId;
    renderProducts();
  });
  fBrand.addEventListener('change', () => {
    ui.filters.brand = fBrand.value;
    renderProducts();
  });
  fIndustry.addEventListener('change', () => {
    ui.filters.ind = fIndustry.value;
    renderProducts();
  });
  getById('fClear').addEventListener('click', () => {
    ui.filters = { q: '', status: '', cat: '', brand: '', ind: '' };
    fSearch.value = '';
    fStatus.value = '';
    fCategory.value = '';
    fBrand.value = '';
    fIndustry.value = '';
    renderProducts();
  });
}

wireEvents();
startSession(reloadCatalog);
