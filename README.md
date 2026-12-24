# Celex Group S.R.L. — Website

Multi-page vanilla TypeScript + Vite project for **Celex Group S.R.L.** (`index.html`, `catalogo.html`, `admin.html`).

## Scripts

```bash
npm install        # Install dev dependencies (Vite + TypeScript)
npm run dev        # Start local dev server with HMR
npm run typecheck  # Run strict TypeScript type-checking (tsc --noEmit)
npm run build      # Typecheck + production bundle into dist/
npm run preview    # Preview the production dist/ build locally
```

## Project Structure

```text
├── index.html                   # Landing / Home page
├── catalogo.html                # Filterable public product catalog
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
        ├── home/main.ts         # Home page entry script
        ├── catalog/main.ts      # Catalog page entry script
        └── admin/main.ts        # Admin panel entry script
```

## Administration and remote D1

1. In the sibling `celex-api` project run `pnpm dev` with Wrangler authenticated. This starts the Worker on port 8787 using the shared remote database. For disposable CRUD tests use `pnpm dev:local` with a seeded local catalog and local administrator.
2. Run `npm run dev` here and open [the admin panel](http://localhost:5173/admin.html). Keep `VITE_API_BASE_URL` empty for this setup. Vite proxies `/api` to `http://127.0.0.1:8787` by default. The API trusts the exact frontend origin `http://localhost:5173`.
3. Sign in with a provisioned username and password. Better Auth manages the HttpOnly cookie. Reloads check the session before fetching the catalog. Use **Cerrar sesión** in the sidebar to revoke it.

Changes to products, subcategories and industries persist in the selected database. New products start as drafts. Check **Publicado** to publish and **Destacado** for homepage placement. In **Imágenes del producto**, select or drop multiple files (JPEG, PNG or WebP, 5 MiB and 40 megapixels per file), or use **Agregar por URL**. Each product can have up to 30 images. Drag rows or use the arrows to reorder them. **Elegir principal** sets the catalog thumbnail independently of the order. Removing the primary promotes the first remaining image. **Restablecer** restores the gallery as it was when the drawer opened.

New files stay local until save. Successful uploads are reused if you retry in the same editor. Uploaded images are public on R2 even for drafts. Removing an image from a product keeps the object available to other products. Existing tag assignments, image collections and slugs are preserved when editing unrelated fields.

## Public catalog

- **Catalog** loads products, categories, tags, brands and industries, then filters and sorts in memory. Both public pages omit credentials even in a signed-in browser.
- **Orden de catálogo** uses ascending product `sort_position`, breaking ties by descending product ID. The homepage's `featured` flag has no effect on this order. Sibling categories and industries use their own ascending positions and Spanish alphabetical order for ties.
- **Product photos** open the quote dialog when selected on a catalog card. The gallery shows the primary image first. Remaining images follow the saved order. Use thumbnails, on-screen arrows, or the left and right arrow keys. Click the photo to open the fullscreen viewer. Tap or click to toggle 2× zoom, pinch or use the zoom buttons to zoom up to 4×, and drag to pan. Swipe at normal size to change photos. Use the percentage button or 0 to reset zoom. Escape closes the viewer and returns to the selected photo in the quote dialog. Single photos omit navigation controls.
- **Etiquetas** appear as multi-select pills above the grid for the selected subcategory. Use `?cat=accesorios-de-telescopios&tag=prismas` or repeat `tag` for any-of filtering. Historical IDs and slugs are mapped in [legacyCategories.ts](src/pages/catalog/legacyCategories.ts).
- **Pagination** shows 24 products per page after filtering and sorting. Page changes use the loaded snapshot. Product images load lazily. Changing filters or sort order returns to page one.
- **Shareable links** use `cat` for the category slug, repeated `tag`, `brand` and `industry` parameters for multiple selections, `q` for search, `sort` for `brand`, `sku` or `name`, and `page` for the one-based page. For example, `/catalogo.html?cat=accesorios-de-telescopios&tag=prismas&tag=filtros-lunares&sort=name`. The default order and first page are omitted. Back and Forward restore selections locally, with consecutive keystrokes grouped into one search edit.
- **Home** loads published featured products from `/api/products?featured=true` and category labels from `/api/categories?limit=100`. Category filters appear when there are multiple groups.

## PDF catalogue

The home page and catalogue link directly to `GET /api/catalogue/download` using the API origin configured at build time. The browser downloads the last published file. Filters do not change its contents. The frontend never needs R2 credentials.

Open **Catálogo PDF** in the signed-in admin panel to check publication status, the next scheduled update, file details and missing images. Times are displayed in the browser's time zone. Daily counters use UTC. **Actualizar estado** reads `GET /api/admin/catalogue/status`. **Generar ahora** sends one authenticated `POST /api/admin/catalogue/generate` and waits for the result. A manual publication consumes browser allowance and leaves the hourly schedule unchanged. After a connection error, check the status before trying again.

The backend's named `remote` development environment omits the private PDF binding, so it may return 503 even when product editing works. Use `npm run test:ui -- tests/cataloguePdf.spec.ts` to exercise the controls with mocked API responses and no live publication.

## Cloudflare development deployment

Run `npm ci` and `npm run deploy:dev` with Wrangler authenticated to the Celupamedicion account.
This builds with `.env.workers` and publishes `dist` to https://celex-web.celupamedicion.workers.dev.
The catalog calls https://celex-api.celupamedicion.workers.dev directly. The deployed API Worker
uses the Wrangler secret `CORS_ORIGIN` set to the exact frontend origin without a trailing slash.
Before publishing the panel, deploy the authenticated API and configure its Better Auth URL, secret and trusted frontend origin. For a same-origin deployment, route `/api/*` to the API Worker and leave `VITE_API_BASE_URL` empty. For separate origins use credentialed CORS and check browser cookie policies. Do not put secrets in Vite variables.
