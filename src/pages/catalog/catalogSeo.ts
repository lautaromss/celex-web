import { categoryPath } from '../../config/catalogFilters';
import type { ApiCategory } from '../../types/liveCatalog';
import { escapeHtml } from '../../utils/dom';

export const PRODUCTS_PER_PAGE = 24;

// Keep the public paths independent of the internal taxonomy prefixes.
const prefixes = ['meteorologia', 'higrometros-y-medidores-de-humedad',
  'registro-y-monitoreo-ambiental', 'relojes-y-temporizadores', 'instrumentos-para-sauna',
  'binoculares-monoculares-y-miras', 'microscopios-y-accesorios', 'telescopios-y-accesorios'];

export function catalogPath(category?: { slug: string }, page = 1) {
  let path = '/catalogo';
  if (category) {
    const prefix = prefixes.find(p => category.slug.startsWith('tipo-' + p + '-'));
    const slug = prefix ? category.slug.slice(prefix.length + 6) : category.slug.replace(/^(familia|tipo)-/, '');
    path += '/' + encodeURIComponent(slug);
  }
  return path + (page > 1 ? '?page=' + page : '');
}

export function isFiltered(params: URLSearchParams) {
  return ['cat', 'tag', 'f', 'brand', 'industry', 'q', 'sort', 'product'].some(k => params.has(k));
}

// The Worker and client use the same replacements for V1 paths and ?cat= links.
// Monoculares and Miras now have their original public paths at family level.
export const replacedCategories = new Map([
  ['tipo-termometros-de-ambiente-y-ventana', 'tipo-termometros-de-ambiente'],
  ['tipo-termometros-de-laboratorio-y-accesorios', 'tipo-termometros-para-laboratorio-y-uso-quimico'],
  ['tipo-termometros-para-piscina-y-bano-de-bebes', 'familia-termometros'],
  ['tipo-higrometros-y-medidores-de-humedad-higrometros-y-psicrometros', 'higrometros-y-medidores-de-humedad'],
  ['familia-meteorologia', 'familia-instrumentos-meteorologicos'],
  ['tipo-meteorologia-barometros-y-barotermohigrometros', 'familia-instrumentos-meteorologicos'],
  ['familia-registro-y-monitoreo-ambiental', 'familia-medidores-y-detectores-de-gases'],
  ['tipo-registro-y-monitoreo-ambiental-registradores-de-datos', 'familia-dataloggers'],
  ['tipo-lupas-de-pie-y-con-sujetador', 'tipo-lupas-de-pie'],
  ['tipo-lupas-manos-libres-y-para-anteojos', 'tipo-lupas-manos-libres'],
  ['familia-microscopios-y-accesorios', 'familia-microscopios'],
  ['familia-telescopios-y-accesorios', 'familia-telescopios'],
  ['familia-binoculares-monoculares-y-miras', 'familia-binoculares'],
  ['tipo-binoculares-monoculares-y-miras-monoculares', 'familia-monoculares'],
  ['tipo-binoculares-monoculares-y-miras-miras-telescopicas', 'familia-miras-telescopicas'],
]);

const introductions: Record<string, string> = {
  'instrumentos-de-medicion': 'Compará instrumentos para medir temperatura, humedad, presión y tiempo. Consultá por ventas mayoristas para comercios, laboratorios e industrias.',
  'instrumentos-opticos': 'Explorá lupas, microscopios, telescopios y binoculares. Consultá los aumentos y accesorios de cada modelo y pedí una cotización mayorista.',
  'familia-termometros': 'Elegí termómetros analógicos y digitales para ambientes, alimentos, refrigeración y laboratorios. Compará rangos de medición y pedí precios mayoristas.',
  'familia-estaciones-meteorologicas-y-sensores': 'Compará estaciones meteorológicas y encontrá sensores remotos compatibles con cada modelo.',
  'familia-instrumentos-meteorologicos': 'Encontrá barómetros, barotermohigrómetros, pluviómetros y anemómetros para el registro del clima.',
  'familia-dataloggers': 'Compará registradores de datos de temperatura y humedad para el seguimiento de condiciones ambientales y la cadena de frío.',
  'tipo-meteorologia-estaciones-meteorologicas': 'Compará estaciones meteorológicas analógicas y digitales según las variables que necesitás registrar. Consultá sensores compatibles y precios mayoristas.',
  'familia-microscopios': 'Explorá microscopios de bolsillo y telemicroscopios. Consultá aumentos antes de solicitar tu cotización.',
  'familia-accesorios-para-microscopios': 'Encontrá oculares y objetivos para microscopios. Consultá la compatibilidad con tu equipo.',
  'lupas': 'Elegí lupas de lectura, de bolsillo, de pie y manos libres. Compará aumentos y opciones de iluminación para tu comercio.',
};

