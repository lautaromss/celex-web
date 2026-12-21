import type { CatalogImage } from '../../types/liveCatalog';
import { getById } from '../../utils/dom';
import { openViewer } from './imageViewer';

const enlarge = getById<HTMLButtonElement>('mEnlarge');
const modal = getById('quoteModalBackdrop');
const stage = getById('mImageStage');
const thumbnails = getById('mThumbnails');
const counter = getById('mImageCount');
const previous = getById('mPrev');
const next = getById('mNext');
let images: CatalogImage[] = [];
let current = 0;

function placeholder(text: string) {
  enlarge.disabled = true;
  const label = document.createElement('span');
  label.className = 'product-img-fallback';
  label.textContent = text;
  stage.replaceChildren(label);
}

function select(index: number) {
  if (!images.length) return;
  current = (index + images.length) % images.length;
  const image = images[current]!;
  enlarge.disabled = false;
  const img = new Image();
  img.id = 'mImg';
  img.alt = image.alt;
  img.onerror = () => {
    if (stage.contains(img)) placeholder('Imagen no disponible');
  };
  img.src = image.url;
  stage.replaceChildren(img);
  counter.textContent = current + 1 + ' de ' + images.length;
  const active = thumbnails.children[current];
  if (!active) return;
  thumbnails.querySelector('[aria-current]')?.removeAttribute('aria-current');
  active.setAttribute('aria-current', 'true');
  // Move only the thumbnail strip, never the surrounding dialog or page.
  const bounds = thumbnails.getBoundingClientRect();
  const rect = active.getBoundingClientRect();
  if (rect.left < bounds.left || rect.right > bounds.right) {
    thumbnails.scrollLeft += rect.left - bounds.left + (rect.width - bounds.width) / 2;
  }
}

export function showGallery(items: CatalogImage[]) {
  images = items;
  const multiple = items.length > 1;
  modal.classList.toggle('has-gallery', multiple);
  previous.hidden = next.hidden = thumbnails.hidden = counter.hidden = !multiple;
  thumbnails.replaceChildren();
  counter.textContent = '';
  if (multiple) {
    items.forEach((item, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', 'Ver imagen ' + (i + 1) + ' de ' + items.length);
      const img = new Image();
      img.alt = '';
      img.loading = 'lazy';
      img.onerror = () => {
        button.textContent = String(i + 1);
      };
      img.src = item.url;
      button.append(img);
      button.addEventListener('click', () => select(i));
      thumbnails.append(button);
    });
    thumbnails.scrollLeft = 0;
  }
  if (items.length) select(0);
  else placeholder('Sin imagen');
}

enlarge.addEventListener('click', () => {
  openViewer(images, current, (index) => {
    if (index !== current) select(index);
    (enlarge.disabled ? getById('closeQuoteModal') : enlarge).focus({ preventScroll: true });
  });
});
previous.addEventListener('click', () => select(current - 1));
next.addEventListener('click', () => select(current + 1));
modal.addEventListener('keydown', (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === 'Tab') {
    const first = getById('closeQuoteModal');
    const last = modal.querySelector<HTMLElement>('.modal-ch-btn:last-child');
    if (last && event.shiftKey && event.target === first) {
      event.preventDefault();
      last.focus();
    } else if (last && !event.shiftKey && event.target === last) {
      event.preventDefault();
      first.focus();
    }
  }
  if (images.length < 2 || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
  event.preventDefault();
  select(current + (event.key === 'ArrowRight' ? 1 : -1));
  if (thumbnails.contains(document.activeElement)) {
    thumbnails.querySelector<HTMLButtonElement>('[aria-current]')?.focus({ preventScroll: true });
  }
});
