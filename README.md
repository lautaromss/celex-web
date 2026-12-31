# Celex Group S.R.L. — Website

Hybrid SPA built with TypeScript and Vite for **Celex Group S.R.L.** (`index.html`, `catalogo.html`, `ficha.html`, `admin.html`).

## Scripts

Use the pnpm version pinned in `package.json`. Commit dependency changes with `pnpm-lock.yaml`.

```bash
pnpm install        # Install dev dependencies (Vite + TypeScript)
pnpm run dev        # Start local dev server with HMR
pnpm run typecheck  # Run strict TypeScript type-checking (tsc --noEmit)
pnpm run build      # Typecheck + production bundle into dist/
pnpm run preview    # Preview the production dist/ build locally
```

## Project Structure

```text
├── index.html                   # Landing / Home page
├── catalogo.html                # Filterable public product catalog
├── ficha.html                   # Template for /producto/:slug
├── admin.html                   # Catalog administration panel
├── public/assets/               # Static images (logos, showroom, products)
├── vite.config.ts               # Multi-page Vite build configuration
├── tsconfig.json                # Strict TypeScript configuration
└── src/
    ├── types/catalog.ts         # Shared domain models (Product, Subcategory, Industry)
    ├── config/site.ts           # Site contact details and API env config
    ├── api/
    │   ├── client.ts            # Typed fetch wrapper + ApiError
    │   ├── catalogApi.ts        # Authenticated admin catalog and edits
    │   └── liveCatalogApi.ts    # Anonymous home and public catalog reads
    ├── utils/                   # Typed DOM and WhatsApp/mailto helpers
    ├── styles/                  # Shared design tokens and per-page stylesheets
    └── pages/
        ├── router.ts            # Public navigation, shared shell and page metadata
        ├── history.ts           # Per-entry scroll and focus restoration
        ├── home/main.ts         # Landing page
        ├── catalog/main.ts      # Catalog filters and product grid
        └── admin/main.ts        # Admin panel entry script
```

## Public navigation

Home, catalog and product URLs serve their own HTML on direct visits and reloads. Internal links use the History API. The header, contact section and footer stay mounted, and each view initializes once. Vite loads missing views and styles on demand. Brand and industry links set new filters, while Back and Forward restore each entry's filters, scroll offset and focus. The admin panel remains separate.

On a fresh homepage load the browser requests featured products, categories and industries. Hovering or focusing a catalog link after page load starts preparing the catalog unless data saving is enabled. Mobile taps and direct catalog visits also work without prefetching. Public data is cached in memory for five minutes and refreshed on subsequent visits. Concurrent requests share a promise and failed requests can be retried.

## Product pages

Catalog and featured links open `/producto/:slug`. Normal catalog and related-product clicks use the History API and render from the loaded catalog without additional document or API requests. The grid stays mounted, with filters and pagination in the URL and the activated link and scroll offset in its history entry. Direct visits, reloads and new tabs use the standalone product page. Both views use the same product markup and renderer. Old `?product=` links resolve by slug, SKU or ID.

On Cloudflare, `src/worker.ts` uses the `API` service binding to read the published product from the matching API Worker without credentials. It serves the title, description, canonical URL, social tags, Product JSON-LD and public row in the initial HTML. Public canonical URLs use `https://www.celex.com.ar`. Keep the Worker's `IMAGE_BASE_URL` aligned with `VITE_IMAGE_BASE_URL`. Vite dev and preview route the same paths to the template and generate metadata in the browser.

### Search and migration

The Worker renders product links, pagination, breadcrumbs and metadata for direct visits to `/catalogo` and `/catalogo/<slug>`. The Worker requests a page of cards from `/api/catalog`. Category paths first resolve the public slug from the active menu. The browser loads the full public catalog in the background for filtering and history. If that request fails, the rendered cards and navigation remain available. Filter combinations and searches use `noindex,follow`. Numbered pages such as `/catalogo/termometros?page=2` have their own canonical URLs.

