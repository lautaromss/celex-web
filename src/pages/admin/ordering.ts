import { catalogApi } from '../../api/catalogApi';
import { ApiError } from '../../api/client';
import { escapeHtml } from '../../utils/dom';

export type OrderKind = 'products' | 'categories' | 'industries';

export interface GroupDraft {
  parent: number | null;
  baseline: number[];
  current: number[];
}

export interface OrderToolsOptions {
  disabled?: boolean;
  showPosition?: boolean;
}

export function orderTools(
  name: string,
  index: number,
  total: number,
  options: OrderToolsOptions = {},
): string {
  if (total < 2) return '';
  const label = escapeHtml(name);
  const disabled = Boolean(options.disabled);
  const posHtml = options.showPosition
    ? `<span class="order-pos" aria-hidden="true">#${index + 1}</span>`
    : '';
  return `<span class="order-tools${disabled ? ' is-disabled' : ''}">
    ${posHtml}
    <span class="order-handle" title="Arrastrar para ordenar" aria-hidden="true">⠿</span>
    <button type="button" data-step="-1" aria-label="Subir ${label}" ${disabled || index === 0 ? 'disabled' : ''}>↑</button>
    <button type="button" data-step="1" aria-label="Bajar ${label}" ${disabled || index === total - 1 ? 'disabled' : ''}>↓</button>
  </span>`;
}

export function orderMovedBadge(
  originalIndex: number | undefined,
  currentIndex: number,
): string {
  if (originalIndex === undefined || originalIndex === currentIndex) return '';
  return `<span class="order-moved-badge" title="Posición guardada anteriormente: #${originalIndex + 1}">antes #${originalIndex + 1}</span>`;
}

function groupKey(parent: number | null): string {
  return parent === null ? 'root' : String(parent);
}

function sameSequence(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((value, idx) => value === b[idx]);
}

function sameMembers(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}

export interface SaveOrderOptions {
  panel: HTMLElement;
  reload: () => Promise<void>;
  notify: (title: string, detail: string) => void;
  onStateChange: () => void;
  successDetail: (movedCount: number) => string;
}

export function createOrderDraftStore() {
  const drafts: Record<OrderKind, Map<string, GroupDraft>> = {
    products: new Map(),
    categories: new Map(),
    industries: new Map(),
  };
  let savingKind: OrderKind | null = null;

  function isDirty(kind: OrderKind): boolean {
    return drafts[kind].size > 0;
  }

  function hasAnyDirty(): boolean {
    return isDirty('products') || isDirty('categories') || isDirty('industries');
  }

  function isSaving(kind?: OrderKind): boolean {
    return kind ? savingKind === kind : savingKind !== null;
  }

  function getDirtyGroups(kind: OrderKind): GroupDraft[] {
    return Array.from(drafts[kind].values()).map((group) => ({
      parent: group.parent,
      baseline: group.baseline.slice(),
      current: group.current.slice(),
    }));
  }

  function getMovedCount(kind: OrderKind): number {
    let count = 0;
    for (const group of drafts[kind].values()) {
      for (let i = 0; i < group.current.length; i += 1) {
        if (group.current[i] !== group.baseline[i]) count += 1;
      }
    }
    return count;
  }

  function clear(kind: OrderKind): void {
    drafts[kind].clear();
  }

  function clearGroup(kind: OrderKind, parent: number | null): void {
    drafts[kind].delete(groupKey(parent));
  }

  function clearAll(): void {
    drafts.products.clear();
    drafts.categories.clear();
    drafts.industries.clear();
  }

  function recordMove(
    kind: OrderKind,
    parent: number | null,
    currentOrderIds: number[],
    fromIndex: number,
    toIndex: number,
  ): { id: number; toIndex: number; total: number; dirty: boolean } | null {
    if (
      savingKind !== null ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= currentOrderIds.length ||
      toIndex >= currentOrderIds.length ||
      fromIndex === toIndex
    ) {
      return null;
    }

    const key = groupKey(parent);
    const existing = drafts[kind].get(key);
    const baseline =
      existing && sameMembers(existing.baseline, currentOrderIds)
        ? existing.baseline.slice()
        : currentOrderIds.slice();
    const next = currentOrderIds.slice();
    const [moved] = next.splice(fromIndex, 1);
    if (moved === undefined) return null;
    next.splice(toIndex, 0, moved);

    if (sameSequence(baseline, next)) {
      drafts[kind].delete(key);
    } else {
      drafts[kind].set(key, { parent, baseline, current: next });
    }

    return {
      id: moved,
      toIndex,
      total: next.length,
      dirty: isDirty(kind),
    };
  }

  function applyOrder<T>(
    kind: OrderKind,
    parent: number | null,
    items: T[],
    getId: (item: T) => number,
  ): { ordered: T[]; originalIndices: Map<number, number> } {
    const key = groupKey(parent);
    const draft = drafts[kind].get(key);
    const originalIndices = new Map<number, number>();
    if (!draft) {
      return { ordered: items, originalIndices };
    }

    const itemIds = items.map(getId);
    if (!sameMembers(draft.baseline, itemIds)) {
      // Underlying server list changed shape; drop stale draft for this group.
      drafts[kind].delete(key);
      return { ordered: items, originalIndices };
    }

    const byId = new Map<number, T>(items.map((item) => [getId(item), item]));
    const ordered: T[] = [];
    for (let idx = 0; idx < draft.current.length; idx += 1) {
      const id = draft.current[idx]!;
      const item = byId.get(id);
      if (item) {
        ordered.push(item);
        const origIdx = draft.baseline.indexOf(id);
        if (origIdx >= 0 && origIdx !== idx) {
          originalIndices.set(id, origIdx);
        }
      }
    }
    return { ordered, originalIndices };
  }

  async function save(kind: OrderKind, options: SaveOrderOptions): Promise<boolean> {
    if (savingKind !== null || !isDirty(kind)) return false;

    const groups = getDirtyGroups(kind);
    const movedCount = getMovedCount(kind);
    const { panel, reload, notify, onStateChange, successDetail } = options;

    savingKind = kind;
    panel.inert = true;
    panel.setAttribute('aria-busy', 'true');
    onStateChange();

    let allCommitted = false;
    let committedAny = false;
    try {
      for (const group of groups) {
        await catalogApi.reorder(kind, group.parent, group.baseline, group.current);
        clearGroup(kind, group.parent);
        committedAny = true;
      }
      allCommitted = true;
      await reload();
      notify('Orden guardado', successDetail(movedCount));
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        clear(kind);
        await reload().catch(() => {});
        notify('La lista cambió', 'Revisá el orden actual e intentá de nuevo.');
      } else if (allCommitted) {
        notify('Orden guardado', 'Recargá la página para ver la lista actualizada.');
      } else {
        notify(
          'No se pudo guardar el orden',
          committedAny
            ? 'Algunos cambios no se guardaron y siguen acá. Intentá nuevamente.'
            : 'Tus cambios siguen acá. Intentá nuevamente.',
        );
      }
      return false;
    } finally {
      savingKind = null;
      panel.inert = false;
      panel.removeAttribute('aria-busy');
      onStateChange();
    }
  }

  return {
    isDirty,
    hasAnyDirty,
    isSaving,
    getDirtyGroups,
    getMovedCount,
    clear,
    clearGroup,
    clearAll,
    recordMove,
    applyOrder,
    save,
  };
}

