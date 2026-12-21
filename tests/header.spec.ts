import { expect, test } from '@playwright/test';
import { mockCatalogApi } from './fixtures/catalogMock';

test('shared header fits both pages and keeps catalog filters', async ({ page }) => {
  await mockCatalogApi(page);
  const header = page.locator('.site-header');
  const toggle = header.locator('#menuToggle');
  for (const path of ['/index.html', '/catalogo.html?q=test']) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    await expect(header.locator('.nav-desktop a')).toHaveText(
      ['Productos', 'Industrias', 'Marcas', 'Nosotros', 'Contacto'],
    );
    for (const width of [1440, 1241, 1024, 961, 768, 390, 381, 320]) {
      await page.setViewportSize({ width, height: 800 });
      const fits = await header.locator('.header-inner').evaluate(el => el.scrollWidth <= el.clientWidth);
      expect(fits, path + ' at ' + width).toBe(true);
    }
    await toggle.click();
    await expect(header.locator('#mobileDrawer [aria-current]')).toHaveText(
      path.includes('catalogo') ? 'Catálogo Completo' : 'Inicio',
    );
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  }
  await toggle.click();
  await header.locator('#mobileDrawer [aria-current]').click();
  await expect(page).toHaveURL(/catalogo.html\?q=test#top$/);
  await expect(header.locator('#mobileDrawer')).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 900 });
  await header.locator('.nav-desktop').getByText('Productos').click();
  await expect(page).toHaveURL(/index.html#productos$/);
});
