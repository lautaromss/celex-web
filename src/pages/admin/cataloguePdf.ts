import { ApiError } from '../../api/client';
import { cataloguePdf, type CatalogueStatus } from '../../api/cataloguePdf';
import type { CatalogData } from '../../types/catalog';
import { getById } from '../../utils/dom';

export interface CataloguePdfOptions {
  getCatalog: () => CatalogData | undefined;
  onEditProduct: (id: number) => void;
  onEditBrand: (id: number) => void;
  onFilterMissingImages: () => void;
}

const titles = {
  ready: 'PDF actualizado',
  pending: 'Cambios pendientes',
  generating: 'Generando PDF…',
  failed: 'Falló la última generación',
};

const dates = new Intl.DateTimeFormat('es-AR', { dateStyle: 'short', timeStyle: 'short' });
const number = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
const seconds = (ms: number) => number.format(ms / 1000) + ' s';

function factRow(label: string, value: string | number | null): HTMLDivElement {
  const row = document.createElement('div');
  const term = document.createElement('dt');
  const detail = document.createElement('dd');
  term.textContent = label;
  detail.textContent = String(value ?? '—');
  row.append(term, detail);
  return row;
}

function facts(id: string, entries: Record<string, string | number | null>) {
  const rows = Object.entries(entries).map(([label, value]) => factRow(label, value));
  getById(id).replaceChildren(...rows);
}

function formatProductChipLabel(id: number, catalog: CatalogData | undefined): string {
  const product = catalog?.products.find((item) => item.id === id);
  if (!product) return `#${id}`;
  const sku = product.sku.trim();
  return sku ? `${sku} · ${product.name} (#${id})` : `${product.name} (#${id})`;
}

function formatBrandChipLabel(id: number, catalog: CatalogData | undefined): string {
  const brand = catalog?.brands.find((item) => item.id === id);
  return brand ? `${brand.name} (#${id})` : `#${id}`;
}

function missingItemsRow(config: {
  label: string;
  emptyText: string;
  ids: number[];
  datasetKey: 'missingProductId' | 'missingBrandId';
  formatLabel: (id: number) => string;
  onSelect: (id: number) => void;
  actionButton?: { id: string; text: string; onClick: () => void };
}): HTMLDivElement {
  const { label, emptyText, ids, datasetKey, formatLabel, onSelect, actionButton } = config;
  if (ids.length === 0) return factRow(label, emptyText);

  const row = document.createElement('div');
  row.className = 'pdf-fact-wide';

  const term = document.createElement('dt');
  term.textContent = `${label} (${ids.length})`;

  const detail = document.createElement('dd');
  detail.className = 'pdf-missing-cell';

  const list = document.createElement('div');
  list.className = 'pdf-missing-list';
  for (const id of ids) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'pdf-missing-chip';
    chip.dataset[datasetKey] = String(id);
    chip.textContent = formatLabel(id);
    chip.addEventListener('click', () => onSelect(id));
    list.append(chip);
  }
  detail.append(list);

  const footer = document.createElement('div');
  footer.className = 'pdf-missing-footer';

  if (actionButton) {
    const filterBtn = document.createElement('button');
    filterBtn.type = 'button';
    filterBtn.id = actionButton.id;
    filterBtn.className = 'btn btn-outline btn-sm pdf-missing-filter-btn';
    filterBtn.textContent = actionButton.text;
    filterBtn.addEventListener('click', actionButton.onClick);
    footer.append(filterBtn);
  }

  const rawIds = document.createElement('span');
  rawIds.className = 'pdf-missing-ids';
  rawIds.textContent = `${ids.length === 1 ? 'ID' : 'IDs'}: ${ids.join(', ')}`;
  footer.append(rawIds);

  detail.append(footer);
  row.append(term, detail);
  return row;
}

function renderSummary(s: CatalogueStatus) {
  const summary = getById('pdfExtraSummary');
  const parts: string[] = [];
  const missingProducts = s.missing_product_ids.length;
  const missingBrands = s.missing_brand_ids.length;
  if (missingProducts > 0) {
    parts.push(
      `${missingProducts} ${missingProducts === 1 ? 'producto sin imagen' : 'productos sin imagen'}`,
    );
  }
  if (missingBrands > 0) {
    parts.push(`${missingBrands} ${missingBrands === 1 ? 'marca sin logo' : 'marcas sin logo'}`);
  }
  summary.replaceChildren(document.createTextNode('Versiones, uso e imágenes faltantes'));
  if (parts.length > 0) {
    const counts = document.createElement('span');
    counts.className = 'pdf-summary-counts';
    counts.textContent = `(${parts.join(' · ')})`;
    summary.append(document.createTextNode(' '), counts);
  }
}

