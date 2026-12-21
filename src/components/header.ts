import '../styles/header.css';
import { getById } from '../utils/dom';

export function initHeader(): void {
  const toggle = getById<HTMLButtonElement>('menuToggle');
  const drawer = getById('mobileDrawer');

  function setOpen(open: boolean): void {
    drawer.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Cerrar menú' : 'Abrir menú');
  }

  toggle.addEventListener('click', () => setOpen(!drawer.classList.contains('open')));
  document.addEventListener('click', (event) => {
    if (event.target instanceof Element && !toggle.contains(event.target)) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && drawer.classList.contains('open')) {
      setOpen(false);
      toggle.focus();
    }
  });
  window.matchMedia('(max-width: 960px)').addEventListener('change', () => setOpen(false));
}
