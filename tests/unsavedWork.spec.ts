import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createMockCatalogPayload, mockAdminSession, mockCatalogApi } from './fixtures/catalogMock';

const CONFIRM_TEXT = 'Tenés cambios sin guardar. ¿Descartarlos y cerrar?';

async function setupV1Catalog(page: Page): Promise<void> {
  const sample = createMockCatalogPayload();
  const node = (id: number, parent_id: number, slug: string, name: string) => ({
    id,
    parent_id,
    slug,
    name,
    sort_position: id,
    image_url: null,
  });
  const categories = [
    ...sample.categories.filter((c) => !c.parent_id),
    node(102, 10, 'familia-termometros', 'Termómetros'),
    node(103, 102, 'tipo-termometros-de-ambiente-y-ventana', 'De ambiente y ventana'),
    node(104, 102, 'tipo-termometros-para-refrigeracion', 'Para refrigeración'),
    node(15, 20, 'lupas', 'Lupas'),
    node(130, 15, 'tipo-lupas-cuentahilos', 'Cuentahílos'),
  ];
  const tags = [
    'analogicos',
    'digitales',
    'base-de-madera',
    'base-de-plastico',
    'con-luz-led',
    'interior',
  ].map((slug, i) => ({ id: i + 1, name: slug, slug }));
  const products = sample.products.map((product, i) => ({
    ...product,
    tag_ids: i === 0 ? [1, 3, 6] : [],
    category_ids: [i < 3 ? 103 : 130],
  }));
  await mockCatalogApi(page, { products });
  await page.route('**/api/categories?**', (route) => route.fulfill({ json: categories }));
  await page.route('**/api/tags?**', (route) => route.fulfill({ json: tags }));
}