function renderFacts(s: CatalogueStatus, options: CataloguePdfOptions) {
  const catalog = options.getCatalog();
  renderSummary(s);
  facts('pdfFacts', {
    'PDF publicado': s.available ? 'Disponible' : 'No disponible',
    'Última publicación': s.last_generated_at ? dates.format(new Date(s.last_generated_at)) : 'Sin publicar',
    'Próxima generación automática': s.next_automatic_generation_at
      ? dates.format(new Date(s.next_automatic_generation_at))
      : s.pending_changes ? 'Sin programar' : 'Sin cambios pendientes',
    'Productos': s.product_count,
    'Páginas': s.page_count,
    'Tamaño': s.pdf_bytes === null ? null : number.format(s.pdf_bytes / 1_000_000) + ' MB',
  });

  const metricRows = Object.entries({
    'Último cambio': dates.format(new Date(s.last_change_at)),
    'Versión de datos': s.data_version,
    'Versión publicada': s.last_generated_at ? s.generated_version : null,
    'Última generación': s.last_duration_ms === null ? null : seconds(s.last_duration_ms),
    'Intentos manuales hoy (UTC)': s.manual_attempts_today,
    'Tiempo de navegador hoy (UTC)': seconds(s.browser_ms_today),
  }).map(([label, value]) => factRow(label, value));

  metricRows.push(
    missingItemsRow({
      label: 'Productos sin imagen',
      emptyText: 'Ninguno',
      ids: s.missing_product_ids,
      datasetKey: 'missingProductId',
      formatLabel: (id) => formatProductChipLabel(id, catalog),
      onSelect: options.onEditProduct,
      actionButton: {
        id: 'pdfFilterMissingBtn',
        text: 'Filtrar sin imagen en Productos',
        onClick: options.onFilterMissingImages,
      },
    }),
    missingItemsRow({
      label: 'Marcas sin logo',
      emptyText: 'Ninguna',
      ids: s.missing_brand_ids,
      datasetKey: 'missingBrandId',
      formatLabel: (id) => formatBrandChipLabel(id, catalog),
      onSelect: options.onEditBrand,
    }),
  );

  getById('pdfMetrics').replaceChildren(...metricRows);
}

function errorMessage(error: unknown, generating: boolean) {
  if (error instanceof ApiError) {
    switch (error.status) {
      case 401: return 'Tu sesión venció. Volvé a iniciar sesión.';
      case 403: return 'Necesitás permisos de administrador para gestionar el PDF.';
      case 409: return 'La generación está en curso o venció el bloqueo. Revisá el estado.';
      case 429: return 'Se alcanzó el límite diario de generación manual.';
      case 503: return generating ? 'No se pudo generar el PDF.' : 'El servicio de PDF no está disponible.';
    }
  }
  return generating
    ? 'No se pudo confirmar la publicación. Revisá el estado antes de volver a generar.'
    : 'No se pudo consultar el estado del PDF. Volvé a intentarlo.';
}

export function setupCataloguePdf(options: CataloguePdfOptions) {
  const state = getById('pdfState');
  const notice = getById('pdfNotice');
  const refresh = getById<HTMLButtonElement>('pdfRefresh');
  const generate = getById<HTMLButtonElement>('pdfGenerate');
  const download = getById('pdfDownload');
  const details = getById('pdfDetails');
  let active = false;
  let busy = false;
  let timer: number | undefined;

  function message(text: string) {
    notice.textContent = text;
    notice.hidden = !text;
  }

  async function update(manual = false) {
    if (!active || busy) return;
    window.clearTimeout(timer);
    busy = refresh.disabled = generate.disabled = true;
    state.textContent = manual ? titles.generating : 'Consultando estado…';
    state.dataset.state = 'loading';
    generate.textContent = manual ? 'Generando…' : 'Generar ahora';
    message('');
    try {
      let status: CatalogueStatus;
      let warning = '';
      if (manual) {
        try {
          status = await cataloguePdf.generate();
        } catch (error) {
          // A disconnected POST may still publish. Reconcile with a GET, never retry the POST.
          if (error instanceof ApiError && [401, 403].includes(error.status)) throw error;
          warning = errorMessage(error, true);
          status = await cataloguePdf.status();
        }
      } else {
        status = await cataloguePdf.status();
      }
      renderFacts(status, options);
      details.hidden = false;
      download.hidden = !status.available;
      state.dataset.state = status.status;
      state.textContent = manual && !warning && status.status === 'ready'
        ? 'PDF publicado correctamente'
        : titles[status.status];
      message([warning, status.last_error].filter(Boolean).join(' '));
      const running = status.status === 'generating';
      generate.disabled = running;
      if (running && active && !document.hidden) timer = window.setTimeout(() => update(), 5000);
    } catch (error) {
      details.hidden = download.hidden = true;
      state.dataset.state = 'failed';
      state.textContent = 'Estado no disponible';
      message(errorMessage(error, manual));
    } finally {
      busy = refresh.disabled = false;
      generate.textContent = 'Generar ahora';
    }
  }

  refresh.addEventListener('click', () => void update());
  generate.addEventListener('click', () => void update(true));
  document.addEventListener('visibilitychange', () => {
    window.clearTimeout(timer);
    if (!document.hidden && active) void update();
  });
  return (visible: boolean) => {
    active = visible;
    window.clearTimeout(timer);
    if (visible) void update();
  };
}
