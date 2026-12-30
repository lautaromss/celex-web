import { expect, test } from '@playwright/test';
import { mockCatalogApi } from './fixtures/catalogMock';

test('shared header fits both pages and keeps catalog filters', async ({ page }) => {
  await mockCatalogApi(page);
  const header = page.locator('.site-header');
  const toggle = header.locator('#menuToggle');
  for (const path of ['/index.html', '/catalogo.html?q=test']) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    for (const menu of ['.nav-desktop', '#mobileDrawer']) {
      await expect(header.locator(menu + ' a')).toHaveText(
        ['Inicio', 'Productos', 'Marcas', 'Industrias', 'Nosotros', 'Contacto'],
      );
      const active = header.locator(menu + ' [aria-current="page"]');
      await expect(active).toHaveText(path.includes('catalogo') ? 'Productos' : 'Inicio');
      await expect(active).toHaveCSS('text-decoration-line', 'underline');
      await expect(active).toHaveCSS('text-decoration-color', 'rgb(245, 162, 46)');
    }
    for (const width of [1440, 1241, 1024, 961, 768, 390, 381, 320]) {
      await page.setViewportSize({ width, height: 800 });
      const fits = await header.locator('.header-inner').evaluate(el => el.scrollWidth <= el.clientWidth);
      expect(fits, path + ' at ' + width).toBe(true);
    }
    await toggle.click();
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  }
  await toggle.click();
  await header.locator('#mobileDrawer [aria-current]').click();
  await expect(page).toHaveURL(/catalogo\?q=test#top$/);
  await expect(header.locator('#mobileDrawer')).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 900 });
  await header.locator('.nav-desktop').getByText('Marcas').click();
  await expect(page).toHaveURL(/\/#marcas$/);
});
