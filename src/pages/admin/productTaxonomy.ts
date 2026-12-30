import { scopedFilters } from '../../config/catalogFilters';
import type { CatalogData, CategoryId, Product } from '../../types/catalog';
import { escapeHtml, getById } from '../../utils/dom';

// Work on a copy. On PATCH the API replaces every supplied relationship array.
export function productTaxonomy(
  db: CatalogData,
  existing: Product | undefined,
  seed?: Product,
) {
  const source = existing ?? seed;
  const tags = new Set(source?.source.tag_ids ?? []);
  const edits = new Map<string, number>();
  const original = source?.source.category_ids ?? [];
  const first = db.subcategories.find(s => original.includes(Number(s.id)));
  let family = first?.parentId ?? Number(db.families.find(f => original.includes(Number(f.id)))?.id || 0);
  let leaf = first ? Number(first.id) : 0;
  let initialDivision: CategoryId = source?.category ?? 'medicion';
  let initialFamily = family;
  let initialLeaf = leaf;
  let currentDivision: CategoryId = initialDivision;
  let initialized = false;
  let changed = false;
  const container = getById('pSubcatsGrid');
  const originalGroups = original.flatMap(id => scopedFilters(db, id));

  function render(division: CategoryId) {
    const families = db.families.filter(f => f.category === division);
    if (!families.some(f => Number(f.id) === family)) {
      family = leaf = 0;
    }
    currentDivision = division;
    if (!initialized) {
      initialDivision = division;
      initialFamily = family;
      initialLeaf = leaf;
      initialized = true;
    }
    const leaves = db.subcategories.filter(c => c.parentId === family);
    const groups = scopedFilters(db, leaf || null);
    const controls = groups.map(group => {
      const choice = edits.get(group.key) ?? group.options.find(o =>
        tags.has(o.id) && (!changed || originalGroups.some(g => g.key === group.key)),
      )?.id;
      const id = 'pFilter-' + group.key;
      if (group.key === 'luz') {
        return `<label class="multi-pill"><input type="checkbox" id="${id}" ${choice ? 'checked' : ''}>
          ${escapeHtml(group.options[0]!.label)}</label>`;
      }
      return `<div class="form-field"><label for="${id}">${escapeHtml(group.label)}</label>
        <select id="${id}" class="field-select"><option value="">Sin especificar</option>
        ${group.options.map(o => `<option value="${o.id}" ${choice === o.id ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
        </select></div>`;
    });
    const preserve = Boolean(existing && original.length && !changed && (!first || original.length > 1));
    container.innerHTML = `
      <div class="form-field"><label for="pFamily">Familia</label>
      <select id="pFamily" class="field-select">
        <option value="">Seleccioná una familia</option>
        ${families.map(f => `<option value="${f.id}" ${Number(f.id) === family ? 'selected' : ''}>${escapeHtml(f.name)}</option>`).join('')}
      </select></div>
      <div class="form-field"><label for="pLeaf">Subcategoría</label>
      <select id="pLeaf" class="field-select" ${family ? '' : 'disabled'}>
        <option value="">Seleccioná una subcategoría</option>
        ${leaves.map(c => `<option value="${c.id}" ${Number(c.id) === leaf ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
      </select></div>
      ${preserve ? '<span class="hint">Se conservan las asignaciones anteriores hasta que elijas una subcategoría.</span>' : ''}
      ${controls.length ? '<span class="field-group-label">Filtros del catálogo</span>' + controls.join('') : ''}`;

    getById<HTMLSelectElement>('pFamily').onchange = () => {
      family = Number(getById<HTMLSelectElement>('pFamily').value);
      leaf = 0;
      changed = true;
      render(division);
      getById('pLeaf').focus();
    };
    getById<HTMLSelectElement>('pLeaf').onchange = () => {
      leaf = Number(getById<HTMLSelectElement>('pLeaf').value);
      changed = true;
      render(division);
      getById('pLeaf').focus();
    };
    for (const group of groups) {
      const input = getById<HTMLInputElement | HTMLSelectElement>('pFilter-' + group.key);
      input.onchange = () => {
        edits.set(group.key, input instanceof HTMLInputElement
          ? (input.checked ? group.options[0]!.id : 0)
          : Number(input.value));
      };
    }
  }

  return {
    render,
    changeDivision(division: CategoryId) {
      changed = true;
      family = leaf = 0;
      render(division);
    },
    hasChanges() {
      if (currentDivision !== initialDivision) return true;
      if (family !== initialFamily || leaf !== initialLeaf) return true;
      if (changed && original.length > 1) return true;
      const groups = scopedFilters(db, leaf || null);
      for (const group of groups) {
        const edit = edits.get(group.key);
        if (edit === undefined) continue;
        const initialChoice = group.options.find(o => tags.has(o.id))?.id ?? 0;
        if (edit !== initialChoice) return true;
      }
      return false;
    },
    value(published: boolean) {
      if (!leaf && (published || !existing || changed)) return null;
      const ids = new Set(tags);
      const groups = scopedFilters(db, leaf || null);
      const obsolete = originalGroups
        .filter(old => !groups.some(g => g.key === old.key))
        .flatMap(g => g.options.filter(o => tags.has(o.id)));
      if (changed && obsolete.length) {
        if (!window.confirm('Se quitarán los filtros anteriores (' +
          obsolete.map(o => o.label).join(', ') + '). ¿Continuar?')) return null;
        for (const o of obsolete) ids.delete(o.id);
      }
      // Only commit selections from the final branch. Other tags, even those
      // not exposed by V1, must survive the API's full-array PATCH.
      for (const group of groups) {
        const edit = edits.get(group.key);
        if (edit === undefined) continue;
        for (const option of group.options) ids.delete(option.id);
        if (edit) ids.add(edit);
      }
      return {
        subcategories: changed || !existing ? [String(leaf)] : existing.subcategories,
        tagIds: [...ids],
      };
    },
  };
}
