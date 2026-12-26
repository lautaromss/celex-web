// Entries with the same URL can have different scroll offsets. Keep live
// offsets in memory, and persist the activated link for reloads.
const offsets = new Map<string, number>();
let entry = '';
let sequence = 0;

function nextKey() {
  return performance.timeOrigin + '/' + ++sequence;
}

export function selectEntry() {
  // At popstate, the document still displays the page we're leaving.
  if (entry) offsets.set(entry, scrollY);
  entry = history.state?.entry;
  if (!entry) {
    entry = nextKey();
    history.replaceState({ ...history.state, entry }, '');
  }
}

export function pushEntry(url: URL, state: object = {}) {
  offsets.set(entry, scrollY);
  entry = nextKey();
  history.pushState({ ...state, entry }, '', url);
}

export function savePosition(link: HTMLAnchorElement) {
  const position = { y: scrollY, width: innerWidth, top: link.getBoundingClientRect().top, linkId: link.id };
  history.replaceState({ ...history.state, position }, '');
}

export function restorePosition(anchorOnly = false) {
  const saved = anchorOnly ? null : history.state?.position;
  const offset = anchorOnly ? undefined : offsets.get(entry);
  const anchor = location.hash && document.getElementById(location.hash.slice(1));
  if (!saved && offset === undefined && anchor) {
    anchor.scrollIntoView({ behavior: 'instant' });
    return;
  }
  const link = saved?.linkId ? document.getElementById(saved.linkId) : null;
  const focus = link ?? document.querySelector<HTMLElement>('main > div:not([hidden]) h1');
  if (focus) {
    if (!link) focus.tabIndex = -1;
    focus.focus({ preventScroll: true });
  }
  const top = link && saved.width !== innerWidth
    ? scrollY + link.getBoundingClientRect().top - saved.top : offset ?? saved?.y ?? 0;
  window.scrollTo({ top, behavior: 'instant' });
  if (link) requestAnimationFrame(() => requestAnimationFrame(() => {
    if (document.activeElement === link) window.scrollTo({ top, behavior: 'instant' });
  }));
}
