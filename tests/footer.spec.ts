import { expect, test } from '@playwright/test';
import { mockCatalogApi } from './fixtures/catalogMock';

test('shared footer links to categories, local contact and home sections', async ({ page }) => {
  await mockCatalogApi(page);
  await page.goto('/');
  const footer = page.locator('.site-footer');
  const links = footer.locator('.footer-links a');
  const labels = await links.allTextContents();
  await expect(footer.locator('.social-subtle svg')).toHaveCount(2);
  await links.getByText('Instrumentos de Medición').click();
  await expect(page).toHaveURL(/cat=instrumentos-de-medicion/);
  await expect(links).toHaveText(labels);
  await expect(footer.locator('.social-subtle svg')).toHaveCount(2);
  await page.setViewportSize({ width: 320, height: 700 });
  await links.getByText('Instrumentos Ópticos').click();
  await expect(page).toHaveURL(/cat=instrumentos-opticos/);
  await links.getByText('Contacto').click();
  await expect(page).toHaveURL(/catalogo.html.*#contacto$/);
  await links.getByText('Marcas').click();
  await expect(page).toHaveURL(/index.html#marcas$/);
});
