import type { Page } from '@playwright/test';
import type {
  ApiBrand,
  ApiCategory,
  ApiIndustry,
  ApiProduct,
} from '../../src/types/liveCatalog';

export interface CatalogMockOptions {
  baseUrl?: string;
  failWithStatus?: number;
  delayMs?: number;
  products?: ApiProduct[];
}

export function createMockCatalogPayload(baseUrl = `http://127.0.0.1:${process.env.PW_PORT || 4179}`): {
  brands: ApiBrand[];
  categories: ApiCategory[];
  industries: ApiIndustry[];
  products: ApiProduct[];
} {
  const brands: ApiBrand[] = [
    { id: 1, name: 'TFA Germany', slug: 'tfa-germany', description: null, website_url: null, image_url: null },
    { id: 2, name: 'Luft Germany', slug: 'luft-germany', description: null, website_url: null, image_url: null },
    { id: 3, name: 'Galileo Italy', slug: 'galileo-italy', description: null, website_url: null, image_url: null },
    { id: 4, name: 'Torricelli Italy', slug: 'torricelli-italy', description: null, website_url: null, image_url: null },
    { id: 5, name: 'Copérnico Europa', slug: 'copernico-europa', description: null, website_url: null, image_url: null },
  ];

  const categories: ApiCategory[] = [
    { id: 10, name: 'Instrumentos de Medición', slug: 'instrumentos-de-medicion', image_url: null, parent_id: null, sort_position: 1 },
    { id: 11, name: 'Termohigrómetros', slug: 'termohigrometros', image_url: null, parent_id: 10, sort_position: 1 },
    { id: 12, name: 'Termómetros y Termocuplas', slug: 'termometros-y-termocuplas', image_url: null, parent_id: 10, sort_position: 2 },
    { id: 13, name: 'Estaciones Meteorológicas', slug: 'estaciones-meteorologicas', image_url: null, parent_id: 10, sort_position: 3 },
    { id: 20, name: 'Instrumentos Ópticos', slug: 'instrumentos-opticos', image_url: null, parent_id: null, sort_position: 2 },
    { id: 21, name: 'Lupas LED', slug: 'lupas-led', image_url: null, parent_id: 20, sort_position: 1 },
    { id: 22, name: 'Telescopios', slug: 'telescopios', image_url: null, parent_id: 20, sort_position: 2 },
  ];

  const industries: ApiIndustry[] = [
    { id: 100, name: 'Laboratorios', slug: 'laboratorios', image_url: null, sort_position: 1 },
    { id: 101, name: 'Química', slug: 'quimica', image_url: null, sort_position: 2 },
    { id: 102, name: 'Alimentos', slug: 'alimentos', image_url: null, sort_position: 3 },
    { id: 103, name: 'Óptica', slug: 'optica', image_url: null, sort_position: 4 },
  ];

  const products: ApiProduct[] = [
    {
      id: 1,
      sort_position: 1,
      legacy_id: null,
      type: 'simple',
      name: 'KlimaLogg Pro Termohigrómetro Datalogger',
      slug: 'klimalogg-pro',
      description: '<p>Registrador profesional de temperatura y humedad con interfaz USB y alarma acústica.</p><script>window.__xss=1</script>',
      characteristics: 'Rango: -40 a +70 °C | Precisión: ±0.5 °C | Memoria: 50.000 registros',
      published: true,
      featured: true,
      brand_id: 1,
      sku: 'TFA 30.3039.IT',
      category_ids: [10, 11],
      industry_ids: [100, 102],
      images: [
        {
          id: 1,
          product_id: 1,
          url: `${baseUrl}/assets/products/30.3039.IT_-1-300x300.png`,
          is_primary: true,
          sort_position: 0,
          name: 'KlimaLogg Pro',
          alt_text: 'KlimaLogg Pro TFA',
        },
      ],
    },
    {
      id: 2,
      sort_position: 2,
      legacy_id: null,
      type: 'simple',
      name: 'Termocupla Doble Entrada TK1272',
      slug: 'termocupla-tk1272',
      description: '<p>Termómetro digital portátil con doble sonda tipo K para procesos industriales.</p>',
      characteristics: 'Rango: -200 a +1372 °C | Sonda tipo K | Display retroiluminado',
      published: true,
      featured: true,
      brand_id: 2,
      sku: 'LUFT TK1272',
      category_ids: [10, 12],
      industry_ids: [100, 101],
      images: [
        {
          id: 2,
          product_id: 2,
          url: `${baseUrl}/assets/products/termometro-termocupla-doble-entrada-luft-tk1272-300x300.jpeg`,
          is_primary: true,
          sort_position: 0,
          name: 'TK1272',
          alt_text: 'Termocupla Luft TK1272',
        },
      ],
    },
    {
      id: 3,
      sort_position: 3,
      legacy_id: null,
      type: 'simple',
      name: 'Estación Meteorológica Inalámbrica View',
      slug: 'estacion-view',
      description: '<p>Estación climática con pronóstico barométrico y sensor exterior remoto.</p>',
      characteristics: null,
      published: true,
      featured: false,
      brand_id: 4,
      sku: 'TOR 35.1158',
      category_ids: [10, 13],
      industry_ids: [102],
      images: [
        {
          id: 3,
          product_id: 3,
          url: `${baseUrl}/assets/products/35.1158.01GB-300x300.png`,
          is_primary: true,
          sort_position: 0,
          name: 'Estación View',
          alt_text: 'Estación Meteorológica View',
        },
      ],
    },
    {
      id: 4,
      sort_position: 4,
      legacy_id: null,
      type: 'simple',
      name: 'Lupa Técnica Iluminada LED 5X',
      slug: 'lupa-led-5x',
      description: '<p>Lente óptica de cristal óptico con iluminación LED de luz fría para inspección.</p>',
      characteristics: 'Aumento: 5X | Diámetro: 90 mm | Iluminación: 12 LEDs SMD',
      published: true,
      featured: true,
      brand_id: 3,
      sku: 'GAL L-5X',
      category_ids: [20, 21],
      industry_ids: [100, 103],
      images: [
        {
          id: 4,
          product_id: 4,
          url: `${baseUrl}/assets/products/galileo-lupa-led.jpg`,
          is_primary: true,
          sort_position: 0,
          name: 'Lupa LED 5X',
          alt_text: 'Lupa Galileo LED 5X',
        },
      ],
    },
    {
      id: 5,
      sort_position: 5,
      legacy_id: null,
      type: 'simple',
      name: 'Telescopio Refractor 70/700',
      slug: 'telescopio-70-700',
      description: '<p>Telescopio refractor acromático con montura altazimutal y trípode de aluminio.</p>',
      characteristics: 'Apertura: 70 mm | Distancia focal: 700 mm',
      published: true,
      featured: false,
      brand_id: 5,
      sku: 'COP 70700',
      category_ids: [20, 22],
      industry_ids: [103],
      images: [
        {
          id: 5,
          product_id: 5,
          url: `${baseUrl}/assets/products/copernico-telescopio.jpg`,
          is_primary: true,
          sort_position: 0,
          name: 'Telescopio 70/700',
          alt_text: 'Telescopio Copérnico 70/700',
        },
      ],
    },
    {
      id: 6,
      sort_position: 6,
      legacy_id: null,
      type: 'simple',
      name: 'Sensor Ambiental Sin Imagen Demo',
      slug: 'sensor-sin-imagen',
      description: '<p>Producto de prueba sin fotografía para validar el estado placeholder de la tarjeta y el modal.</p>',
      characteristics: null,
      published: true,
      featured: false,
      brand_id: 1,
      sku: 'TFA 99.0001',
      category_ids: [10, 11],
      industry_ids: [100],
      images: [],
    },
  ];

  return { brands, categories, industries, products };
}

