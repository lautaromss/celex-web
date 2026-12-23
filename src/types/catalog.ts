import type { ApiProduct, ApiBrand, ApiProductImage } from './liveCatalog';

export type CategoryId = 'medicion' | 'optica';
export type CatalogSort = 'position' | 'brand' | 'sku' | 'name';

export type ProductImageInput = Omit<ApiProductImage, 'id' | 'product_id'>;

export interface ProductInput {
  sku: string;
  name: string;
  brand: string;
  category: CategoryId | null;
  subcategories: string[];
  images?: ProductImageInput[];
  description: string;
  characteristics: string;
  industries: string[];
  published: boolean;
  featured: boolean;
}

export interface Product extends Omit<ProductInput, 'images'> {
  image: string;
  id: number;
  source: ApiProduct;
}

export interface Subcategory {
  id: string;
  name: string;
  category: CategoryId;
}

export interface Industry {
  id: string;
  name: string;
}

export interface CatalogData {
  products: Product[];
  subcategories: Subcategory[];
  industries: Industry[];
  brands: ApiBrand[];
  roots: Record<CategoryId, number>;
}
