export const SLUG_MAX_LENGTH = 200;
export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const SLUG_FORMAT_ERROR =
  'El slug solo puede contener letras minúsculas, números y guiones (sin espacios ni acentos, máx. 200 caracteres).';

export function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/^-+|-+$/g, '');
}

export function isValidSlug(value: string): boolean {
  return value.length > 0 && value.length <= SLUG_MAX_LENGTH && SLUG_PATTERN.test(value);
}

export function subcategorySlugPrefix(
  hasFamiliesTree: boolean,
  parentFamilySlug?: string | null,
): string {
  if (!hasFamiliesTree) return '';
  if (!parentFamilySlug) return 'familia-';
  const stem = parentFamilySlug.replace(/^familia-/, '');
  return stem ? `tipo-${stem}-` : 'tipo-';
}
