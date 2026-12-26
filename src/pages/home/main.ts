import { productPath } from '../catalog/productPath';
import { industrySlugs } from '../../config/industryLinks';
import '../../styles/home.css';
import { CACHE_MS, fetchFeaturedProducts, homepageIndustries } from '../../api/liveCatalogApi';
import { buildMailtoUrl, buildWhatsAppUrl } from '../../utils/contact';
import { escapeHtml, getById, queryAll } from '../../utils/dom';

type FeaturedProduct = Awaited<ReturnType<typeof fetchFeaturedProducts>>[number];

const HERO_LABELS = [
  'Showroom Técnico · Medición y Meteorología',
  'Showroom Técnico · Óptica y Barometría',
] as const;

function initHeroSlider(): void {
  const scenes = queryAll<HTMLElement>('.hero-scene');
  const panels = queryAll<HTMLElement>('.banner-panel');
  const slideIdx = getById('slideIdx');
  const slideFill = getById('slideFill');
  const sceneLabel = getById('sceneLabel');
  const prevBtn = getById<HTMLButtonElement>('prevSlide');
  const nextBtn = getById<HTMLButtonElement>('nextSlide');

  let current = 0;

  const goSlide = (next: number): void => {
    current = (next + scenes.length) % scenes.length;
    scenes.forEach((scene, index) => scene.classList.toggle('active', index === current));
    panels.forEach((panel, index) => {
      panel.hidden = index !== current;
    });
    slideIdx.textContent = `0${current + 1}`;
    slideFill.style.transform = `translateX(${current * 100}%)`;
    sceneLabel.textContent = HERO_LABELS[current] ?? '';
  };

  prevBtn.addEventListener('click', () => goSlide(current - 1));
  nextBtn.addEventListener('click', () => goSlide(current + 1));
}

function initContactInquiryContext(): {
  selectProductInquiry: (modelLabel: string) => void;
} {
  const waCard = getById<HTMLAnchorElement>('waCard');
  const mailCard = getById<HTMLAnchorElement>('mailCard');
  const inquiryContext = getById('inquiryContext');
  const inquiryText = getById('inquiryText');
  const clearCtx = getById<HTMLButtonElement>('clearCtx');

  const resetContactLinks = (): void => {
    waCard.href = buildWhatsAppUrl();
    mailCard.href = buildMailtoUrl('Consulta comercial - Celex Group');
    inquiryContext.classList.remove('show');
  };

  const selectProductInquiry = (modelLabel: string): void => {
    const message = `Hola Celex, quisiera consultar disponibilidad y cotización mayorista para: ${modelLabel}.`;
    waCard.href = buildWhatsAppUrl(message);
    mailCard.href = buildMailtoUrl(`Consulta: ${modelLabel}`, message);
    inquiryText.innerHTML = `Consulta prearmada para <strong>${escapeHtml(modelLabel)}</strong>: elegí WhatsApp o Correo electrónico para enviarla directamente.`;
    inquiryContext.classList.add('show');
  };

  clearCtx.addEventListener('click', resetContactLinks);
  return { selectProductInquiry };
}

function renderFeaturedCard(product: FeaturedProduct): string {
  const modelLabel = product.sku && !product.name.includes(product.sku)
    ? `${product.sku} ${product.name}`
    : product.name;
  const productHref = productPath(product);
  const image = product.imageUrl
    ? `<img src="${escapeHtml(product.imageUrl)}" alt="${escapeHtml(product.imageAlt)}" loading="lazy" />`
    : '<span>Imagen no disponible</span>';

  return `
    <article class="product-card">
      <a href="${escapeHtml(productHref)}" class="product-stage" aria-label="Ver ficha de ${escapeHtml(product.name)}">
        ${image}
      </a>
      <div class="product-info">
        <div class="product-code">${escapeHtml(product.sku)} <span>${escapeHtml(product.category ?? '')}</span></div>
        <h3 class="product-name"><a href="${escapeHtml(productHref)}" class="product-name-link">${escapeHtml(product.name)}</a></h3>
        <p class="product-spec">${escapeHtml(product.description)}</p>
        <div class="product-actions">
          <a href="${escapeHtml(productHref)}" class="product-detail-link">Ver ficha →</a>
          <a href="#contacto" class="product-action" data-model="${escapeHtml(modelLabel)}">Consultar →</a>
        </div>
      </div>
    </article>
  `;
}

async function initFeaturedProducts(
  onSelectInquiry: (modelLabel: string) => void,
): Promise<void> {
  const grid = getById('featuredProductsGrid');

  grid.innerHTML = `<div class="products-status">Cargando productos destacados…</div>`;

  try {
    const products = await fetchFeaturedProducts();

    if (products.length === 0) {
      grid.innerHTML = `<div class="products-status">No hay productos destacados disponibles en este momento.</div>`;
      return;
    }

    grid.innerHTML = products.map(renderFeaturedCard).join('');

    queryAll<HTMLAnchorElement>('.product-action', grid).forEach((link) => {
      link.addEventListener('click', () => {
        const model = link.dataset.model;
        if (model) {
          onSelectInquiry(model);
        }
      });
    });
  } catch (error) {
    refreshAt = 0;
    console.error('Error loading featured products:', error);
    grid.innerHTML = `<div class="products-status">No pudimos cargar los productos destacados. Intentá recargar la página o explorá el catálogo completo.</div>`;
  }
}

async function orderSectors() {
  const grid = document.querySelector('.sector-grid');
  if (!grid) return;
  const industries = await homepageIndustries();
  const rank = (card: HTMLAnchorElement) => {
    const slugs = industrySlugs(new URL(card.href).searchParams.get('industry') ?? '');
    const index = industries.findIndex(i => slugs.includes(i.slug));
    return index < 0 ? Infinity : index;
  };
  const cards = [...grid.querySelectorAll<HTMLAnchorElement>('.sector-card')];
  grid.append(...cards.sort((a, b) => rank(a) - rank(b)));
}

let inquiry: ReturnType<typeof initContactInquiryContext> | undefined;
let refreshAt = 0;

export function showHome() {
  if (!inquiry) {
    initHeroSlider();
    inquiry = initContactInquiryContext();
  }
  if (Date.now() < refreshAt) return;
  refreshAt = Date.now() + CACHE_MS;
  // Retain the static cards in their original order if the API is offline.
  void orderSectors().catch(() => {});
  void initFeaturedProducts(inquiry.selectProductInquiry);
}
