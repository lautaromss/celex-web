import type { ApiProduct, ApiBrand, ApiProductImage, ApiCategory, ApiTag } from './liveCatalog';

export type CategoryId = 'medicion' | 'optica';
export type CatalogSort = 'position' | 'brand' | 'sku' | 'name';

export type ProductImageInput = Omit<ApiProductImage, 'id' | 'product_id'>;

export interface ProductInput {
  sku: string;
  name: string;
  slug?: string;
  brand: string;
  category: CategoryId | null;
  subcategories: string[];
  images?: ProductImageInput[];
  tagIds?: number[];
  description: string;
  characteristics: string;
  industries: string[];
  published: boolean;
  featured: boolean;
}

export interface Product extends Omit<ProductInput, 'images' | 'slug'> {
  slug: string;
  image: string;
  id: number;
  source: ApiProduct;
}

export interface Subcategory {
  parentId: number;
  id: string;
  name: string;
  slug: string;
  category: CategoryId;
}

export interface Industry {
  id: string;
  name: string;
  slug: string;
}

export interface BrandInput {
  name: string;
  slug?: string;
  description: string | null;
  website_url: string | null;
  image_url: string | null;
}

export interface CatalogData {
  products: Product[];
  categories: ApiCategory[];
  tags: ApiTag[];
  families: Subcategory[];
  subcategories: Subcategory[];
  industries: Industry[];
  brands: ApiBrand[];
  roots: Record<CategoryId, number>;
}
