import { escapeHtml } from '../../utils/dom';
import { productPath } from './productPath';

interface ProductInfo {
  id: number;
  slug: string;
  name: string;
  sku: string | null;
}

export function productSeo(product: ProductInfo, text: string, images: string[]) {
  const origin = 'https://www.celex.com.ar';
  const url = origin + productPath(product);
  const label = [product.name, product.sku].filter(Boolean).join(' · ');
  const title = escapeHtml(label + ' | Celex Group');
  const description = text.trim() || label + '. Consultá disponibilidad y cotización mayorista en Celex Group.';
  const summary = escapeHtml(description.length > 160
    ? description.slice(0, 157).replace(/\s+\S*$/, '') + '…' : description);
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name, sku: product.sku || undefined, url, description,
    image: images.length ? images : undefined,
  };
  const image = escapeHtml(images[0] || origin + '/assets/showroom-optica.jpg');
  return `<title>${title}</title>
    <link rel="canonical" href="${escapeHtml(url)}">
    <meta name="description" content="${summary}">
    <meta property="og:type" content="product">
    <meta property="og:site_name" content="Celex Group S.R.L.">
    <meta property="og:locale" content="es_AR">
    <meta property="og:url" content="${escapeHtml(url)}">
    <meta property="og:title" content="${title}">
    <meta property="og:description" content="${summary}">
    <meta property="og:image" content="${image}">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${title}">
    <meta name="twitter:description" content="${summary}">
    <meta name="twitter:image" content="${image}">
    <script type="application/ld+json">${JSON.stringify(data).replaceAll('<', '\\u003c')}</script>`;
}
