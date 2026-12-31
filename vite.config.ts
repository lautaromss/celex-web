import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig, loadEnv } from 'vite';

const fromRoot = (relativePath: string): string =>
  fileURLToPath(new URL(relativePath, import.meta.url));

function productRoute(req: { url?: string }, _res: unknown, next: () => void) {
  if (req.url?.startsWith('/producto/')) req.url = '/ficha.html';
  if (/^\/catalogo(?:\/[^/?]+)?\/?(?:\?|$)/.test(req.url ?? '')) req.url = '/catalogo.html';
  if (/^\/admin\/?(?:\?|$)/.test(req.url ?? '')) req.url = '/admin.html';
  next();
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiProxyTarget =
    env.VITE_DEV_API_PROXY_TARGET || 'http://127.0.0.1:8787';
  const apiBaseUrl = (env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

  return {
    base: '/',
    plugins: [
      {
        name: 'immutable-asset-headers',
        apply: 'build',
        writeBundle({ dir }, bundle) {
          if (!dir) return;
          // Wildcards also give missing assets a year-long cache lifetime.
          const rules = Object.keys(bundle)
            .filter(path => /^assets\/.+-[\w-]{8}\.(js|css)$/.test(path))
            .sort()
            .map(path => `/${path}\n  Cache-Control: public, max-age=31536000, immutable\n`);
          const headers = readFileSync(fromRoot('./public/_headers'), 'utf8');
          writeFileSync(join(dir, '_headers'), [headers, ...rules].join('\n'));
        },
      },
      {
        name: 'product-routes',
        configureServer(server) { server.middlewares.use(productRoute); },
        configurePreviewServer(server) { server.middlewares.use(productRoute); },
      },
      {
        name: 'site-layout',
        transformIndexHtml: {
          order: 'pre',
          handler(html, { filename }) {
            const catalog = filename.endsWith('/catalogo.html');
            const product = filename.endsWith('/ficha.html');
            const current = 'aria-current="page"';
            const layout = html.replace(/<!-- site-(header|contact|footer|product) -->/g, (_, component) =>
              readFileSync(fromRoot(`./src/components/${component}.html`), 'utf8')
                .replaceAll('{{home}}', catalog || product ? '/' : '#top')
                .replaceAll('{{sections}}', catalog || product ? '/' : '')
                .replaceAll('{{catalog}}', catalog ? '#top' : '/catalogo')
                .replaceAll('{{catalogCurrent}}', catalog ? current : '')
                .replaceAll('{{homeCurrent}}', catalog || product ? '' : current)
                .replaceAll('{{waQuery}}', catalog
                  ? '?text=' + encodeURIComponent('Hola Celex, quisiera solicitar una cotización mayorista desde el catálogo web.')
                  : '')
                .replaceAll('{{mailSubject}}', encodeURIComponent(catalog
                  ? 'Solicitud de cotización - Catálogo Celex'
                  : 'Consulta comercial - Celex Group')),
            );
            return product || catalog ? layout.replaceAll('="./', '="/') : layout;
          },
        },
      },
      {
        name: 'inject-api-base-url',
        transformIndexHtml(html) {
          return html
            .replace('__CELEX_API_BASE_URL__', JSON.stringify(apiBaseUrl))
            .replaceAll('{{cataloguePdf}}', apiBaseUrl + '/api/catalogue/download');
        },
      },
    ],
    server: {
      open: true,
      proxy: {
        '/api': {
          target: apiProxyTarget,
          changeOrigin: true,
          secure: true,
        },
      },
    },
    build: {
      rollupOptions: {
        output: {
          // Keep the shared navigation helpers in one request on a cold visit.
          manualChunks(id) {
            if (id.endsWith('/src/pages/home/main.ts') || id.endsWith('/src/pages/home/entry.ts')) return 'home';
            if (id.includes('modulepreload-polyfill') || id.endsWith('/src/api/liveCatalogApi.ts')) return 'shared';
            if (id.endsWith('/src/pages/router.ts') || id.endsWith('/src/config/industryLinks.ts') ||
                id.endsWith('/src/pages/catalog/productPath.ts')) return 'public';
          },
        },
        input: {
          main: fromRoot('./index.html'),
          catalogo: fromRoot('./catalogo.html'),
          ficha: fromRoot('./ficha.html'),
          admin: fromRoot('./admin.html'),
        },
      },
    },
  };
});
