import { catalogApi } from '../../api/catalogApi';
import { ApiError } from '../../api/client';
import { resolveImageUrl } from '../../api/liveCatalogApi';
import { getErrorMessage as defaultGetErrorMessage } from './errors';
import type { BrandInput, CatalogData } from '../../types/catalog';
import type { ApiBrand } from '../../types/liveCatalog';
import { escapeHtml, getById, queryAll } from '../../utils/dom';
import { extractPlainText } from '../../utils/sanitize';
import { isValidSlug, SLUG_FORMAT_ERROR, slugify } from '../../utils/slug';

interface LogoDraft {
  previewSrc: string;
  savedUrl?: string;
  file?: File;
  label: string;
}

interface BrandDraftSnapshot {
  name: string;
  slug: string;
  website: string;
  description: string;
  logoUrl: string | null;
}

const UNSAVED_CONFIRM_MESSAGE = 'Tenés cambios sin guardar. ¿Descartarlos y cerrar?';

interface BrandsModuleOptions {
  getCatalog: () => CatalogData;
  reloadCatalog: () => Promise<void>;
  showToast: (title: string, msg: string) => void;
  getErrorMessage?: (error: unknown, fallback: string, conflictMessage?: string) => string;
}

const ACCEPTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_LOGO_BYTES = 5 * 1024 * 1024;
const MAX_LOGO_PIXELS = 40_000_000;

function safeHttpUrl(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value || value.length > 2048) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function formatWebsiteLabel(href: string): string {
  try {
    const parsed = new URL(href);
    const host = parsed.hostname.replace(/^www\./i, '');
    const path = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/$/, '');
    return host + path;
  } catch {
    return href;
  }
}

