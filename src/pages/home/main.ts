import '../../styles/home.css';
import { initHeader } from '../../components/header';
import { fetchFeaturedProducts } from '../../api/liveCatalogApi';
import { buildMailtoUrl, buildWhatsAppUrl } from '../../utils/contact';
import { escapeHtml, getById, queryAll } from '../../utils/dom';

type FeaturedProduct = Awaited<ReturnType<typeof fetchFeaturedProducts>>[number];

const HERO_LABELS = [
  'Showroom Técnico · CABA',
  'Medición y Control Ambiental',
  'Instrumentos Ópticos',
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
  const image = product.imageUrl
    ? `<img src="${escapeHtml(product.imageUrl)}" alt="${escapeHtml(product.imageAlt)}" loading="lazy" />`
    : '<span>Imagen no disponible</span>';

  return `
    <article class="product-card">
      <div class="product-stage">
        ${image}
      </div>
      <div class="product-info">
        <div class="product-code">${escapeHtml(product.sku)} <span>${escapeHtml(product.category ?? '')}</span></div>
        <h3 class="product-name">${escapeHtml(product.name)}</h3>
        <p class="product-spec">${escapeHtml(product.description)}</p>
        <a href="#contacto" class="product-action" data-model="${escapeHtml(modelLabel)}">Consultar disponibilidad →</a>
      </div>
    </article>
  `;
}

async function initFeaturedProducts(
  onSelectInquiry: (modelLabel: string) => void,
): Promise<void> {
  const grid = getById('featuredProductsGrid');
  const filters = document.querySelector<HTMLElement>('.catalog-controls .tab-group')!;
  const all = filters.querySelector<HTMLButtonElement>('.tab-btn')!;

  grid.innerHTML = `<div class="products-status">Cargando productos destacados…</div>`;

  try {
    const products = await fetchFeaturedProducts();
    all.textContent = `Destacados (${products.length})`;

    if (products.length === 0) {
      grid.innerHTML = `<div class="products-status">No hay productos destacados disponibles en este momento.</div>`;
      return;
    }

    grid.innerHTML = products.map(renderFeaturedCard).join('');
    const categories = new Set(products.map(product => product.category));
    if (categories.size > 1) {
      all.disabled = false;
      const cards = queryAll<HTMLElement>('.product-card', grid);
      const select = (button: HTMLButtonElement, category?: string | null): void => {
        for (const tab of queryAll<HTMLButtonElement>('.tab-btn', filters)) {
          tab.classList.toggle('active', tab === button);
          tab.setAttribute('aria-pressed', String(tab === button));
        }
        cards.forEach((card, i) => {
          card.classList.toggle('hidden', category !== undefined && products[i]?.category !== category);
        });
      };
      all.addEventListener('click', () => select(all));
      for (const category of categories) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'tab-btn';
        button.textContent = category ?? 'Otros';
        button.setAttribute('aria-pressed', 'false');
        button.addEventListener('click', () => select(button, category));
        filters.append(button);
      }

    }

    queryAll<HTMLAnchorElement>('.product-action', grid).forEach((link) => {
      link.addEventListener('click', () => {
        const model = link.dataset.model;
        if (model) {
          onSelectInquiry(model);
        }
      });
    });
  } catch (error) {
    console.error('Error loading featured products:', error);
    grid.innerHTML = `<div class="products-status">No pudimos cargar los productos destacados. Intentá recargar la página o explorá el catálogo completo.</div>`;
  }
}

function bootstrap(): void {
  initHeader();
  initHeroSlider();
  const { selectProductInquiry } = initContactInquiryContext();
  void initFeaturedProducts(selectProductInquiry);
}

bootstrap();