test.describe('Admin unsaved changes & session protection', () => {
  test('clean product drawer and brand modal close immediately without confirm dialog', async ({
    page,
  }) => {
    await mockCatalogApi(page);
    await mockAdminSession(page);

    const dialogs: string[] = [];
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });

    await page.goto('/admin.html');

    // New product drawer (clean) closes via Cancel, X, backdrop, and Escape without prompt
    await page.click('#heroNewProductBtn');
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
    await page.click('#cancelDrawerBtn');
    await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);

    // Existing product editor (clean) closes via Back, sidebar navigation, and Escape without prompt
    const editProd = page.locator('#productsTableBody [data-edit-prod]').first();
    await editProd.click();
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
    await page.click('#closeDrawerBtn');
    await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);

    await editProd.click();
    await page.locator('button[data-view="subcategories"]').click();
    await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);
    await expect(page.locator('#view-subcategories')).toBeVisible();
    await page.locator('button[data-view="products"]').click();

    await editProd.click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);

    // Brand modal (clean) closes via Cancel, X, backdrop, and Escape without prompt
    await page.locator('button[data-view="brands"]').click();
    await page.click('#newBrandBtn');
    await expect(page.locator('#brandModalBackdrop')).toBeVisible();
    await page.click('#cancelBrandModalBtn');
    await expect(page.locator('#brandModalBackdrop')).toBeHidden();

    const editBrand = page.locator('.brand-row [data-edit-brand]').first();
    await editBrand.click();
    await expect(page.locator('#brandModalBackdrop')).toBeVisible();
    await page.click('#closeBrandModalBtn');
    await expect(page.locator('#brandModalBackdrop')).toBeHidden();

    await editBrand.click();
    await page.locator('#brandModalBackdrop').click({ position: { x: 8, y: 8 } });
    await expect(page.locator('#brandModalBackdrop')).toBeHidden();

    await editBrand.click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#brandModalBackdrop')).toBeHidden();

    expect(dialogs).toEqual([]);
  });

  test('dirty product drawer prompts on Cancel, X, backdrop click, and Escape; tracks fields, URL input, and V1 taxonomy', async ({
    page,
  }) => {
    await setupV1Catalog(page);
    await mockAdminSession(page);
    await page.goto('/admin.html');

    const editProd = page.locator('#productsTableBody [data-edit-prod="1"]');
    await editProd.click();
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);

    await page.fill('#pName', 'Nombre editado sin guardar');

    // beforeunload is prevented while dirty
    const preventedDirty = await page.evaluate(() => {
      const ev = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    expect(preventedDirty).toBe(true);

    // 1. Cancel -> dismiss keeps drawer open and edits intact
    const messages: string[] = [];
    page.once('dialog', async (dialog) => {
      messages.push(dialog.message());
      await dialog.dismiss();
    });
    await page.click('#cancelDrawerBtn');
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
    await expect(page.locator('#pName')).toHaveValue('Nombre editado sin guardar');

    // 2. Close (X) -> dismiss keeps drawer open
    page.once('dialog', async (dialog) => {
      messages.push(dialog.message());
      await dialog.dismiss();
    });
    await page.click('#closeDrawerBtn');
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);

    // 3. Sidebar navigation -> dismiss keeps editor open on current edits
    page.once('dialog', async (dialog) => {
      messages.push(dialog.message());
      await dialog.dismiss();
    });
    await page.locator('button[data-view="subcategories"]').click();
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
    await expect(page.locator('#view-subcategories')).toBeHidden();

    // 4. Escape -> dismiss keeps drawer open
    page.once('dialog', async (dialog) => {
      messages.push(dialog.message());
      await dialog.dismiss();
    });
    await page.keyboard.press('Escape');
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);

    // 5. Accept -> closes and discards edits
    page.once('dialog', async (dialog) => {
      messages.push(dialog.message());
      await dialog.accept();
    });
    await page.click('#cancelDrawerBtn');
    await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);
    expect(messages).toEqual(Array(5).fill(CONFIRM_TEXT));

    // beforeunload is no longer prevented when clean/closed
    const preventedClean = await page.evaluate(() => {
      const ev = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    expect(preventedClean).toBe(false);

    // Reopen verifies edit was discarded
    await editProd.click();
    await expect(page.locator('#pName')).toHaveValue('KlimaLogg Pro Termohigrómetro Datalogger');

    // Typing into #pImageUrl marks gallery dirty
    await page.locator('#imageLink summary').click();
    await page.fill('#pImageUrl', 'https://example.com/pending.png');
    let urlDialogSeen = false;
    page.once('dialog', async (dialog) => {
      urlDialogSeen = true;
      await dialog.accept();
    });
    await page.click('#cancelDrawerBtn');
    expect(urlDialogSeen).toBe(true);
    await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);

    // Editing a scoped taxonomy filter marks productTaxonomy dirty
    await editProd.click();
    await page.selectOption('#pFilter-base', '4');
    let taxonomyDialogSeen = false;
    page.once('dialog', async (dialog) => {
      taxonomyDialogSeen = true;
      await dialog.accept();
    });
    await page.keyboard.press('Escape');
    expect(taxonomyDialogSeen).toBe(true);
    await expect(page.locator('#productDrawerBackdrop')).not.toHaveClass(/open/);
  });

  test('dirty brand modal prompts on Cancel, X, backdrop click, and Escape; dismissing preserves edits and accepting discards', async ({
    page,
  }) => {
    await mockCatalogApi(page);
    await mockAdminSession(page);
    await page.goto('/admin.html');
    await page.locator('button[data-view="brands"]').click();

    await page.click('#newBrandBtn');
    await page.fill('#brandName', 'Marca En Borrador');
    await page.fill('#brandWebsite', 'https://borrador.example.com');

    const messages: string[] = [];

    // Cancel -> dismiss keeps edits intact
    page.once('dialog', async (dialog) => {
      messages.push(dialog.message());
      await dialog.dismiss();
    });
    await page.click('#cancelBrandModalBtn');
    await expect(page.locator('#brandModalBackdrop')).toBeVisible();
    await expect(page.locator('#brandName')).toHaveValue('Marca En Borrador');

    // Escape -> dismiss keeps edits intact
    page.once('dialog', async (dialog) => {
      messages.push(dialog.message());
      await dialog.dismiss();
    });
    await page.keyboard.press('Escape');
    await expect(page.locator('#brandModalBackdrop')).toBeVisible();
    await expect(page.locator('#brandName')).toHaveValue('Marca En Borrador');

    // Close (X) -> dismiss keeps edits intact
    page.once('dialog', async (dialog) => {
      messages.push(dialog.message());
      await dialog.dismiss();
    });
    await page.click('#closeBrandModalBtn');
    await expect(page.locator('#brandModalBackdrop')).toBeVisible();

    // Backdrop click -> accept discards and closes
    page.once('dialog', async (dialog) => {
      messages.push(dialog.message());
      await dialog.accept();
    });
    await page.locator('#brandModalBackdrop').click({ position: { x: 8, y: 8 } });
    await expect(page.locator('#brandModalBackdrop')).toBeHidden();
    expect(messages).toEqual(Array(4).fill(CONFIRM_TEXT));

    // Reopening starts fresh with empty fields
    await page.click('#newBrandBtn');
    await expect(page.locator('#brandName')).toHaveValue('');
    await expect(page.locator('#brandWebsite')).toHaveValue('');
  });

  test('visibilitychange with transient network abort or 503 does NOT reload or wipe edits', async ({
    page,
  }) => {
    await mockCatalogApi(page);
    let sessionMode: 'ok' | 'abort' | '503' = 'ok';
    let sessionChecks = 0;

    await page.route('**/api/auth/get-session', (route) => {
      sessionChecks++;
      if (sessionMode === 'abort') return route.abort('failed');
      if (sessionMode === '503') return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
      return route.fulfill({ json: { user: { id: '1', name: 'Editor', username: 'editor' } } });
    });

    await page.goto('/admin.html');
    await expect(page.locator('#workspace')).toBeVisible();
    await page.evaluate(() => {
      (window as unknown as { __alive?: boolean }).__alive = true;
    });

    // Open product drawer and make unsaved edits
    await page.locator('#productsTableBody [data-edit-prod]').first().click();
    await page.fill('#pName', 'Edición importante sin guardar');

    // 1. Simulate tab return during offline / network abort
    sessionMode = 'abort';
    const beforeAbort = sessionChecks;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect.poll(() => sessionChecks).toBe(beforeAbort + 1);
    await expect(page.locator('#toast')).toContainText('Sin conexión temporal');

    expect(await page.evaluate(() => (window as unknown as { __alive?: boolean }).__alive)).toBe(true);
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
    await expect(page.locator('#pName')).toHaveValue('Edición importante sin guardar');
    await expect(page.locator('#sessionExpiredBanner')).toBeHidden();

    // 2. Simulate tab return during transient 503
    sessionMode = '503';
    const before503 = sessionChecks;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect.poll(() => sessionChecks).toBe(before503 + 1);

    expect(await page.evaluate(() => (window as unknown as { __alive?: boolean }).__alive)).toBe(true);
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
    await expect(page.locator('#pName')).toHaveValue('Edición importante sin guardar');
    await expect(page.locator('#sessionExpiredBanner')).toBeHidden();
  });

  test('visibilitychange when session expires shows non-destructive banner if dirty, and reloads if clean', async ({
    page,
  }) => {
    await mockCatalogApi(page);
    let signedIn = true;
    let sessionChecks = 0;

    await page.route('**/api/auth/get-session', (route) => {
      sessionChecks++;
      return route.fulfill({
        json: signedIn ? { user: { id: '1', name: 'Editor', username: 'editor' } } : null,
      });
    });

    await page.goto('/admin.html');
    await expect(page.locator('#workspace')).toBeVisible();
    await page.evaluate(() => {
      (window as unknown as { __alive?: boolean }).__alive = true;
    });

    // Dirty drawer: session expires -> banner appears, drawer & edits stay intact
    await page.locator('#productsTableBody [data-edit-prod]').first().click();
    await page.fill('#pDescription', 'Texto largo que no debe perderse');

    signedIn = false;
    const beforeExpired = sessionChecks;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect.poll(() => sessionChecks).toBe(beforeExpired + 1);

    const banner = page.locator('#sessionExpiredBanner');
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute('role', 'alert');
    await expect(banner).toContainText('Tu sesión venció');
    expect(await page.evaluate(() => (window as unknown as { __alive?: boolean }).__alive)).toBe(true);
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
    await expect(page.locator('#pDescription')).toHaveValue('Texto largo que no debe perderse');

    // Axe accessibility check with banner visible above open drawer
    const axeResults = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axeResults.violations).toEqual([]);

    // Clicking "Recargar e iniciar sesión" reloads cleanly without beforeunload blocking
    await page.click('#sessionReloadBtn');
    await expect(page.locator('#loginForm')).toBeVisible();
    await expect(page.locator('#workspace')).toBeHidden();

    // Clean workspace: sign back in, then expire session on visibilitychange -> reloads immediately
    signedIn = true;
    await page.goto('/admin.html');
    await expect(page.locator('#workspace')).toBeVisible();
    await page.evaluate(() => {
      (window as unknown as { __cleanAlive?: boolean }).__cleanAlive = true;
    });

    signedIn = false;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.locator('#loginForm')).toBeVisible();
    await expect(page.locator('#workspace')).toBeHidden();
    expect(
      await page.evaluate(() => (window as unknown as { __cleanAlive?: boolean }).__cleanAlive),
    ).toBeUndefined();
  });
});
