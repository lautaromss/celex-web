import { apiClient } from './client';

export interface CatalogueStatus {
  status: 'ready' | 'pending' | 'generating' | 'failed';
  available: boolean;
  pending_changes: boolean;
  last_generated_at: string | null;
  last_change_at: string;
  next_automatic_generation_at: string | null;
  data_version: number;
  generated_version: number;
  product_count: number | null;
  page_count: number | null;
  pdf_bytes: number | null;
  manual_attempts_today: number;
  browser_ms_today: number;
  last_duration_ms: number | null;
  missing_product_ids: number[];
  missing_brand_ids: number[];
  last_error: string | null;
}

export const cataloguePdf = {
  status: () => apiClient.get<CatalogueStatus>('/admin/catalogue/status'),
  generate: () => apiClient.post<CatalogueStatus>('/admin/catalogue/generate', {}),
};
