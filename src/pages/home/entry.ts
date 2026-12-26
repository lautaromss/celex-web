import { startRouter } from '../router';
import { showHome } from './main';

// The home entry and view share one production chunk. A lazy import from
// another page already has a running router and only needs the view.
if (document.body.dataset.page === 'home') startRouter('home', showHome);