- `/sitemap.xml` reads published products and nonempty categories on demand. `/robots.txt` points to the production sitemap. Admin pages and all hosts except the production origin receive `X-Robots-Tag: noindex`.
- [Legacy redirects](src/legacyRedirects.json) use paths without trailing slashes. WooCommerce product IDs were matched to `legacy_id`. Unchanged slugs use the general slash redirect. Old category and tag archives use a relevant current category, filter or single product. Update the map if a destination slug changes.
- Only staging has a public route in Wrangler. At cutover, route both the apex and www domains to the web Worker and www's `/api/*` to the API Worker. Check the public sitemap and the final production robots response before submitting the sitemap in Search Console. Vite alone does not run the Worker.


## Administration and remote D1

1. In the sibling `celex-api` project run `pnpm dev` with Wrangler authenticated. This starts the Worker on port 8787 using the staging database. For disposable CRUD tests use `pnpm dev:local` with a seeded local catalog and local administrator.
2. Run `pnpm run dev` here and open [the admin panel](http://localhost:5173/admin.html). Keep `VITE_API_BASE_URL` empty for this setup. Vite proxies `/api` to `http://127.0.0.1:8787` by default. The API trusts the exact frontend origin `http://localhost:5173`.
3. Sign in with a provisioned username and password. Better Auth manages the HttpOnly cookie. Reloads check the session before fetching the catalog. Use **Cerrar sesión** in the sidebar to revoke it.

Changes to products, subcategories and industries persist in the selected database. New products start as drafts. Check **Publicado** to publish and **Destacado** for homepage placement. In **Imágenes del producto**, select or drop multiple files (JPEG, PNG or WebP, 5 MiB and 40 megapixels per file), or use **Agregar por URL**. Each product can have up to 30 images. Drag rows or use the arrows to reorder them. **Elegir principal** sets the catalog thumbnail independently of the order. Removing the primary promotes the first remaining image. **Restablecer** restores the gallery as it was when the drawer opened.

New files stay local until save. Successful uploads are reused if you retry in the same editor. Uploaded images are public on R2 even for drafts. Removing an image from a product keeps the object available to other products. V1 uses a division, family and single subcategory. Admins can add families under a division and leaves under a family, rename or move groups and edit the applicable product filters. A category containing products or children cannot be deleted in the panel. Previously unassigned or family-only drafts retain their links on unrelated edits and need a leaf before publication. An unrelated edit omits tag and category arrays. Editing a filter preserves the other tag assignments. Moving to a different branch asks for confirmation if existing filter values no longer apply.

## Public catalog

- **Catalog** loads products, categories, tags, brands and industries, then filters and sorts in memory. Public API reads omit credentials even in a signed-in browser.
- **Orden de catálogo** visits divisions, families and subcategories in tree order before pagination. Within each section, lower product positions come first and ties use descending product ID. The deepest, earliest assignment wins if a product has several categories. Unclassified products follow the tree. This matches the PDF. Sibling categories and industries sort by position then ascending ID. Featured cards use the same order, and combined homepage sectors use their earliest industry.
- **Admin ordering** uses the grip or arrows to move a family or subcategory within its parent, or to move an industry. In Productos, select a subcategory and clear other filters to arrange the full set including drafts. Division and family filters include descendants. Moves save automatically through `PATCH /api/admin/order`. If the list has changed, the panel reloads it and requests a retry.
- **Product photos** open the product page when selected on a catalog card. The gallery shows the primary image first. Remaining images follow the saved order. Use thumbnails, on-screen arrows, or the left and right arrow keys. Click the photo to open the fullscreen viewer. Tap or click to toggle 2× zoom, pinch or use the zoom buttons to zoom up to 4×, and drag to pan. Swipe at normal size to change photos. Use the percentage button or 0 to reset zoom. Escape closes the viewer and returns to the selected photo on the product page. Single photos omit navigation controls.
- **Categories** use division → family → subcategory. Opening a family shows its descendants, with **Ver todos** for the full group. Product search includes ancestor names. The API's direct category query does not expand descendants, so the public client uses the loaded snapshot. Two-level catalogs still support the original multi-select pills.
- **Filters** use [shared definitions](src/config/catalogFilters.ts) for the public catalog and admin editor. The scope is a category slug and can include descendants. A tag can have different meanings across branches. The launch groups are Tipo de lectura, Material de base, Iluminación and Tipo de ocular. The selection uses OR for a group's options and AND between groups, brand, industry, query and category. Counts ignore the group being counted. Missing values remain unclassified.
- **Links** use repeated `f=group.tag-slug` parameters. For example, `/catalogo/termometros-de-ambiente-y-ventana?f=lectura.analogicos&f=base.base-de-madera` shows analog ambient thermometers with a wooden base. Pre-V1 `tag` parameters retain any-of semantics. The archived subsets in [legacyCategories.ts](src/pages/catalog/legacyCategories.ts) and [retiredFamilies.ts](src/pages/catalog/retiredFamilies.ts) preserve older links by ID or slug, including the old 56-item analog family. The current Analógico filter excludes the sleeve.
- **Pagination** shows 24 products per page after filtering and sorting. Page changes use the loaded snapshot. Product images load lazily. Changing filters or sort order returns to page one.
- **Shareable links** use `/catalogo/<slug>` for current categories and `cat` for archived groups, repeated `f`, `brand` and `industry` parameters for multiple selections, `q` for search, `sort` for `brand`, `sku` or `name`, and `page` for the one-based page. For example, `/catalogo.html?cat=accesorios-de-telescopios&tag=prismas&tag=filtros-lunares&sort=name`. The default order and first page are omitted. Back and Forward restore selections locally, with consecutive keystrokes grouped into one search edit.
- **Home** loads published featured products from `/api/products?featured=true` and category labels from `/api/categories?limit=100`. Category filters appear when there are multiple groups.

## PDF catalogue

The home page and catalogue link directly to `GET /api/catalogue/download` using the API origin configured at build time. The browser downloads the last published file. Filters do not change its contents. The frontend never needs R2 credentials.

Open **Catálogo PDF** in the signed-in admin panel to check publication status, the next scheduled update, file details and missing images. Times are displayed in the browser's time zone. Daily counters use UTC. **Actualizar estado** reads `GET /api/admin/catalogue/status`. **Generar ahora** sends one authenticated `POST /api/admin/catalogue/generate` and waits for the result. A manual publication consumes browser allowance and leaves the hourly schedule unchanged. After a connection error, check the status before trying again.

The backend's named `remote` development environment omits the private PDF binding, so it may return 503 even when product editing works. Use `pnpm run test:ui tests/cataloguePdf.spec.ts` to exercise the controls with mocked API responses and no live publication.

## Cloudflare deployments

| Branch | Web Worker | API binding | Command |
| --- | --- | --- | --- |
| `staging` | `celex-web-staging` | `celex-api-staging` | `pnpm run deploy:staging` |
| `main` | `celex-web` | `celex-api` | `pnpm run deploy:production` |

Install with `pnpm install --frozen-lockfile` and deploy the matching API first. Vite reads `.env.staging` or `.env.workers` respectively. Keep the API base blank for same-origin requests. Image URLs must match the Worker variable in the same environment.

Only [staging](https://staging.celex.com.ar) is routed. Its API route serves images from the staging bucket under `/api/images/`. Check [API health](https://staging.celex.com.ar/api/health), the PDF and a direct product visit after a change. Local Vite development defaults to the staging image host.

The production Worker has no routes before the WordPress cutover. Keep it that way until launch. Production images use `images.celex.com.ar`. A deployment never copies a database, images or secrets between environments.
