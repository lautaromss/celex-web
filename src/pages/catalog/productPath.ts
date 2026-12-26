export function productPath(product: { slug: string; id: number }) {
  return '/producto/' + encodeURIComponent(product.slug.trim() || String(product.id));
}
