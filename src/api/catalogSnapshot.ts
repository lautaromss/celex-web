import { byPosition, catalogOrder } from '../config/catalogOrder';
import { categoryPath } from '../config/catalogFilters';
import type {
  ApiBrand, ApiCategory, ApiIndustry, ApiProduct, ApiTag,
  CatalogCategoryNode, CatalogProduct, LiveCatalogSnapshot,
} from '../types/liveCatalog';
import { extractPlainText, normalizeProductText, sanitizeProductHtml } from '../utils/sanitize';
import {
  catalogImages, categoryLabel, EXCLUDED_CATEGORY_SLUGS, EXCLUDED_INDUSTRY_SLUGS,
} from './liveCatalogApi';

function buildCategoryHelpers(categories: ApiCategory[]): {
  childrenByParent: Map<number, ApiCategory[]>;
  descendants: Map<number, Set<number>>;
} {
  const childrenByParent = new Map<number, ApiCategory[]>();

  for (const cat of categories) {
    const parentKey = cat.parent_id ?? 0;
    const siblings = childrenByParent.get(parentKey);
    if (siblings) siblings.push(cat);
    else childrenByParent.set(parentKey, [cat]);
  }

  for (const siblings of childrenByParent.values()) {
    siblings.sort(byPosition);
  }

  const descendants = new Map<number, Set<number>>();
  const collectDescendants = (id: number, visited = new Set<number>()): Set<number> => {
    const cached = descendants.get(id);
    if (cached) return cached;
    const set = new Set<number>([id]);
    visited.add(id);
    for (const child of childrenByParent.get(id) ?? []) {
      if (visited.has(child.id)) continue;
      for (const descId of collectDescendants(child.id, visited)) {
        set.add(descId);
      }
    }
    descendants.set(id, set);
    return set;
  };

  for (const cat of categories) {
    collectDescendants(cat.id);
  }

  return { childrenByParent, descendants };
}

interface Rows {
  rawProducts: ApiProduct[];
  rawCategories: ApiCategory[];
  rawBrands: ApiBrand[];
  rawIndustries: ApiIndustry[];
  tags: ApiTag[];
}

export function buildSnapshot({ rawProducts, rawCategories, rawBrands, rawIndustries, tags }: Rows): LiveCatalogSnapshot {
  const tagById = new Map(tags.map((tag) => [tag.id, tag]));
  const brandById = new Map<number, ApiBrand>(rawBrands.map((b) => [b.id, b]));
  const visibleIndustries = rawIndustries
    .filter((ind) => !EXCLUDED_INDUSTRY_SLUGS.has(ind.slug.toLowerCase()))
    .sort(byPosition);
  const industryById = new Map<number, ApiIndustry>(visibleIndustries.map((i) => [i.id, i]));

  const order = catalogOrder(rawCategories);
  const { childrenByParent, descendants } =
    buildCategoryHelpers(rawCategories);

  const products: CatalogProduct[] = rawProducts
    .filter((item) => item.published !== false)
    .sort(order.compare)
    .map((item) => {
      const brand = item.brand_id !== null ? (brandById.get(item.brand_id) ?? null) : null;
      const validIndustryIds = visibleIndustries.filter(i => item.industry_ids.includes(i.id)).map(i => i.id);
      const industryNames = validIndustryIds
        .map((id) => industryById.get(id)?.name ?? '')
        .filter((name) => name.length > 0);

      const descriptionHtml = sanitizeProductHtml(item.description);
      const descriptionText = extractPlainText(descriptionHtml.replace(/<br\s*\/?>|<\/(?:p|li)>/gi, ' '));
      const sku = item.sku?.trim() || null;
      const tagIds = (item.tag_ids ?? []).filter((id) => tagById.has(id));
      const characteristics = normalizeProductText(item.characteristics).trim() || null;
      const primaryCategoryLabel = categoryLabel(order, item.category_ids);

      const categoryNamesText = item.category_ids
        .flatMap(id => categoryPath(rawCategories, id))
        .map(c => c.slug === 'familia-dataloggers' ? c.name + ' Registradores de datos' : c.name)
        .join(' ');

      const searchText = [
        sku ?? '',
        item.name,
        brand?.name ?? '',
        descriptionText,
        characteristics ?? '',
        categoryNamesText,
        ...tagIds.map((id) => tagById.get(id)?.name),
        industryNames.join(' '),
      ]
        .join(' ')
        .toLowerCase()
        .normalize('NFD')
        .replace(/\p{M}/gu, '');

      return {
        id: item.id,
        sort_position: item.sort_position,
        legacyId: item.legacy_id,
        name: item.name,
        slug: item.slug,
        sku,
        brandId: brand?.id ?? null,
        brandName: brand?.name ?? null,
        categoryIds: item.category_ids,
        tagIds,
        categoryId: order.ordered[order.primary(item.category_ids)]?.id,
        primaryCategoryLabel,
        industryIds: validIndustryIds,
        industryNames,
        images: catalogImages(item),
        descriptionHtml,
        descriptionText,
        characteristics,
        featured: item.featured,
        searchText,
      };
    });

  const countForCategory = (categoryId: number): number => {
    const allowed = descendants.get(categoryId);
    if (!allowed) return 0;
    return products.filter((p) => p.categoryIds.some((id) => allowed.has(id))).length;
  };

  function branch(parentId: number): CatalogCategoryNode[] {
    return (childrenByParent.get(parentId) ?? [])
      .filter(c => !EXCLUDED_CATEGORY_SLUGS.has(c.slug))
      .map(c => ({
        id: c.id, name: c.name, slug: c.slug, parentId: c.parent_id,
        count: countForCategory(c.id), children: branch(c.id),
      }))
      .filter(node => node.count > 0);
  }
  const categoryTree = branch(0);

  const brandsWithProducts = [...rawBrands]
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
    .filter((brand) => products.some((p) => p.brandId === brand.id));

  const industriesWithProducts = visibleIndustries.filter((industry) =>
    products.some((p) => p.industryIds.includes(industry.id)),
  );

  return {
    products,
    categories: rawCategories,
    tags: tags.sort((a, b) => a.name.localeCompare(b.name, 'es')),
    categoryTree,
    categoryDescendants: descendants,
    brands: brandsWithProducts,
    industries: industriesWithProducts,
  };
}