export function catalogPresentation(categories: ApiCategory[], category: ApiCategory | undefined,
  page: number, filtered: boolean) {
  const path = category ? categoryPath(categories, category.id) : [];
  const family = path.at(-2);
  const name = category && family && ['familia-termometros', 'lupas', 'brujulas', 'familia-dataloggers', 'familia-telescopios'].includes(family.slug)
    ? family.name + ' ' + category.name.replace(/^[A-ZÁÉÍÓÚ]/, char =>
        /Galileo|Fresnel/.test(category.name) ? char : char.toLowerCase())
    : category?.name;
  const heading = name ?? 'Catálogo mayorista';
  const title = escapeHtml((name ? name + ' al por mayor' : 'Catálogo de Productos') +
    (page > 1 ? ' – Página ' + page : '') + ' — Celex Group S.R.L.');
  const intro = category && name
    ? introductions[category.slug] ?? name + ' al por mayor en Argentina. Consultá las fichas técnicas y solicitá una cotización a Celex.'
    : 'Explorá nuestros instrumentos de medición y óptica. Filtrá por categoría, marca o rubro industrial y consultá disponibilidad o cotización mayorista de forma directa.';
  const description = escapeHtml(intro);
  const url = 'https://www.celex.com.ar' + catalogPath(category, filtered ? 1 : page);
  const crumbs = [{ name: 'Inicio', href: '/' }, { name: 'Catálogo de Productos', href: '/catalogo' },
    ...path.map(c => ({ name: c.name, href: catalogPath(c) }))];
  const breadcrumb = crumbs.map((c, i) => i === crumbs.length - 1
    ? '<strong>' + escapeHtml(c.name) + '</strong>'
    : '<a href="' + c.href + '">' + escapeHtml(c.name) + '</a>').join(' <span>/</span> ');
  const head = `<title>${title}</title>
    <link rel="canonical" href="${url}">
    ${filtered ? '<meta name="robots" content="noindex,follow">' : ''}
    <meta name="description" content="${description}">
    <meta property="og:title" content="${title}">
    <meta property="og:description" content="${description}">
    <meta property="og:url" content="${url}">`;
  return { head, breadcrumb, heading: escapeHtml(heading) + '<span>.</span>', description };
}

export function resultsCount(total: number, start: number) {
  return total > PRODUCTS_PER_PAGE
    ? `Mostrando <strong>${start + 1}–${Math.min(total, start + PRODUCTS_PER_PAGE)}</strong> de ${total} instrumentos`
    : `<strong>${total}</strong> ${total === 1 ? 'instrumento' : 'instrumentos'}`;
}

export function pageLinks(page: number, pages: number, href: (n: number) => string) {
  const links: string[] = [];
  const center = Math.min(Math.max(page, 3), pages - 2);
  for (let n = 1; n <= pages; n++) {
    if (pages > 7 && n !== 1 && n !== pages && Math.abs(n - center) > 1) {
      if (Math.abs(n - center) === 2) links.push('<span aria-hidden="true">…</span>');
      continue;
    }
    links.push(`<a href="${escapeHtml(href(n))}" data-page="${n}" aria-label="Página ${n}"
      ${n === page ? 'aria-current="page"' : ''}>${n}</a>`);
  }
  return links.join('');
}
