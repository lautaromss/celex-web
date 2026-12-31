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

// Both the browser DOM and the Worker parser use this attribute-free allowlist.
export function cleanElement(tag: string, children: () => string): string {
  if (DROP_SUBTREE_TAGS.has(tag)) {
    return '';
  }

  if (tag === 'BR') {
    return '<br />';
  }

  const childHtml = children();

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

export function normalizeProductText(raw: unknown, seen = new Set<unknown>()): string {
  if (raw === null || raw === undefined) {
    return '';
  }
  if (typeof raw === 'string') {
    return raw;
  }
  if (typeof raw === 'number' || typeof raw === 'boolean' || typeof raw === 'bigint') {
    return String(raw);
  }
  if (typeof raw !== 'object' || seen.has(raw)) {
    return '';
  }
  seen.add(raw);

  if (Array.isArray(raw)) {
    return raw
      .map((item) => normalizeProductText(item, seen).trim())
      .filter((item) => item.length > 0)
      .join('\n');
  }

  const lines: string[] = [];
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim();
    if (!cleanKey || value === null || value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      const items = value
        .map((item) => normalizeProductText(item, seen).trim())
        .filter((item) => item.length > 0);
      if (items.length > 0) {
        lines.push(`${cleanKey}: ${items.join(', ')}`);
      }
      continue;
    }
    if (typeof value === 'object') {
      const nested = normalizeProductText(value, seen).trim();
      if (nested) {
        lines.push(`${cleanKey}: ${nested.replace(/\n+/g, ' · ')}`);
      }
      continue;
    }
    const text = normalizeProductText(value, seen).trim();
    if (text) {
      lines.push(`${cleanKey}: ${text}`);
    }
  }
  return lines.join('\n');
}

export function cleanText(text: string, convertNewlines: boolean) {
  const escaped = escapeHtml(text);
  return convertNewlines ? escaped.replace(/\r?\n/g, '<br />') : escaped;
}

export function convertLineBreaks(input: string) {
  return !/<\s*(p|div|ul|ol|li|br)\b/i.test(input);
}

function serializeCleanNode(node: Node, convertNewlines: boolean): string {
  if (node.nodeType === Node.TEXT_NODE) return cleanText(node.textContent ?? '', convertNewlines);
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  return cleanElement((node as Element).tagName.toUpperCase(), () =>
    Array.from(node.childNodes).map(child => serializeCleanNode(child, convertNewlines)).join(''));
}

export function sanitizeProductHtml(raw: unknown): string {
  const input = normalizeProductText(raw).trim();
  if (!input) return '';
  const convertNewlines = convertLineBreaks(input);
  const parser = new DOMParser();
  const doc = parser.parseFromString(input, 'text/html');

  const cleaned = Array.from(doc.body.childNodes)
    .map((node) => serializeCleanNode(node, convertNewlines))
    .join('')
    .trim();

  return cleaned;
}

export function extractPlainText(raw: unknown): string {
  const input = normalizeProductText(raw).trim();
  if (!input) {
    return '';
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(input, 'text/html');
  return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
}
