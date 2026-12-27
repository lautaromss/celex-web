import '../../styles/product.css';
import type { ProductDetail, fetchRelated } from '../../api/liveCatalogApi';
import { buildMailtoUrl, buildWhatsAppUrl } from '../../utils/contact';
import { escapeHtml, getById } from '../../utils/dom';
import { extractPlainText, sanitizeProductHtml } from '../../utils/sanitize';
import { showGallery } from './gallery';
import { productPath } from './productPath';
import { productSeo } from './productSeo';

export function renderProduct(product: ProductDetail) {
  const title = getById('productTitle');
  title.textContent = product.name;
  getById('mSku').textContent = [product.sku, product.brandName].filter(Boolean).join(' · ');
  getById('sheetCategory').textContent = product.primaryCategoryLabel ? '/ ' + product.primaryCategoryLabel : '';
  getById('mDesc').innerHTML = product.descriptionHtml;
  getById('description').hidden = !product.descriptionHtml;
  const specsHtml = sanitizeProductHtml(product.characteristics);
  getById('mSpecs').innerHTML = specsHtml;
  getById('mSpecsWrap').hidden = !specsHtml;
  const productLabel = [
    product.sku ? `${product.sku} - ` : '',
    product.name,
    product.brandName ? ` (${product.brandName})` : '',
  ].join('');

  const message = `Hola Celex, quisiera pedir cotización mayorista y disponibilidad para: ${productLabel}.`;
  getById<HTMLAnchorElement>('mWaLink').href = buildWhatsAppUrl(message);
  getById<HTMLAnchorElement>('mMailLink').href = buildMailtoUrl(
    `Cotización: ${productLabel}`,
    message,
  );

  const status = getById('sheetStatus');
  status.hidden = true;
  status.replaceChildren();
  getById('sheetProduct').hidden = false;
  showGallery(product.images);
}

export function updateProductSeo(product: ProductDetail) {
  const text = extractPlainText(product.descriptionHtml.replace(/<br\s*\/?>|<\/(p|li)>/gi, ' '));
  document.head.insertAdjacentHTML('beforeend', productSeo(product, text, product.images.map(i => i.url)));
}

export function renderRelated(related: Awaited<ReturnType<typeof fetchRelated>>) {
  getById('relatedGrid').innerHTML = related.map(other => `
    <a href="${productPath(other)}" class="product-card">
      <div class="product-stage">${other.image
        ? `<img loading="lazy" src="${escapeHtml(other.image.url)}" alt="">` : 'Sin imagen'}</div>
      <div class="product-info">
        <div class="product-code">${escapeHtml(other.sku)}</div>
        <h3 class="product-name">${escapeHtml(other.name)}</h3>
      </div>
    </a>`).join('');
  getById('related').hidden = !related.length;
}
