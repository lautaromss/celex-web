import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig, loadEnv } from 'vite';

const fromRoot = (relativePath: string): string =>
  fileURLToPath(new URL(relativePath, import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiProxyTarget =
    env.VITE_DEV_API_PROXY_TARGET || 'http://127.0.0.1:8787';
  const apiBaseUrl = (env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

  return {
    base: './',
    plugins: [
      {
        name: 'site-layout',
        transformIndexHtml: {
          order: 'pre',
          handler(html, { filename }) {
            const catalog = filename.endsWith('/catalogo.html');
            const current = 'aria-current="page"';
            return html.replace(/<!-- site-(header|contact|footer) -->/g, (_, component) =>
              readFileSync(fromRoot(`./src/components/${component}.html`), 'utf8')
                .replaceAll('{{home}}', catalog ? './index.html' : '#top')
                .replaceAll('{{sections}}', catalog ? './index.html' : '')
                .replaceAll('{{catalog}}', catalog ? '#top' : './catalogo.html')
                .replaceAll('{{catalogLabel}}', catalog ? 'Catálogo' : 'Ver Catálogo')
                .replaceAll('{{catalogCurrent}}', catalog ? current : '')
                .replaceAll('{{homeCurrent}}', catalog ? '' : current)
                .replaceAll('{{waQuery}}', catalog
                  ? '?text=' + encodeURIComponent('Hola Celex, quisiera solicitar una cotización mayorista desde el catálogo web.')
                  : '')
                .replaceAll('{{mailSubject}}', encodeURIComponent(catalog
                  ? 'Solicitud de cotización - Catálogo Celex'
                  : 'Consulta comercial - Celex Group')),
            );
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
        input: {
          main: fromRoot('./index.html'),
          catalogo: fromRoot('./catalogo.html'),
          admin: fromRoot('./admin.html'),
        },
      },
    },
  };
});
