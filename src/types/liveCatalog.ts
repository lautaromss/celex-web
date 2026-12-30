export interface ApiProductImage {
  id: number;
  product_id: number;
  url: string;
  is_primary: boolean;
  sort_position: number;
  name: string | null;
  alt_text: string | null;
}

export type ApiProductCharacteristics =
  | string
  | number
  | boolean
  | Record<string, unknown>
  | unknown[]
  | null;

export interface ApiProduct {
  id: number;
  sort_position: number;
  legacy_id: number | null;
  updated_at?: string;
  type: string;
  name: string;
  slug: string;
  description: string | null;
  characteristics: ApiProductCharacteristics;
  published: boolean;
  featured: boolean;
  brand_id: number | null;
  sku: string | null;
  category_ids: number[];
  tag_ids?: number[];
  industry_ids: number[];
  images: ApiProductImage[];
}

export interface ApiCategory {
  id: number;
  name: string;
  slug: string;
  image_url: string | null;
  parent_id: number | null;
  sort_position: number;
}

export interface ApiBrand {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  website_url: string | null;
  image_url: string | null;
}

export interface ApiIndustry {
  id: number;
  name: string;
  slug: string;
  image_url: string | null;
  sort_position: number;
}

export interface ApiTag {
  id: number;
  name: string;
  slug: string;
}

export interface CatalogImage {
  url: string;
  alt: string;
}

export interface CatalogProduct {
  sort_position: number;
  id: number;
  legacyId: number | null;
  name: string;
  slug: string;
  sku: string | null;
  brandId: number | null;
  brandName: string | null;
  categoryIds: number[];
  tagIds: number[];
  categoryId: number | undefined;
  primaryCategoryLabel: string | null;
  industryIds: number[];
  industryNames: string[];
  images: CatalogImage[];
  descriptionHtml: string;
  descriptionText: string;
  characteristics: string | null;
  featured: boolean;
  searchText: string;
}

export interface CatalogCategoryNode {
  id: number;
  name: string;
  slug: string;
  parentId: number | null;
  count: number;
  children: CatalogCategoryNode[];
}

export interface LiveCatalogSnapshot {
  products: CatalogProduct[];
  categories: ApiCategory[];
  tags: ApiTag[];
  categoryTree: CatalogCategoryNode[];
  categoryDescendants: Map<number, Set<number>>;
  brands: ApiBrand[];
  industries: ApiIndustry[];
}
