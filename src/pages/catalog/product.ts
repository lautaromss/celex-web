import '../../styles/catalog.css';
import { fetchProduct, fetchRelated } from '../../api/liveCatalogApi';
import type { ApiProduct } from '../../types/liveCatalog';
import { getById } from '../../utils/dom';
import { renderProduct, renderRelated, updateProductSeo } from './productView';

const status = getById('sheetStatus');
const placeholder = status.querySelector('h1')
  ? '<div class="sheet-top"><div class="sheet-img-box skeleton-box"></div><span class="skeleton-line h-lg"></span></div>'
  : status.innerHTML;
let request = 0;

export async function showProduct() {
  const version = ++request;
  const slug = location.pathname.split('/')[2] ?? '';
  const active = () => version === request && document.body.dataset.page === 'product';
  const data = document.getElementById('productData');
  const embedded: ApiProduct | null = JSON.parse(data?.textContent || 'null');
  data?.remove();
  const back = getById<HTMLAnchorElement>('backCatalog');
  back.href = history.state?.catalogUrl ?? '/catalogo';
  back.textContent = history.state?.catalogUrl ? 'Volver al catálogo' : 'Catálogo';
  getById('sheetProduct').hidden = true;
  renderRelated([]);
  status.hidden = false;
  if (!embedded && !status.querySelector('h1')) status.innerHTML = placeholder;
  try {
    const product = slug ? await fetchProduct(slug, embedded) : null;
    if (!active()) return;
    if (product) {
      renderProduct(product);
      if (!document.querySelector('link[rel="canonical"]')) {
        document.querySelector('meta[name="robots"]')?.remove();
        document.querySelector('title')?.remove();
        updateProductSeo(product);
      }
      getById<HTMLAnchorElement>('waCard').href = getById<HTMLAnchorElement>('mWaLink').href;
      getById<HTMLAnchorElement>('mailCard').href = getById<HTMLAnchorElement>('mMailLink').href;
      if (product.categoryId) {
        void fetchRelated(product.id, product.categoryId).then(rows => {
          if (active()) renderRelated(rows);
        }).catch(error => console.warn('Related products unavailable', error));
      }
    } else {
      document.title = 'Producto no encontrado | Celex';
      status.textContent = 'Producto no encontrado. Volvé al catálogo para consultar los instrumentos disponibles.';
    }
  } catch (error) {
    if (!active()) return;
    console.error(error);
    status.innerHTML = 'No se pudo cargar el producto. <a href="">Reintentar</a>';
  }
}