export function setupBrandsModule({
  getCatalog,
  reloadCatalog,
  showToast,
  getErrorMessage = defaultGetErrorMessage,
}: BrandsModuleOptions) {
  const newBrandBtn = getById<HTMLButtonElement>('newBrandBtn');
  const listEl = getById('brandsManageList');
  const emptyEl = getById('emptyBrands');
  const totalBadge = getById('brandsTotalBadge');

  const backdrop = getById('brandModalBackdrop');
  const dialog = getById('brandModalDialog');
  const form = getById<HTMLFormElement>('brandForm');
  const modalKicker = getById('brandModalKicker');
  const modalTitle = getById('brandModalTitle');
  const closeBtn = getById<HTMLButtonElement>('closeBrandModalBtn');
  const cancelBtn = getById<HTMLButtonElement>('cancelBrandModalBtn');
  const saveBtn = getById<HTMLButtonElement>('saveBrandBtn');

  const nameInput = getById<HTMLInputElement>('brandName');
  const slugInput = getById<HTMLInputElement>('brandSlug');
  const slugPreview = getById('brandSlugPreview');
  const slugWarn = getById('brandSlugWarn');
  const websiteInput = getById<HTMLInputElement>('brandWebsite');
  const descriptionInput = getById<HTMLTextAreaElement>('brandDescription');

  const logoPreviewWrap = getById('brandLogoPreviewWrap');
  const logoPreviewImg = getById<HTMLImageElement>('brandLogoPreview');
  const logoMeta = getById('brandLogoMeta');
  const logoStateHint = getById('brandLogoStateHint');
  const removeLogoBtn = getById<HTMLButtonElement>('removeBrandLogoBtn');

  const dropzone = getById('brandLogoDropzone');
  const fileInput = getById<HTMLInputElement>('brandLogoFile');
  const pickLogoBtn = getById<HTMLButtonElement>('pickBrandLogoBtn');
  const logoLinkDetails = getById<HTMLDetailsElement>('brandLogoLink');
  const logoUrlInput = getById<HTMLInputElement>('brandLogoUrl');
  const applyLogoUrlBtn = getById<HTMLButtonElement>('applyBrandLogoUrlBtn');
  const logoStatus = getById('brandLogoStatus');
  const formError = getById('brandFormError');

  let editingBrandId: number | null = null;
  let slugManual = false;
  let logoDraft: LogoDraft | null = null;
  let initialSnapshot: BrandDraftSnapshot | null = null;
  let submitting = false;
  let previousFocus: HTMLElement | null = null;

  function syncSlugUI(): void {
    const value = slugInput.value.trim();
    slugPreview.innerHTML = `URL pública: <code>/catalogo?brand=${escapeHtml(value || '—')}</code>`;
    const existing =
      editingBrandId !== null
        ? getCatalog().brands.find((item) => item.id === editingBrandId)
        : undefined;
    const showWarn = Boolean(existing && value !== existing.slug);
    slugWarn.hidden = !showWarn;
    slugInput.setAttribute(
      'aria-describedby',
      showWarn ? 'brandSlugPreview brandSlugWarn' : 'brandSlugPreview',
    );
  }

  function releaseLogo(draft: LogoDraft | null): void {
    if (draft?.file) URL.revokeObjectURL(draft.previewSrc);
  }

  function setLogoStatus(text = '', isError = false): void {
    logoStatus.textContent = text;
    logoStatus.classList.toggle('error', isError);
  }

  function setFormError(text = ''): void {
    formError.textContent = text;
  }

  function syncLogoPreview(): void {
    if (logoDraft?.previewSrc) {
      logoPreviewImg.src = logoDraft.previewSrc;
      logoMeta.textContent = logoDraft.label;
      logoMeta.title = logoDraft.label;
      logoStateHint.textContent =
        logoDraft.file && !logoDraft.savedUrl
          ? 'Vista previa local · se sube al guardar'
          : 'Logo listo para guardar';
      logoPreviewWrap.hidden = false;
    } else {
      logoPreviewImg.removeAttribute('src');
      logoMeta.textContent = '';
      logoStateHint.textContent = '';
      logoPreviewWrap.hidden = true;
    }
  }

  function isModalOpen(): boolean {
    return !backdrop.hidden;
  }

  function hasUnsavedChanges(): boolean {
    if (!isModalOpen() || !initialSnapshot) return false;
    if (nameInput.value !== initialSnapshot.name) return true;
    if (slugInput.value !== initialSnapshot.slug) return true;
    if (websiteInput.value !== initialSnapshot.website) return true;
    if (descriptionInput.value !== initialSnapshot.description) return true;
    if (logoUrlInput.value.trim().length > 0) return true;
    if (logoDraft?.file) return true;
    if ((logoDraft?.savedUrl ?? null) !== initialSnapshot.logoUrl) return true;
    return false;
  }

  function setBusy(busy: boolean, caption?: string): void {
    submitting = busy;
    form.inert = busy;
    saveBtn.disabled = busy;
    cancelBtn.disabled = busy;
    closeBtn.disabled = busy;
    if (caption) saveBtn.textContent = caption;
  }

  function openModal(brandId: number | null): void {
    if (submitting) return;
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    releaseLogo(logoDraft);
    logoDraft = null;
    editingBrandId = brandId;
    fileInput.value = '';
    logoUrlInput.value = '';
    logoLinkDetails.open = false;
    setLogoStatus('');
    setFormError('');

    const existing =
      brandId !== null ? getCatalog().brands.find((item) => item.id === brandId) : undefined;
    if (brandId !== null && !existing) return;

    if (existing) {
      modalKicker.textContent = `Editando · ${existing.slug}`;
      modalTitle.textContent = 'Modificar marca';
      saveBtn.textContent = 'Guardar cambios';
      nameInput.value = existing.name;
      slugInput.value = existing.slug;
      slugManual = true;
      websiteInput.value = existing.website_url ?? '';
      descriptionInput.value = existing.description ?? '';
      const resolvedLogo = resolveImageUrl(existing.image_url ?? undefined);
      if (existing.image_url && resolvedLogo) {
        const label = existing.image_url.split('/').pop()?.split('?')[0] || 'Logo actual';
        logoDraft = {
          previewSrc: resolvedLogo,
          savedUrl: existing.image_url,
          label,
        };
      }
    } else {
      modalKicker.textContent = 'Nueva Marca';
      modalTitle.textContent = 'Agregar marca al catálogo';
      saveBtn.textContent = 'Crear marca';
      nameInput.value = '';
      slugInput.value = '';
      slugManual = false;
      websiteInput.value = '';
      descriptionInput.value = '';
    }

    initialSnapshot = {
      name: nameInput.value,
      slug: slugInput.value,
      website: websiteInput.value,
      description: descriptionInput.value,
      logoUrl: logoDraft?.savedUrl ?? null,
    };

    syncSlugUI();
    syncLogoPreview();
    backdrop.hidden = false;
    nameInput.focus();
  }

  function closeModal(force = false): boolean {
    if (!isModalOpen() || submitting) return false;
    if (!force && hasUnsavedChanges()) {
      if (!window.confirm(UNSAVED_CONFIRM_MESSAGE)) return false;
    }
    initialSnapshot = null;
    releaseLogo(logoDraft);
    logoDraft = null;
    editingBrandId = null;
    slugManual = false;
    slugInput.value = '';
    fileInput.value = '';
    logoUrlInput.value = '';
    logoLinkDetails.open = false;
    setLogoStatus('');
    setFormError('');
    syncSlugUI();
    syncLogoPreview();
    backdrop.hidden = true;

    const isFocusable = (el: HTMLElement | null): el is HTMLElement =>
      Boolean(
        el &&
          el.isConnected &&
          el.getClientRects().length > 0 &&
          window.getComputedStyle(el).visibility !== 'hidden',
      );
    const target = isFocusable(previousFocus) ? previousFocus : newBrandBtn;
    previousFocus = null;
    if (isFocusable(target)) target.focus();
    return true;
  }

  function selectFile(files: File[]): void {
    fileInput.value = '';
    const file = files[0];
    if (!file || submitting) return;
    setFormError('');
    if (!ACCEPTED_TYPES.has(file.type)) {
      setLogoStatus(`${file.name} no es JPG, PNG ni WebP.`, true);
      return;
    }
    if (!file.size || file.size > MAX_LOGO_BYTES) {
      setLogoStatus(`${file.name} está vacío o supera los 5 MB.`, true);
      return;
    }
    releaseLogo(logoDraft);
    logoDraft = {
      previewSrc: URL.createObjectURL(file),
      file,
      label: file.name,
    };
    setLogoStatus('');
    syncLogoPreview();
  }

  function applyLogoUrl(): boolean {
    const raw = logoUrlInput.value.trim();
    const valid = safeHttpUrl(raw);
    const resolved = valid ? resolveImageUrl(valid) : null;
    if (!valid || !resolved) {
      setLogoStatus('Ingresá una URL válida con http:// o https://.', true);
      return false;
    }
    releaseLogo(logoDraft);
    logoDraft = {
      previewSrc: resolved,
      savedUrl: valid,
      label: valid.split('/').pop()?.split('?')[0] || valid,
    };
    logoUrlInput.value = '';
    logoLinkDetails.open = false;
    setLogoStatus('');
    setFormError('');
    syncLogoPreview();
    return true;
  }

  async function uploadPendingLogo(draft: LogoDraft): Promise<string> {
    if (!draft.file) {
      if (!draft.savedUrl) throw new Error('Revisá el logo seleccionado.');
      return draft.savedUrl;
    }
    const preview = new Image();
    try {
      preview.src = draft.previewSrc;
      await preview.decode();
    } catch {
      throw new Error(`No se pudo leer ${draft.file.name}.`);
    }
    if (preview.naturalWidth * preview.naturalHeight > MAX_LOGO_PIXELS) {
      throw new Error(`${draft.file.name} supera los 40 megapíxeles.`);
    }
    try {
      const { url } = await catalogApi.uploadBrandLogo(draft.file);
      return url;
    } catch (error) {
      if (error instanceof ApiError && [400, 413, 415].includes(error.status)) {
        throw new Error(`Logo rechazado. Revisá el formato y tamaño de ${draft.file.name}.`);
      }
      throw new Error(`No se pudo subir ${draft.file.name}. Volvé a intentarlo.`);
    }
  }

  async function deleteBrand(id: number): Promise<void> {
    const db = getCatalog();
    const brand = db.brands.find((item) => item.id === id);
    if (!brand) return;
    const count = db.products.filter((p) => p.brand === String(brand.id)).length;
    const impact =
      count === 0
        ? 'Actualmente no tiene productos asignados.'
        : count === 1
          ? 'Tiene 1 producto asignado, que permanecerá en el catálogo como "Sin marca".'
          : `Tiene ${count} productos asignados, que permanecerán en el catálogo como "Sin marca".`;
    if (!window.confirm(`¿Eliminar la marca "${brand.name}"? ${impact}`)) {
      return;
    }

    try {
      await catalogApi.deleteBrand(brand.id);
      await reloadCatalog();
      showToast('Marca eliminada', `"${brand.name}" fue eliminada del catálogo.`);
    } catch (error) {
      showToast('Error al eliminar', getErrorMessage(error, 'No se pudo eliminar la marca.'));
    }
  }

  function renderBrandRow(brand: ApiBrand, productCount: number): string {
    const logoSrc = resolveImageUrl(brand.image_url ?? undefined);
    const websiteHref = safeHttpUrl(brand.website_url);
    const shortDesc = extractPlainText(brand.description ?? '').slice(0, 180);
    const countLabel = `${productCount} ${productCount === 1 ? 'producto' : 'productos'}`;

    return `
      <div class="brand-row" data-brand-id="${brand.id}">
        <div class="brand-row-main">
          <div class="brand-logo-box">
            ${
              logoSrc
                ? `<img src="${escapeHtml(logoSrc)}" alt="Logo de ${escapeHtml(brand.name)}" loading="lazy" />`
                : `<span class="brand-no-logo">Sin logo</span>`
            }
          </div>
          <div class="brand-row-info">
            <div class="brand-row-heading">
              <span class="brand-name">${escapeHtml(brand.name)}</span>
              <span class="brand-slug">${escapeHtml(brand.slug)}</span>
              <span class="tax-usage">${countLabel}</span>
            </div>
            ${
              websiteHref
                ? `<a class="brand-site-link" href="${escapeHtml(websiteHref)}" target="_blank" rel="noopener noreferrer">${escapeHtml(formatWebsiteLabel(websiteHref))} ↗</a>`
                : ''
            }
            ${shortDesc ? `<p class="brand-desc-short">${escapeHtml(shortDesc)}</p>` : ''}
          </div>
        </div>
        <div class="row-actions">
          <button type="button" class="btn btn-outline btn-sm" data-edit-brand="${brand.id}">Editar</button>
          <button type="button" class="btn btn-danger-outline btn-sm" data-del-brand="${brand.id}">Eliminar</button>
        </div>
      </div>
    `;
  }

  function render(): void {
    const db = getCatalog();
    const total = db.brands.length;
    totalBadge.textContent = `${total} ${total === 1 ? 'marca' : 'marcas'}`;
    emptyEl.hidden = total > 0;

    const counts = new Map<number, number>();
    for (const product of db.products) {
      const brandId = Number(product.brand);
      if (brandId) counts.set(brandId, (counts.get(brandId) ?? 0) + 1);
    }

    listEl.innerHTML = db.brands
      .map((brand) => renderBrandRow(brand, counts.get(brand.id) ?? 0))
      .join('');

    queryAll<HTMLButtonElement>('[data-edit-brand]', listEl).forEach((btn) =>
      btn.addEventListener('click', () => openModal(Number(btn.dataset.editBrand))),
    );
    queryAll<HTMLButtonElement>('[data-del-brand]', listEl).forEach((btn) =>
      btn.addEventListener('click', () => void deleteBrand(Number(btn.dataset.delBrand))),
    );
  }

  // Event bindings
  newBrandBtn.addEventListener('click', () => openModal(null));
  closeBtn.addEventListener('click', () => closeModal());
  cancelBtn.addEventListener('click', () => closeModal());

  nameInput.addEventListener('input', () => {
    if (editingBrandId === null && !slugManual) {
      slugInput.value = slugify(nameInput.value);
      syncSlugUI();
    }
  });

  slugInput.addEventListener('input', () => {
    if (editingBrandId === null) {
      slugManual = slugInput.value.trim().length > 0;
    }
    syncSlugUI();
  });

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) closeModal();
  });

  document.addEventListener('keydown', (event) => {
    if (!isModalOpen()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeModal();
      return;
    }
    if (event.key === 'Tab') {
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled):not([hidden]), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null);
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  pickLogoBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => selectFile(Array.from(fileInput.files ?? [])));

  removeLogoBtn.addEventListener('click', () => {
    releaseLogo(logoDraft);
    logoDraft = null;
    setLogoStatus('');
    setFormError('');
    syncLogoPreview();
    pickLogoBtn.focus();
  });

  applyLogoUrlBtn.addEventListener('click', () => {
    applyLogoUrl();
  });
  logoUrlInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      applyLogoUrl();
    }
  });

  dropzone.addEventListener('dragover', (event) => {
    event.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    dropzone.classList.remove('dragover');
    if (event.dataTransfer) selectFile(Array.from(event.dataTransfer.files));
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting) return;

    setFormError('');
    const name = nameInput.value.trim();
    if (!name) {
      setFormError('Completá el nombre de la marca.');
      nameInput.focus();
      return;
    }

    const existing =
      editingBrandId !== null
        ? getCatalog().brands.find((item) => item.id === editingBrandId)
        : undefined;
    if (editingBrandId !== null && !existing) {
      setFormError('La marca ya no está disponible.');
      return;
    }
    const slug = slugInput.value.trim();
    if (!slug) {
      setFormError('Completá el slug de la marca (solo letras minúsculas, números y guiones).');
      slugInput.focus();
      return;
    }
    if (!isValidSlug(slug)) {
      setFormError(SLUG_FORMAT_ERROR);
      slugInput.focus();
      return;
    }

    const rawWebsite = websiteInput.value.trim();
    let websiteUrl: string | null = null;
    if (rawWebsite) {
      websiteUrl = safeHttpUrl(rawWebsite);
      if (!websiteUrl) {
        setFormError('Ingresá una URL de sitio web válida con http:// o https://.');
        websiteInput.focus();
        return;
      }
    }

    if (logoUrlInput.value.trim()) {
      if (!applyLogoUrl()) {
        setFormError(logoStatus.textContent || 'Revisá la URL del logo.');
        logoUrlInput.focus();
        return;
      }
    }

    const description = descriptionInput.value.trim() || null;

    const defaultCaption = existing ? 'Guardar cambios' : 'Crear marca';
    setBusy(true, 'Guardando…');

    let saved = false;
    try {
      if (logoDraft?.file && !logoDraft.savedUrl) {
        saveBtn.textContent = 'Subiendo logo…';
        logoDraft.savedUrl = await uploadPendingLogo(logoDraft);
        syncLogoPreview();
      }

      const input: BrandInput = {
        name,
        slug,
        description,
        website_url: websiteUrl,
        image_url: logoDraft?.savedUrl ?? null,
      };

      saveBtn.textContent = 'Guardando…';
      if (existing) {
        await catalogApi.updateBrand(existing, input);
      } else {
        await catalogApi.createBrand(input);
      }
      saved = true;
    } catch (error) {
      setFormError(
        getErrorMessage(
          error,
          'No se pudo guardar la marca.',
          'Ya existe una marca con ese slug. Podés editar el campo Slug / URL sin cambiar el nombre de la marca.',
        ),
      );
    } finally {
      setBusy(false, defaultCaption);
    }

    if (saved) {
      closeModal(true);
      await reloadCatalog().catch(() => {
        /* reloadCatalog displays a retry message. */
      });
      showToast(
        existing ? 'Marca actualizada' : 'Marca creada',
        existing
          ? `"${name}" se actualizó correctamente.`
          : `"${name}" se agregó al catálogo.`,
      );
    }
  });

  function openEditBrand(id: number): boolean {
    if (submitting) return false;
    if (isModalOpen() && !closeModal()) return false;
    const exists = getCatalog().brands.some((item) => item.id === id);
    if (!exists) return false;
    openModal(id);
    return true;
  }

  return {
    render,
    isModalOpen,
    hasUnsavedChanges,
    openModal,
    openEditBrand,
    closeModal,
  };
}
