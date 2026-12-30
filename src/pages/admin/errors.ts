import { ApiError } from '../../api/client';

interface ZodIssueLike {
  code?: unknown;
  path?: unknown;
  message?: unknown;
  maximum?: unknown;
  minimum?: unknown;
  origin?: unknown;
  type?: unknown;
  format?: unknown;
  validation?: unknown;
}

const FIELD_LABELS: Record<string, string> = {
  name: 'Nombre',
  slug: 'Slug',
  sku: 'SKU',
  type: 'Tipo',
  description: 'Descripción',
  characteristics: 'Características técnicas',
  website_url: 'Sitio web',
  image_url: 'Logo',
  images: 'Imágenes',
  url: 'URL',
  alt_text: 'Texto alternativo',
  parent_id: 'Categoría padre',
  brand_id: 'Marca',
  category_ids: 'Subcategorías',
  industry_ids: 'Industrias',
  tag_ids: 'Etiquetas',
  sort_position: 'Posición',
  published: 'Publicado',
  featured: 'Destacado',
};

const FALLBACK_VALIDATION_MESSAGE = 'Revisá los campos, la longitud del texto y las URL.';

function formatPath(path: unknown): string {
  if (!Array.isArray(path) || path.length === 0) return '';
  const parts: string[] = [];
  for (let i = 0; i < path.length; i += 1) {
    const seg = path[i];
    if (typeof seg === 'string') {
      parts.push(FIELD_LABELS[seg] ?? seg);
    } else if (typeof seg === 'number' && Number.isInteger(seg) && seg >= 0) {
      if (parts.length > 0) {
        parts[parts.length - 1] = `${parts[parts.length - 1]} #${seg + 1}`;
      } else {
        parts.push(`#${seg + 1}`);
      }
    }
  }
  return parts.join(' · ');
}

function formatIssueReason(issue: ZodIssueLike): string {
  const code = typeof issue.code === 'string' ? issue.code : '';
  const message = typeof issue.message === 'string' ? issue.message : '';
  const origin =
    typeof issue.origin === 'string'
      ? issue.origin
      : typeof issue.type === 'string'
        ? issue.type
        : '';
  const lastField =
    Array.isArray(issue.path) && issue.path.length > 0
      ? issue.path[issue.path.length - 1]
      : undefined;

  if (code === 'too_big') {
    const max = typeof issue.maximum === 'number' ? issue.maximum : undefined;
    if (origin === 'array') {
      return max !== undefined ? `supera el máximo de ${max} elementos` : 'demasiados elementos';
    }
    if (origin === 'number') {
      return max !== undefined ? `no puede superar ${max}` : 'valor demasiado alto';
    }
    return max !== undefined
      ? `supera el máximo de ${max} caracteres`
      : 'supera la longitud máxima permitida';
  }

  if (code === 'too_small') {
    const min = typeof issue.minimum === 'number' ? issue.minimum : undefined;
    if (origin === 'array') {
      return min !== undefined
        ? `requiere al menos ${min} ${min === 1 ? 'elemento' : 'elementos'}`
        : 'faltan elementos';
    }
    if (origin === 'number') {
      return min !== undefined ? `debe ser al menos ${min}` : 'valor demasiado bajo';
    }
    if (min === 1 || min === undefined) {
      return 'es obligatorio';
    }
    return `requiere al menos ${min} caracteres`;
  }

  if (code === 'invalid_format' || code === 'invalid_string') {
    const format =
      typeof issue.format === 'string'
        ? issue.format
        : typeof issue.validation === 'string'
          ? issue.validation
          : '';
    if (
      format === 'url' ||
      lastField === 'website_url' ||
      lastField === 'image_url' ||
      lastField === 'url'
    ) {
      return 'debe ser una URL válida (http:// o https://)';
    }
    if (lastField === 'slug') {
      return 'solo permite minúsculas, números y guiones';
    }
    return 'tiene un formato inválido';
  }

  if (code === 'invalid_type') {
    return 'tiene un valor inválido';
  }

  if (code === 'unrecognized_keys') {
    return 'contiene campos no permitidos';
  }

  if (/duplicate/i.test(message)) {
    return 'contiene elementos duplicados';
  }
  if (/only one image can be primary/i.test(message)) {
    return 'solo puede haber una imagen principal';
  }
  if (/at least one field/i.test(message)) {
    return 'enviá al menos un campo para guardar';
  }
  if (/url/i.test(message)) {
    return 'debe ser una URL válida (http:// o https://)';
  }

  return 'valor inválido';
}

export function formatZodIssues(details: unknown): string | null {
  if (!details || typeof details !== 'object') return null;
  const rawIssues = (details as { issues?: unknown }).issues;
  if (!Array.isArray(rawIssues) || rawIssues.length === 0) return null;

  const formatted: string[] = [];
  for (const item of rawIssues) {
    if (!item || typeof item !== 'object') continue;
    const issue = item as ZodIssueLike;
    const field = formatPath(issue.path);
    const reason = formatIssueReason(issue);
    const entry = field ? `${field}: ${reason}` : reason;
    if (!formatted.includes(entry)) {
      formatted.push(entry);
    }
  }

  if (formatted.length === 0) return null;
  const maxShown = 3;
  const shown = formatted.slice(0, maxShown).join('; ');
  const extra = formatted.length > maxShown ? ` (+${formatted.length - maxShown} más)` : '';
  return `${shown}${extra}.`;
}

function getApiErrorCode(details: unknown): string | null {
  if (!details || typeof details !== 'object') return null;
  const err = (details as { error?: unknown }).error;
  return typeof err === 'string' ? err : null;
}

export function getErrorMessage(
  error: unknown,
  fallback: string,
  conflictMessage?: string,
): string {
  if (error instanceof ApiError) {
    if (error.status === 409) {
      if (getApiErrorCode(error.details) === 'Category still has assigned products') {
        return 'Esta subcategoría todavía tiene productos asignados. Desvinculalos antes de eliminarla.';
      }
      return (
        conflictMessage ??
        'Ya existe un registro con ese identificador o tiene relaciones pendientes.'
      );
    }
    if (error.status === 400) {
      return formatZodIssues(error.details) ?? FALLBACK_VALIDATION_MESSAGE;
    }
    if (error.status === 401) {
      return 'Tu sesión venció. Copiá tus cambios y recargá para volver a iniciar sesión.';
    }
    if (error.status === 403) {
      return 'No tenés permiso para realizar esta acción.';
    }
    return fallback;
  }
  return error instanceof Error && error.message ? error.message : fallback;
}
