import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import { cleanElement, cleanText, convertLineBreaks } from './sanitize';

// Workers have no DOMParser. Parse only the visible cards, never the entire catalog.
export function workerDescription(raw: string | null) {
  const input = raw?.trim();
  if (!input) return '';
  const convertNewlines = convertLineBreaks(input);
  function render(node: DefaultTreeAdapterTypes.ChildNode): string {
    if ('value' in node) return cleanText(node.value, convertNewlines);
    if (!('tagName' in node)) return '';
    return cleanElement(node.tagName.toUpperCase(), () => node.childNodes.map(render).join(''));
  }
  return parseFragment(input).childNodes.map(render).join('').trim();
}
