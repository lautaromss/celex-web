// Older uploads were saved as absolute URLs in D1. Only remap our own bucket.
const legacyImageOrigin = 'https://pub-29851300e9324ee98cc150048ee23ec7.r2.dev';

export function imageUrl(url: string | undefined, base: string): string | null {
  if (!url?.trim()) return null;
  try {
    const ref = url.trim();
    const image = ref.startsWith(legacyImageOrigin + '/')
      ? new URL(base.replace(/\/+$/, '') + ref.slice(legacyImageOrigin.length))
      : new URL(ref, base.replace(/\/+$/, '') + '/');
    return image.protocol === 'https:' || image.protocol === 'http:' ? image.href : null;
  } catch {
    return null;
  }
}
