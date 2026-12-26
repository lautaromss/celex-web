import type { CategoryId } from '../types/catalog';

export const SITE_CONTACT = {
  companyName: 'Celex Group S.R.L.',
  whatsappNumber: '5491167357139',
  whatsappDisplay: '+54 9 11 6735-7139',
  email: 'info@celex.com.ar',
  phonePrimary: '+541145859012',
  phonePrimaryDisplay: '(011) 4585-9012',
  phoneSecondary: '+541121240262',
  phoneSecondaryDisplay: '(011) 2124-0262',
} as const;

export const CATEGORY_LABELS: Record<CategoryId, string> = {
  medicion: 'Instrumentos de Medición',
  optica: 'Instrumentos Ópticos',
};

export const CATEGORY_SHORT_LABELS: Record<CategoryId, string> = {
  medicion: 'Medición',
  optica: 'Óptica',
};

export const CATALOG_IMAGE_BASE_URL =
  import.meta.env.VITE_IMAGE_BASE_URL?.trim() ||
  (import.meta.env.DEV ? 'https://staging.celex.com.ar/api/images' : 'https://images.celex.com.ar');

const rawBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
export const API_CONFIG = { baseUrl: rawBaseUrl } as const;
