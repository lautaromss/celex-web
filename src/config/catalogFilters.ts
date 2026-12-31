import type { ApiCategory, ApiTag } from '../types/liveCatalog';

const reading = {
  key: 'lectura', label: 'Tipo de lectura',
  choices: { analogicos: 'Analógico', digitales: 'Digital' },
};

interface Rule {
  scope: string;
  inherit?: boolean;
  key: string;
  label: string;
  choices: Record<string, string>;
}

// Slugs are stable across environments. A tag such as "digitales" has different
// meanings in different branches, so the scope is part of the definition.
const baseMaterial = {
  key: 'base', label: 'Material de base',
  choices: { 'base-de-madera': 'Madera', 'base-de-plastico': 'Plástico', 'base-de-acrilico': 'Acrílico' },
};

const rules: Rule[] = [
  { ...reading, scope: 'familia-termometros', inherit: true },
  { ...reading, scope: 'tipo-meteorologia-estaciones-meteorologicas' },
  { ...reading, scope: 'tipo-higrometros-y-medidores-de-humedad-termohigrometros' },
  { ...baseMaterial, scope: 'tipo-termometros-de-ambiente-y-ventana' },
  { ...baseMaterial, scope: 'tipo-termometros-de-ambiente' },
  {
    scope: 'lupas', inherit: true, key: 'luz', label: 'Iluminación',
    choices: { 'con-luz-led': 'Con luz LED' },
  },
  {
    scope: 'tipo-telescopios-y-accesorios-oculares-para-telescopios',
    key: 'ocular', label: 'Tipo de ocular',
    choices: { huygens: 'Huygens', kellner: 'Kellner', 'super-plossl': 'Super Plössl', digitales: 'Digital' },
  },
];

export function hasFamilies(categories: ApiCategory[]): boolean {
  const children = new Set(categories.filter(c => c.parent_id !== null).map(c => c.id));
  return categories.some(c => c.parent_id !== null && children.has(c.parent_id));
}

export function categoryPath(categories: ApiCategory[], id: number): ApiCategory[] {
  const path: ApiCategory[] = [];
  let node = categories.find(c => c.id === id);
  while (node && !path.includes(node)) {
    path.unshift(node);
    const parent = node.parent_id;
    node = categories.find(c => c.id === parent);
  }
  return path;
}

export function scopedFilters(data: { categories: ApiCategory[]; tags: ApiTag[] }, id: number | null) {
  if (!id || !hasFamilies(data.categories)) return [];
  const path = categoryPath(data.categories, id);
  return rules.filter(rule => path.some(c =>
    c.slug === rule.scope && (rule.inherit || c.id === id),
  )).map(rule => ({
    key: rule.key,
    label: rule.label,
    options: Object.entries(rule.choices).flatMap(([slug, label]) => {
      const tag = data.tags.find(t => t.slug === slug);
      return tag ? [{ id: tag.id, slug, label }] : [];
    }),
  })).filter(group => group.options.length);
}
