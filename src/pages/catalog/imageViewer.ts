import type { CatalogImage } from '../../types/liveCatalog';
import { getById } from '../../utils/dom';

const dialog = getById<HTMLDialogElement>('imageViewer');
const stage = getById('viewerStage');
const image = getById<HTMLImageElement>('viewerImage');
const error = getById('viewerError');
const prev = getById('viewerPrev');
const next = getById('viewerNext');
const zoomIn = getById<HTMLButtonElement>('viewerIn');
const zoomOut = getById<HTMLButtonElement>('viewerOut');
const reset = getById<HTMLButtonElement>('viewerReset');

type Point = { x: number; y: number };
const pointers = new Map<number, Point>();
const maxZoom = 4;
let photos: CatalogImage[] = [];
let index = 0;
let scale = 1;
let x = 0;
let y = 0;
let start: Point | undefined;

function clamp(offset: number, overflow: number) {
  const limit = Math.max(0, overflow / 2);
  return Math.max(-limit, Math.min(limit, offset));
}

function render() {
  // Bound motion to the visible photo, excluding the margins from object-fit: contain.
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  if (image.naturalWidth && image.naturalHeight) {
    const fit = Math.min(width / image.naturalWidth, height / image.naturalHeight);
    x = clamp(x, image.naturalWidth * fit * scale - width);
    y = clamp(y, image.naturalHeight * fit * scale - height);
  }
  image.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  stage.classList.toggle('zoomed', scale > 1);
  reset.textContent = Math.round(scale * 100) + '%';
  // Keep keyboard shortcuts inside the viewer when a zoom limit disables the focused button.
  if (
    (document.activeElement === zoomIn && scale === maxZoom) ||
    (document.activeElement === zoomOut && scale === 1)
  )
    reset.focus({ preventScroll: true });
  zoomOut.disabled = scale === 1 || image.hidden;
  zoomIn.disabled = scale === maxZoom || image.hidden;
  reset.disabled = image.hidden;
}

// Points are relative to the center, which is also the CSS transform origin.
function zoom(value: number, anchor: Point = { x: 0, y: 0 }) {
  const target = Math.min(maxZoom, Math.max(1, value));
  x = target === 1 ? 0 : anchor.x + ((x - anchor.x) * target) / scale;
  y = target === 1 ? 0 : anchor.y + ((y - anchor.y) * target) / scale;
  scale = target;
  render();
}

function show(position: number) {
  pointers.clear();
  start = undefined;
  index = (position + photos.length) % photos.length;
  const photo = photos[index]!;
  error.hidden = true;
  image.hidden = false;
  image.alt = photo.alt;
  image.src = photo.url;
  getById('viewerCount').textContent = `${index + 1} de ${photos.length}`;
  zoom(1);
}

export function openViewer(
  items: CatalogImage[],
  position: number,
  onClose: (index: number) => void,
) {
  if (!items.length || dialog.open) return;
  photos = items;
  getById('viewerTitle').textContent = getById('modalTitle').textContent;
  prev.hidden = next.hidden = items.length === 1;
  dialog.showModal();
  show(position);
  dialog.addEventListener(
    'close',
    () => {
      pointers.clear();
      image.removeAttribute('src');
      photos = [];
      onClose(index);
    },
    { once: true },
  );
}

image.addEventListener('error', () => {
  if (!dialog.open) return;
  image.hidden = true;
  error.hidden = false;
  zoom(1);
});
image.addEventListener('load', render);
new ResizeObserver(() => {
  if (dialog.open) render();
}).observe(stage);
getById('viewerClose').addEventListener('click', () => dialog.close());
prev.addEventListener('click', () => show(index - 1));
next.addEventListener('click', () => show(index + 1));
zoomIn.addEventListener('click', () => zoom(scale + 0.5));
zoomOut.addEventListener('click', () => zoom(scale - 0.5));
reset.addEventListener('click', () => zoom(1));

dialog.addEventListener('keydown', (event) => {
  // Let native Escape close this dialog without also closing the underlying quote.
  if (event.key === 'Escape') event.stopPropagation();
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'ArrowRight' && photos.length > 1) show(index + 1);
  else if (event.key === 'ArrowLeft' && photos.length > 1) show(index - 1);
  else if (event.key === '+' || event.key === '=') zoomIn.click();
  else if (event.key === '-') zoomOut.click();
  else if (event.key === '0') zoom(1);
  else return;
  event.preventDefault();
});

function point(event: PointerEvent): Point {
  const rect = stage.getBoundingClientRect();
  return {
    x: event.clientX - rect.left - rect.width / 2,
    y: event.clientY - rect.top - rect.height / 2,
  };
}

stage.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || pointers.size >= 2) return;
  stage.setPointerCapture(event.pointerId);
  const p = point(event);
  pointers.set(event.pointerId, p);
  start = pointers.size === 1 ? p : undefined;
});

stage.addEventListener('pointermove', (event) => {
  const last = pointers.get(event.pointerId);
  if (!last || image.hidden) return;
  const p = point(event);
  pointers.set(event.pointerId, p);
  if (pointers.size === 2) {
    const other = Array.from(pointers.values()).find((value) => value !== p)!;
    const before = Math.hypot(last.x - other.x, last.y - other.y);
    const after = Math.hypot(p.x - other.x, p.y - other.y);
    if (before > 1) zoom((scale * after) / before, other);
  } else if (scale > 1) {
    x += p.x - last.x;
    y += p.y - last.y;
    render();
  }
});

stage.addEventListener('pointerup', (event) => {
  if (!pointers.delete(event.pointerId) || !start) return;
  const p = point(event);
  const dx = p.x - start.x;
  const dy = p.y - start.y;
  start = undefined;
  if (Math.hypot(dx, dy) < 8 && !image.hidden) zoom(scale === 1 ? 2 : 1, p);
  else if (scale === 1 && photos.length > 1 && Math.abs(dx) > Math.max(42, Math.abs(dy) * 1.4)) {
    show(index + (dx < 0 ? 1 : -1));
  }
});

stage.addEventListener('lostpointercapture', (event) => {
  if (pointers.delete(event.pointerId)) start = undefined;
});
