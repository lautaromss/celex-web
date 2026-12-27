import { apiClient, ApiError } from '../../api/client';
import { resolveImageUrl } from '../../api/liveCatalogApi';
import type { ProductImageInput } from '../../types/catalog';
import type { ApiProductImage } from '../../types/liveCatalog';
import { escapeHtml, getById } from '../../utils/dom';

interface Entry {
  src: string;
  altText: string;
  original?: ApiProductImage;
  file?: File;
  uploadedUrl?: string;
}

const limit = 30;
const picker = getById<HTMLInputElement>('pImageFile');
const pick = getById<HTMLButtonElement>('pickImgBtn');
const link = getById<HTMLInputElement>('pImageUrl');
const zone = getById('uploadDropzone');
const status = getById('imageStatus');
const list = getById('imageGallery');
const undo = getById('undoImgBtn');
let original: ApiProductImage[] = [];
let entries: Entry[] = [];
let primary: Entry | undefined;
let dragged: Entry | undefined;
let seeded = false;

function message(text = '', error = false) {
  status.textContent = text;
  status.classList.toggle('error', error);
}

function release(entry: Entry) {
  if (entry.file) URL.revokeObjectURL(entry.src);
}

function changed() {
  const cover = original.find((img) => img.is_primary) ?? original[0];
  return (
    entries.length !== original.length ||
    primary?.original !== cover ||
    entries.some(
      (entry, i) =>
        entry.original !== original[i] ||
        (entry.altText.trim() || null) !== (entry.original?.alt_text ?? null),
    )
  );
}

function render() {
  message();
  getById('formError').textContent = '';
  getById('imageCount').textContent = entries.length + ' de ' + limit;
  undo.hidden = !changed();
  pick.disabled = entries.length >= limit;
  getById('galleryToolbar').hidden = !entries.length && undo.hidden;
  list.innerHTML = entries
    .map((entry, i) => {
      const number = i + 1;
      const name =
        entry.file?.name ||
        entry.original?.name ||
        entry.src.split('/').pop()?.split('?')[0] ||
        'Imagen';
      return `<li class="gallery-item ${primary === entry ? 'primary' : ''}" data-index="${i}" draggable="true">
      <span class="gallery-index">${String(number).padStart(2, '0')}</span>
      <img src="${escapeHtml(entry.src)}" alt="Vista previa ${number}" draggable="false" />
      <div class="gallery-info">
        <span title="${escapeHtml(name)}">${escapeHtml(name)}</span>
        <label><input type="radio" name="primaryImage" aria-label="Imagen ${number} principal"
          ${primary === entry ? 'checked' : ''} /> ${primary === entry ? 'Principal' : 'Elegir principal'}</label>
        <input type="text" class="gallery-alt-input" maxlength="500" placeholder="Texto alternativo (accesibilidad / SEO)" aria-label="Texto alternativo imagen ${number}" value="${escapeHtml(entry.altText)}" />
      </div>
      <div class="gallery-actions">
        <button type="button" data-move="-1" aria-label="Subir imagen ${number}" ${i === 0 ? 'disabled' : ''}>↑</button>
        <button type="button" data-move="1" aria-label="Bajar imagen ${number}" ${number === entries.length ? 'disabled' : ''}>↓</button>
        <button type="button" data-remove aria-label="Quitar imagen ${number}">Quitar</button>
      </div>
    </li>`;
    })
    .join('');
}

function reset(images: ApiProductImage[], options: { seed?: boolean } = {}) {
  entries.forEach(release);
  dragged = undefined;
  seeded = Boolean(options.seed);
  picker.value = link.value = '';
  getById<HTMLDetailsElement>('imageLink').open = false;
  original = [...images].sort((a, b) => a.sort_position - b.sort_position);
  entries = original.map((img) => ({
    original: img,
    src: resolveImageUrl(img.url) ?? '',
    altText: img.alt_text ?? '',
  }));
  primary = entries.find((item) => item.original?.is_primary) ?? entries[0];
  render();
}

function addFiles(files: File[]) {
  picker.value = '';
  if (!files.length || getById('productForm').inert) return;
  if (entries.length + files.length > limit)
    return message('Podés agregar hasta 30 imágenes por producto.', true);
  for (const file of files) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      return message(file.name + ' no es JPG, PNG ni WebP.', true);
    }
    if (!file.size || file.size > 5 * 1024 * 1024) {
      return message(file.name + ' está vacío o supera los 5 MB.', true);
    }
  }
  for (const file of files) entries.push({ file, src: URL.createObjectURL(file), altText: '' });
  primary ??= entries[0];
  render();
}

function addUrl() {
  const value = link.value.trim();
  const src = /^https?:\/\//i.test(value) && resolveImageUrl(value);
  if (!src || src.length > 2048)
    return message('Ingresá una URL válida con http:// o https://.', true);
  if (entries.length >= limit) return message('El máximo es de 30 imágenes.', true);
  if (entries.some((entry) => (entry.uploadedUrl ?? entry.src) === src))
    return message('Esa imagen ya está en la lista.', true);
  entries.push({ src, altText: '' });
  primary ??= entries[0];
  link.value = '';
  render();
}

function row(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLElement>('[data-index]') : null;
}

function move(from: number, to: number) {
  const item = entries[from];
  if (!item || !entries[to] || from === to) return;
  entries.splice(from, 1);
  entries.splice(to, 0, item);
  render();
  message('Imagen movida a la posición ' + (to + 1) + '.');
}

