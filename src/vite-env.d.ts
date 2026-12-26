/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_IMAGE_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface CatalogPreloadPayload {
  products?: Promise<Response>;
  categories?: Promise<Response>;
  tags: Promise<Response>;
  brands: Promise<Response>;
  industries: Promise<Response>;
}

interface Window {
  __CELEX_FEATURED__?: Promise<Response>;
  __CELEX_CATALOG_PRELOAD__?: CatalogPreloadPayload;
}
