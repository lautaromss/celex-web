import { ApiError } from '../../api/client';
import { cataloguePdf, type CatalogueStatus } from '../../api/cataloguePdf';
import { getById } from '../../utils/dom';

const titles = {
  ready: 'PDF actualizado',
  pending: 'Cambios pendientes',
  generating: 'Generando PDF…',
  failed: 'Falló la última generación',
};

const dates = new Intl.DateTimeFormat('es-AR', { dateStyle: 'short', timeStyle: 'short' });
const number = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
const seconds = (ms: number) => number.format(ms / 1000) + ' s';

function facts(id: string, entries: Record<string, string | number | null>) {
  const rows = Object.entries(entries).map(([label, value]) => {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const detail = document.createElement('dd');
    term.textContent = label;
    detail.textContent = String(value ?? '—');
    row.append(term, detail);
    return row;
  });
  getById(id).replaceChildren(...rows);
}

function renderFacts(s: CatalogueStatus) {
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
  facts('pdfMetrics', {
    'Último cambio': dates.format(new Date(s.last_change_at)),
    'Versión de datos': s.data_version,
    'Versión publicada': s.last_generated_at ? s.generated_version : null,
    'Última generación': s.last_duration_ms === null ? null : seconds(s.last_duration_ms),
    'Intentos manuales hoy (UTC)': s.manual_attempts_today,
    'Tiempo de navegador hoy (UTC)': seconds(s.browser_ms_today),
    'Productos sin imagen (ID)': s.missing_product_ids.join(', ') || 'Ninguno',
    'Marcas sin logo (ID)': s.missing_brand_ids.join(', ') || 'Ninguna',
  });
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

export function setupCataloguePdf() {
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
      renderFacts(status);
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