list.addEventListener('input', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || !target.classList.contains('gallery-alt-input')) {
    return;
  }
  const index = Number(row(target)?.dataset.index);
  const item = entries[index];
  if (!item) return;
  item.altText = target.value;
  undo.hidden = !changed();
  getById('formError').textContent = '';
});

list.addEventListener('change', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || target.type !== 'radio') return;
  const index = Number(row(target)?.dataset.index);
  primary = entries[index];
  render();
  list.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus();
});

list.addEventListener('focusin', (event) => {
  if (event.target instanceof Element && event.target.closest('.gallery-alt-input')) {
    row(event.target)?.setAttribute('draggable', 'false');
  }
});

list.addEventListener('focusout', (event) => {
  if (event.target instanceof Element && event.target.closest('.gallery-alt-input')) {
    row(event.target)?.setAttribute('draggable', 'true');
  }
});

list.addEventListener('click', (event) => {
  const button = event.target instanceof Element && event.target.closest('button');
  if (!button) return;
  const index = Number(row(button)?.dataset.index);
  const item = entries[index];
  if (!item) return;
  if (button.hasAttribute('data-remove')) {
    entries.splice(index, 1);
    release(item);
    if (primary === item) primary = entries[0];
    render();
    const next = list.children[Math.min(index, entries.length - 1)];
    (next?.querySelector<HTMLButtonElement>('[data-remove]') ?? pick).focus();
  } else {
    const delta = Number(button.dataset.move);
    move(index, index + delta);
    const target = list.children[index + delta];
    const direction = entries[index + delta * 2] ? delta : -delta;
    target?.querySelector<HTMLButtonElement>(`[data-move="${direction}"]`)?.focus();
  }
});

list.addEventListener('dragstart', (event) => {
  if (
    (event.target instanceof Element && event.target.closest('.gallery-alt-input')) ||
    (document.activeElement instanceof Element &&
      document.activeElement.closest('.gallery-alt-input'))
  ) {
    event.preventDefault();
    dragged = undefined;
    return;
  }
  dragged = entries[Number(row(event.target)?.dataset.index)];
  if (dragged && event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', 'gallery-image');
  }
});
list.addEventListener('dragover', (event) => {
  if (!dragged) return;
  event.preventDefault();
  row(event.target)?.classList.add('drop-target');
});
list.addEventListener('dragleave', (event) => row(event.target)?.classList.remove('drop-target'));
list.addEventListener('dragend', () => {
  dragged = undefined;
  list.querySelectorAll('.drop-target').forEach((item) => item.classList.remove('drop-target'));
});
list.addEventListener('drop', (event) => {
  event.preventDefault();
  if (dragged) move(entries.indexOf(dragged), Number(row(event.target)?.dataset.index));
  else if (event.dataTransfer) addFiles(Array.from(event.dataTransfer.files));
  dragged = undefined;
});

pick.addEventListener('click', () => picker.click());
picker.addEventListener('change', () => addFiles(Array.from(picker.files ?? [])));
undo.addEventListener('click', () => reset(original, { seed: seeded }));
getById('addImageUrl').addEventListener('click', addUrl);
link.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    addUrl();
  }
});
zone.addEventListener('dragover', (event) => {
  event.preventDefault();
  if (!dragged) zone.classList.add('dragover');
});
zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
zone.addEventListener('drop', (event) => {
  event.preventDefault();
  zone.classList.remove('dragover');
  if (event.dataTransfer) addFiles(Array.from(event.dataTransfer.files));
});

async function upload(file: File, src: string) {
  const preview = new Image();
  try {
    preview.src = src;
    await preview.decode();
  } catch {
    throw new Error('No se pudo leer ' + file.name + '.');
  }
  if (preview.naturalWidth * preview.naturalHeight > 40_000_000) {
    throw new Error(file.name + ' supera los 40 megapíxeles.');
  }
  try {
    const { url } = await apiClient.post<{ url: string }>('/images', file);
    return url;
  } catch (err) {
    if (err instanceof ApiError && [400, 413, 415].includes(err.status)) {
      throw new Error('Imagen rechazada. Revisá el formato y tamaño de ' + file.name + '.');
    }
    throw new Error('No se pudo subir ' + file.name + '. Volvé a intentarlo.');
  }
}

async function resolve(
  progress: (index: number, count: number) => void,
): Promise<ProductImageInput[] | undefined> {
  if (link.value.trim()) {
    addUrl();
    if (link.value.trim()) throw new Error(status.textContent ?? 'Revisá la URL.');
  }
  if (!changed() && !(seeded && entries.length > 0)) return undefined;
  const pending = entries.filter((item) => item.file && !item.uploadedUrl);
  // Keep successful uploads on their entries so a retry only sends the remaining files.
  for (const [i, item] of pending.entries()) {
    progress(i + 1, pending.length);
    item.uploadedUrl = await upload(item.file!, item.src);
  }
  const seen = new Map<string, number>();
  return entries.map((entry, i) => {
    const url = entry.uploadedUrl ?? entry.src;
    if (!url) throw new Error('Revisá la imagen ' + (i + 1) + '.');
    const duplicate = seen.get(url);
    if (duplicate !== undefined)
      throw new Error(
        `Las imágenes ${duplicate + 1} y ${i + 1} son iguales. Quitá una para guardar.`,
      );
    seen.set(url, i);
    return {
      url,
      sort_position: i,
      is_primary: entry === primary,
      name: entry.original?.name ?? null,
      alt_text: entry.altText.trim() || null,
    };
  });
}

function hasChanges() {
  return changed() || link.value.trim().length > 0;
}

export const productGallery = { reset, resolve, hasChanges };
