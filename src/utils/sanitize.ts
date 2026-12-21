import { escapeHtml } from './dom';

const ALLOWED_TAGS = new Set([
  'P',
  'BR',
  'STRONG',
  'B',
  'EM',
  'I',
  'U',
  'SPAN',
  'UL',
  'OL',
  'LI',
  'SMALL',
  'SUB',
  'SUP',
]);

const DROP_SUBTREE_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'NOSCRIPT',
  'TEMPLATE',
  'SVG',
  'MATH',
  'FORM',
  'INPUT',
  'TEXTAREA',
  'BUTTON',
  'SELECT',
]);

function serializeCleanNode(node: Node, convertNewlines: boolean): string {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? '';
    const escaped = escapeHtml(text);
    return convertNewlines ? escaped.replace(/\r?\n/g, '<br />') : escaped;
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }

  const element = node as Element;
  const tag = element.tagName.toUpperCase();

  if (DROP_SUBTREE_TAGS.has(tag)) {
    return '';
  }

  if (tag === 'BR') {
    return '<br />';
  }

  const childHtml = Array.from(element.childNodes)
    .map((child) => serializeCleanNode(child, convertNewlines))
    .join('');

  if (ALLOWED_TAGS.has(tag)) {
    const lower = tag.toLowerCase();
    return `<${lower}>${childHtml}</${lower}>`;
  }

  // Unwrap unknown/block tags like DIV into their sanitized contents.
  if (tag === 'DIV' && childHtml.trim().length > 0) {
    return `<p>${childHtml}</p>`;
  }

  return childHtml;
}

export function sanitizeProductHtml(raw: string | null | undefined): string {
  const input = (raw ?? '').trim();
  if (!input) {
    return '';
  }

  const hasBlockMarkup = /<\s*(p|div|ul|ol|li|br)\b/i.test(input);
  const parser = new DOMParser();
  const doc = parser.parseFromString(input, 'text/html');

  const cleaned = Array.from(doc.body.childNodes)
    .map((node) => serializeCleanNode(node, !hasBlockMarkup))
    .join('')
    .trim();

  return cleaned;
}

export function extractPlainText(raw: string | null | undefined): string {
  const input = (raw ?? '').trim();
  if (!input) {
    return '';
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(input, 'text/html');
  return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
}
