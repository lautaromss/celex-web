import { catalogApi } from '../../api/catalogApi';
import { ApiError } from '../../api/client';
import { escapeHtml } from '../../utils/dom';

export function orderTools(name: string, index: number, total: number) {
  if (total < 2) return '';
  const label = escapeHtml(name);
  return `<span class="order-tools">
    <span class="order-handle" title="Arrastrar para ordenar" aria-hidden="true">⠿</span>
    <button type="button" data-step="-1" aria-label="Subir ${label}" ${index === 0 ? 'disabled' : ''}>↑</button>
    <button type="button" data-step="1" aria-label="Bajar ${label}" ${index === total - 1 ? 'disabled' : ''}>↓</button>
  </span>`;
}

let saving = false;

export function bindOrder(
  container: HTMLElement,
  kind: Parameters<typeof catalogApi.reorder>[0],
  reload: () => Promise<void>,
  notify: (title: string, detail: string) => void,
) {
  const rows = [...container.querySelectorAll<HTMLElement>('[data-order-id]')];
  async function move(row: HTMLElement, step: number) {
    if (saving || !step) return;
    const parent = row.dataset.orderParent;
    const peers = rows.filter(other => other.dataset.orderParent === parent);
    const index = peers.indexOf(row);
    const target = index + step;
    if (index < 0 || target < 0 || target >= peers.length) return;
    const before = peers.map(r => Number(r.dataset.orderId));
    const after = before.slice();
    after.splice(index, 1);
    after.splice(target, 0, before[index]!);
    saving = true;
    const panel = container.closest<HTMLElement>('.view-panel')!;
    panel.inert = true;
    panel.setAttribute('aria-busy', 'true');
    let saved = false;
    try {
      await catalogApi.reorder(kind, Number(parent) || null, before, after);
      saved = true;
      await reload();
      notify('Orden guardado', `Posición ${target + 1} de ${peers.length}.`);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        await reload().catch(() => {});
        notify('La lista cambió', 'Revisá el orden actual e intentá de nuevo.');
      } else {
        notify(saved ? 'Orden guardado' : 'No se pudo confirmar el orden', 'Recargá la página para verificar la lista.');
      }
    } finally {
      saving = false;
      panel.inert = false;
      panel.removeAttribute('aria-busy');
    }
    if (saved) {
      const current = container.querySelector<HTMLElement>(`[data-order-id="${row.dataset.orderId}"]`);
      const button = current?.querySelector<HTMLButtonElement>(`[data-step="${Math.sign(step)}"]:enabled`)
        ?? current?.querySelector<HTMLButtonElement>('[data-step]:enabled');
      button?.focus({ preventScroll: true });
      current?.scrollIntoView({ block: 'nearest' });
    }
  }

  for (const row of rows) {
    const handle = row.querySelector<HTMLElement>('.order-handle');
    if (!handle) continue;
    for (const button of row.querySelectorAll<HTMLButtonElement>('[data-step]')) {
      button.onclick = () => void move(row, Number(button.dataset.step));
    }
    // Pointer capture keeps the handle active over cells, text and images,
    // including touch screens. Only a sibling row is a valid drop target.
    handle.onpointerdown = event => {
      if (saving || event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      const peers = rows.filter(r => r.dataset.orderParent === row.dataset.orderParent);
      const start = peers.indexOf(row);
      let target: HTMLElement | undefined;
      let scroll = 0;
      let x = event.clientX, y = event.clientY;
      const point = () => {
        const over = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-order-id]');
        const next = over && over !== row && peers.includes(over) ? over : undefined;
        if (next === target) return;
        target?.classList.remove('drop-above', 'drop-below');
        target = next;
        if (target) target.classList.add(start < peers.indexOf(target) ? 'drop-below' : 'drop-above');
      };
      const tick = () => {
        scroll = 0;
        const dy = y < 76 ? -10 : y > innerHeight - 48 ? 10 : 0;
        if (dy && handle.isConnected) {
          window.scrollBy({ top: dy, behavior: 'instant' });
          point();
          scroll = requestAnimationFrame(tick);
        }
      };
      const stop = () => {
        cancelAnimationFrame(scroll);
        row.classList.remove('dragging');
        target?.classList.remove('drop-above', 'drop-below');
        document.removeEventListener('keydown', escape);
        handle.onpointermove = handle.onpointerup = handle.onlostpointercapture = null;
        if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      };
      const escape = (key: KeyboardEvent) => { if (key.key === 'Escape') stop(); };
      document.addEventListener('keydown', escape);
      handle.setPointerCapture(event.pointerId);
      handle.onlostpointercapture = stop;
      handle.onpointermove = e => {
        if (e.pointerId !== event.pointerId) return;
        row.classList.add('dragging');
        x = e.clientX;
        y = e.clientY;
        point();
        if (!scroll) scroll = requestAnimationFrame(tick);
      };
      handle.onpointerup = e => {
        if (e.pointerId !== event.pointerId) return;
        x = e.clientX;
        y = e.clientY;
        point();
        stop();
        if (target) void move(row, peers.indexOf(target) - start);
      };
    };
  }
}