export interface OrderMoveEvent {
  parent: number | null;
  currentIds: number[];
  fromIndex: number;
  toIndex: number;
  id: number;
  name: string;
  step: number;
  source: 'button' | 'drag';
  container: HTMLElement;
}

export function focusOrderButton(container: HTMLElement, id: number, step: number): void {
  const current = container.querySelector<HTMLElement>(`[data-order-id="${id}"]`);
  const button =
    current?.querySelector<HTMLButtonElement>(`[data-step="${Math.sign(step)}"]:enabled`) ??
    current?.querySelector<HTMLButtonElement>('[data-step]:enabled');
  button?.focus({ preventScroll: true });
  current?.scrollIntoView({ block: 'nearest' });
}

export function bindOrder(
  container: HTMLElement,
  options: {
    disabled?: boolean;
    onMove: (move: OrderMoveEvent) => void;
  },
): void {
  const rows = [...container.querySelectorAll<HTMLElement>('[data-order-id]')];
  const disabled = Boolean(options.disabled);

  function triggerMove(row: HTMLElement, step: number, source: 'button' | 'drag') {
    if (disabled || !step) return;
    const parentAttr = row.dataset.orderParent;
    const peers = rows.filter((other) => other.dataset.orderParent === parentAttr);
    const fromIndex = peers.indexOf(row);
    const toIndex = fromIndex + step;
    if (fromIndex < 0 || toIndex < 0 || toIndex >= peers.length) return;
    const currentIds = peers.map((r) => Number(r.dataset.orderId));
    const parent = parentAttr ? Number(parentAttr) : null;
    const id = Number(row.dataset.orderId);
    const name = row.dataset.orderName || '';
    options.onMove({
      parent: Number.isFinite(parent) ? parent : null,
      currentIds,
      fromIndex,
      toIndex,
      id,
      name,
      step,
      source,
      container,
    });
  }

  for (const row of rows) {
    const handle = row.querySelector<HTMLElement>('.order-handle');
    if (!handle) continue;
    for (const button of row.querySelectorAll<HTMLButtonElement>('[data-step]')) {
      button.onclick = () => triggerMove(row, Number(button.dataset.step), 'button');
    }
    // Pointer capture keeps the handle active over cells, text and images,
    // including touch screens. Only a sibling row is a valid drop target.
    handle.onpointerdown = (event) => {
      if (disabled || event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      const peers = rows.filter((r) => r.dataset.orderParent === row.dataset.orderParent);
      const start = peers.indexOf(row);
      let target: HTMLElement | undefined;
      let scroll = 0;
      let x = event.clientX;
      let y = event.clientY;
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
      const escape = (key: KeyboardEvent) => {
        if (key.key === 'Escape') stop();
      };
      document.addEventListener('keydown', escape);
      handle.setPointerCapture(event.pointerId);
      handle.onlostpointercapture = stop;
      handle.onpointermove = (e) => {
        if (e.pointerId !== event.pointerId) return;
        row.classList.add('dragging');
        x = e.clientX;
        y = e.clientY;
        point();
        if (!scroll) scroll = requestAnimationFrame(tick);
      };
      handle.onpointerup = (e) => {
        if (e.pointerId !== event.pointerId) return;
        x = e.clientX;
        y = e.clientY;
        point();
        stop();
        if (target) triggerMove(row, peers.indexOf(target) - start, 'drag');
      };
    };
  }
}