export const CATALOG_API_ROUTE = /^https?:\/\/[^/]+\/api\/(products|categories|brands|industries|tags)(\?|$)/;

export async function mockCatalogApi(
  page: Page,
  options: CatalogMockOptions = {},
): Promise<void> {
  const payload = createMockCatalogPayload(options.baseUrl);
  const products = options.products ?? payload.products;

  await page.route(CATALOG_API_ROUTE, async (route) => {
    if (options.delayMs) {
      await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    }

    if (options.failWithStatus) {
      await route.fulfill({
        status: options.failWithStatus,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Mocked upstream failure' }),
      });
      return;
    }

    const url = new URL(route.request().url());
    let body: unknown = [];

    if (url.pathname.endsWith('/api/products')) body = products;
    else if (url.pathname.endsWith('/api/tags')) body = [];
    else if (url.pathname.endsWith('/api/categories')) body = payload.categories;
    else if (url.pathname.endsWith('/api/brands')) body = payload.brands;
    else if (url.pathname.endsWith('/api/industries')) body = payload.industries;
    else {
      await route.fulfill({ status: 404, body: 'Not Found' });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
}

export async function mockAdminSession(page: Page, signedIn = true) {
  await page.route('**/api/auth/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/sign-in/username')) {
      if (route.request().postDataJSON().password !== 'test-password') {
        return route.fulfill({ status: 401, json: {} });
      }
      signedIn = true;
    }
    if (path.endsWith('/sign-out')) signedIn = false;
    return route.fulfill({ json: signedIn ? { user: { id: '1', name: 'Editor' } } : null });
  });
}
