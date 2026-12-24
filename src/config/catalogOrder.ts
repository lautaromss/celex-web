import type { ApiCategory, ApiProduct } from '../types/liveCatalog';

export function byPosition(a: { sort_position: number; id: number }, b: typeof a) {
  return a.sort_position - b.sort_position || a.id - b.id;
}

// Match the PDF's depth-first tree and its deepest, earliest assignment rule.
// Product positions are compared only within a section, before pagination.
export function catalogOrder(categories: ApiCategory[]) {
  const children = new Map<number | null, ApiCategory[]>();
  for (const node of [...categories].sort(byPosition)) {
    const siblings = children.get(node.parent_id) ?? [];
    siblings.push(node);
    children.set(node.parent_id, siblings);
  }
  const ordered: ApiCategory[] = [];
  const rank = new Map<number, number>();
  const depth = new Map<number, number>();
  function visit(parent: number | null, level: number) {
    for (const node of children.get(parent) ?? []) {
      if (rank.has(node.id)) continue;
      rank.set(node.id, ordered.length);
      depth.set(node.id, level);
      ordered.push(node);
      visit(node.id, level + 1);
    }
  }
  visit(null, 0);
  function primary(ids: number[]) {
    let best = -1;
    for (const id of ids) {
      const level = depth.get(id);
      if (level === undefined) continue;
      if (best < 0 || level > depth.get(best)! ||
          (level === depth.get(best) && rank.get(id)! < rank.get(best)!)) best = id;
    }
    return rank.get(best) ?? ordered.length;
  }
  function compare(a: ApiProduct, b: ApiProduct) {
    return primary(a.category_ids) - primary(b.category_ids) ||
      a.sort_position - b.sort_position || b.id - a.id;
  }
  return { ordered, primary, compare };
}
