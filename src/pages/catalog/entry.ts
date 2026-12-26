import { startRouter } from '../router';
import { showCatalog } from './main';
import { showProduct } from './product';

startRouter('catalog', showCatalog, showProduct);
