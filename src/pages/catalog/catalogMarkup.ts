import { catalogCardUrl } from '../../api/imageUrl';
import type { CatalogCategoryNode, CatalogProduct } from '../../types/liveCatalog';
import { escapeHtml } from '../../utils/dom';
import { catalogPath, pageLinks } from './catalogSeo';
import { productPath } from './productPath';

const HERO_SHORT_LABELS: Record<string, string> = {
  'instrumentos-de-medicion': 'Medición',
  'instrumentos-opticos': 'Óptica',
};

export function heroLinks(roots: CatalogCategoryNode[], total: number, selected: number | null) {
  const buttons = [
    `<a href="/catalogo" class="hero-cat-btn ${selected === null ? 'active' : ''}" data-hero-cat-id="all">Todos (${total})</a>`,
    ...roots.map((root) => {
      const label = HERO_SHORT_LABELS[root.slug] ?? root.name;
      const active = selected === root.id;
      return `<a href="${catalogPath(root)}" class="hero-cat-btn ${active ? 'active' : ''}" data-hero-cat-id="${root.id}">${escapeHtml(label)} (${root.count})</a>`;
    }),
  ];

  return buttons.join('');
}

export function categoryLinks(roots: CatalogCategoryNode[], total: number, selected: number | null,
  activePath: Set<number>, legacy = false) {
  function branch(nodes: CatalogCategoryNode[], depth: number): string {
    return nodes.map(node => {
      // A family with a single visible type already shows all its products.
      const singleType = depth === 1 && node.children.length === 1 && node.children[0]?.count === node.count;
      const active = node.id === selected || (singleType && node.children[0]?.id === selected);
      const open = depth === 0 || (selected !== null && activePath.has(node.id));
      const family = depth > 0 && node.children.length > 0 && !singleType;
      const link = `<a href="${catalogPath(node)}" class="${depth ? 'subcat-btn' : 'cat-radio'}${active ? ' active' : ''}${family ? ' family-btn' : ''}"
        data-cat-id="${node.id}" ${family ? 'aria-expanded="' + !!open + '"' : ''}
        ${active ? 'aria-current="true"' : ''}>
          <span>${escapeHtml(node.name)}</span><span class="cnt">${node.count}</span>
        </a>`;
      if (!open || !node.children.length || singleType) return link;
      return link + `<div class="subcat-list">
        ${family ? `<a href="${catalogPath(node)}" class="subcat-btn view-all" data-cat-id="${node.id}">Ver todos</a>` : ''}
        ${branch(node.children, depth + 1)}
      </div>`;
    }).join('');
  }
  return `
    <a href="/catalogo" class="cat-radio ${selected === null && !legacy ? 'active' : ''}" data-cat-id="all">
      <span>Todos los instrumentos</span><span class="cnt">${total}</span>
    </a>
    ${branch(roots, 0)}`;
}

type Card = Pick<CatalogProduct, 'id' | 'name' | 'slug' | 'sku' | 'brandName' | 'primaryCategoryLabel' |
  'descriptionHtml' | 'images' | 'industryIds' | 'industryNames'>;

export function renderProductCard(product: Card, imageBase: string): string {
  const pillHtml = product.primaryCategoryLabel
    ? `<span class="cat-pill-tag">${escapeHtml(product.primaryCategoryLabel)}</span>`
    : '';

  const cover = product.images[0];
  const imgHtml = cover
    ? `<img src="${escapeHtml(catalogCardUrl(cover.url, imageBase))}" data-original="${escapeHtml(cover.url)}" alt="${escapeHtml(cover.alt)}" loading="lazy" />`
    : `<span class="product-img-fallback">Sin imagen</span>`;

  const codeRowParts: string[] = [];
  if (product.sku) {
    codeRowParts.push(`<span>${escapeHtml(product.sku)}</span>`);
  }
  if (product.brandName) {
    codeRowParts.push(`<span class="brand-tag">${escapeHtml(product.brandName)}</span>`);
  }
  const codeRowHtml =
    codeRowParts.length > 0
      ? `<div class="product-code">${codeRowParts.join('')}</div>`
      : '';

  const descHtml = product.descriptionHtml
    ? `<div class="product-spec">${product.descriptionHtml}</div>`
    : '';

  const industryTagsHtml =
    product.industryIds.length > 0
      ? `
        <div class="industry-tags">
          ${product.industryIds
            .slice(0, 3)
            .map((indId, index) => {
              const name = product.industryNames[index] ?? '';
              return `<button type="button" class="ind-tag" data-ind-id="${indId}">${escapeHtml(name)}</button>`;
            })
            .join('')}
        </div>
      `
      : '';

  return `
    <article class="product-card">
      <a id="product-photo-${product.id}" href="${productPath(product)}" class="product-stage" data-quote-id="${product.id}">
        <span class="product-stage-label">Ver ficha de ${escapeHtml(product.name)}</span>
        ${pillHtml}
        ${imgHtml}
      </a>
      <div class="product-info">
        ${codeRowHtml}
        <h3 class="product-name"><a id="product-name-${product.id}" href="${productPath(product)}" data-quote-id="${product.id}">${escapeHtml(product.name)}</a></h3>
        ${descHtml}
        ${industryTagsHtml}
        <div class="product-footer">
          <a id="product-quote-${product.id}" href="${productPath(product)}" class="quote-trigger" data-quote-id="${product.id}">Ver ficha y cotizar →</a>
        </div>
      </div>
    </article>
  `;
}

export function paginationLinks(page: number, pages: number, href: (n: number) => string) {
  function arrow(previous: boolean, shortcut: boolean) {
    const n = page + (previous ? -1 : 1);
    const id = shortcut ? ` id="${previous ? 'previousPage' : 'nextPage'}"` : '';
    const target = n < 1 || n > pages ? 'aria-disabled="true"' : `href="${escapeHtml(href(n))}"`;
    return `<a${id} aria-label="Página ${previous ? 'anterior' : 'siguiente'}" data-page="${n}" ${target}>${previous ? '←' : '→'}</a>`;
  }
  return {
    shortcuts: arrow(true, true) + arrow(false, true),
    navigation: arrow(true, false) + pageLinks(page, pages, href) + arrow(false, false),
  };
}
