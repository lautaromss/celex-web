import '../styles/header.css';
import { getById } from '../utils/dom';

export function initHeader(onSearch: (url: URL) => void): void {
  const toggle = getById<HTMLButtonElement>('menuToggle');
  const drawer = getById('mobileDrawer');
  const searchToggle = getById<HTMLButtonElement>('searchToggle');
  const form = getById<HTMLFormElement>('headerSearch');
  const input = getById<HTMLInputElement>('headerQuery');

  function setOpen(open: boolean): void {
    drawer.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Cerrar menú' : 'Abrir menú');
  }

  function setSearchOpen(open: boolean): void {
    form.hidden = !open;
    searchToggle.setAttribute('aria-expanded', String(open));
    if (open) {
      input.value = new URLSearchParams(location.search).get('q') ?? '';
      input.focus();
      input.select();
    }
  }

  searchToggle.addEventListener('click', () => setSearchOpen(form.hidden));
  form.addEventListener('submit', event => {
    event.preventDefault();
    const query = input.value.trim();
    if (!query) {
      input.focus();
      return;
    }
    const url = new URL(form.action);
    url.searchParams.set('q', query);
    setSearchOpen(false);
    onSearch(url);
  });

  function dismissSearch(event: Event): void {
    if (!form.hidden && event.target instanceof Node &&
        !searchToggle.contains(event.target) && !form.contains(event.target)) {
      setSearchOpen(false);
    }
  }
  document.addEventListener('focusin', dismissSearch);
  document.addEventListener('click', dismissSearch);
  window.addEventListener('popstate', () => setSearchOpen(false));

  toggle.addEventListener('click', () => setOpen(!drawer.classList.contains('open')));
  document.addEventListener('click', (event) => {
    if (event.target instanceof Element && !toggle.contains(event.target)) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!form.hidden) {
      event.preventDefault();
      setSearchOpen(false);
      searchToggle.focus();
    } else if (drawer.classList.contains('open')) {
      setOpen(false);
      toggle.focus();
    }
  });
  window.matchMedia('(max-width: 960px)').addEventListener('change', () => setOpen(false));
}
