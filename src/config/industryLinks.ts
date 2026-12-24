export const INDUSTRY_PARAM_ALIASES: Record<string, string[]> = {
  'laboratorio y quimica': ['laboratorios', 'quimica'],
  'petroleo, gas y mineria': ['oil-gas', 'minera'],
  'alimentos y refrigeracion': ['alimentos', 'refrigeracion'],
  agroindustria: ['agricultura'],
  'farmaceutica y veterinaria': ['farmaceutica', 'veterinaria'],
  'transporte y logistica': ['transporte'],
  opticas: ['optica'],
  'ferreteria industrial': ['ferreteria-industrial'],
  librerias: ['libreria'],
  'regalos empresariales': ['regalos-empresariales'],
};

export function normalizeKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}
export function industrySlugs(value: string) {
  const key = normalizeKey(value);
  return Object.hasOwn(INDUSTRY_PARAM_ALIASES, key) ? INDUSTRY_PARAM_ALIASES[key] ?? [] : [key];
}
