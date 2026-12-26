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

New files stay local until save. Successful uploads are reused if you retry in the same editor. Uploaded images are public on R2 even for drafts. Removing an image from a product keeps the object available to other products. V1 uses a division, family and single subcategory. Admins can add families under a division and leaves under a family, rename or move groups and edit the applicable product filters. A category containing products or children cannot be deleted in the panel. Previously unassigned or family-only drafts retain their links on unrelated edits and need a leaf before publication. An unrelated edit omits tag and category arrays. Editing a filter preserves the other tag assignments. Moving to a different branch asks for confirmation if existing filter values no longer apply.

## Public catalog

- **Catalog** loads products, categories, tags, brands and industries, then filters and sorts in memory. Both public pages omit credentials even in a signed-in browser.
- **Orden de catálogo** visits divisions, families and subcategories in tree order before pagination. Within each section, lower product positions come first and ties use descending product ID. The deepest, earliest assignment wins if a product has several categories. Unclassified products follow the tree. This matches the PDF. Sibling categories and industries sort by position then ascending ID. Featured cards use the same order, and combined homepage sectors use their earliest industry.
- **Admin ordering** uses the grip or arrows to move a family or subcategory within its parent, or to move an industry. In Productos, select a subcategory and clear other filters to arrange the full set including drafts. Division and family filters include descendants. Moves save automatically through `PATCH /api/admin/order`. If the list has changed, the panel reloads it and requests a retry.
- **Product photos** open the quote dialog when selected on a catalog card. The gallery shows the primary image first. Remaining images follow the saved order. Use thumbnails, on-screen arrows, or the left and right arrow keys. Click the photo to open the fullscreen viewer. Tap or click to toggle 2× zoom, pinch or use the zoom buttons to zoom up to 4×, and drag to pan. Swipe at normal size to change photos. Use the percentage button or 0 to reset zoom. Escape closes the viewer and returns to the selected photo in the quote dialog. Single photos omit navigation controls.
- **Categories** use division → family → subcategory. Opening a family shows its descendants, with **Ver todos** for the full group. Product search includes ancestor names. The API's direct category query does not expand descendants, so the public client uses the loaded snapshot. Two-level catalogs still support the original multi-select pills.
- **Filters** use [shared definitions](src/config/catalogFilters.ts) for the public catalog and admin editor. The scope is a category slug and can include descendants. A tag can have different meanings across branches. The launch groups are Tipo de lectura, Material de base, Iluminación and Tipo de ocular. The selection uses OR for a group's options and AND between groups, brand, industry, query and category. Counts ignore the group being counted. Missing values remain unclassified.
- **Links** use repeated `f=group.tag-slug` parameters. For example, `/catalogo.html?cat=tipo-termometros-de-ambiente-y-ventana&f=lectura.analogicos&f=base.base-de-madera` shows analog ambient thermometers with a wooden base. Pre-V1 `tag` parameters retain any-of semantics. The archived subsets in [legacyCategories.ts](src/pages/catalog/legacyCategories.ts) and [retiredFamilies.ts](src/pages/catalog/retiredFamilies.ts) preserve older links by ID or slug, including the old 56-item analog family. The current Analógico filter excludes the sleeve.
- **Pagination** shows 24 products per page after filtering and sorting. Page changes use the loaded snapshot. Product images load lazily. Changing filters or sort order returns to page one.
- **Shareable links** use `cat` for the category slug, repeated `f`, `brand` and `industry` parameters for multiple selections, `q` for search, `sort` for `brand`, `sku` or `name`, and `page` for the one-based page. For example, `/catalogo.html?cat=accesorios-de-telescopios&tag=prismas&tag=filtros-lunares&sort=name`. The default order and first page are omitted. Back and Forward restore selections locally, with consecutive keystrokes grouped into one search edit.
- **Home** loads published featured products from `/api/products?featured=true` and category labels from `/api/categories?limit=100`. Category filters appear when there are multiple groups.

## PDF catalogue

The home page and catalogue link directly to `GET /api/catalogue/download` using the API origin configured at build time. The browser downloads the last published file. Filters do not change its contents. The frontend never needs R2 credentials.

Open **Catálogo PDF** in the signed-in admin panel to check publication status, the next scheduled update, file details and missing images. Times are displayed in the browser's time zone. Daily counters use UTC. **Actualizar estado** reads `GET /api/admin/catalogue/status`. **Generar ahora** sends one authenticated `POST /api/admin/catalogue/generate` and waits for the result. A manual publication consumes browser allowance and leaves the hourly schedule unchanged. After a connection error, check the status before trying again.

The backend's named `remote` development environment omits the private PDF binding, so it may return 503 even when product editing works. Use `npm run test:ui -- tests/cataloguePdf.spec.ts` to exercise the controls with mocked API responses and no live publication.

## Cloudflare staging

The `celex-web` Worker serves [staging.celex.com.ar](https://staging.celex.com.ar).
The `celex-api` route takes precedence for `/api/*` on that host. The standalone
`celex-web.celupamedicion.workers.dev` preview does not have this API route.

1. Deploy the matching API configuration from `celex-api` with `pnpm run deploy`.
2. Run `npm ci` and `npm run deploy:dev` here with Wrangler authenticated to the same account.
   The build reads `.env.workers`. Keep `VITE_API_BASE_URL` empty for same-origin requests,
   including sign-in and PDF downloads. Vite variables are public and require a rebuild.
3. Verify [API health](https://staging.celex.com.ar/api/health), catalog images and admin login.
   The staging Worker uses the shared D1 database. Admin changes persist.

The public `imagenes-productos` bucket is connected to `images.celex.com.ar`.
Relative keys and links saved with the previous bucket hostname use the CDN.
External image URLs stay on their original hosts.
