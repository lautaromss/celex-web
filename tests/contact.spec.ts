import { expect, test } from '@playwright/test';
import { mockCatalogApi } from './fixtures/catalogMock';

test('shared contact channels preserve catalog quote messages', async ({ page }) => {
  await mockCatalogApi(page);
  const contact = page.locator('#contacto');
  await page.goto('/');
  const channels = await contact.locator('.ch-kicker').allTextContents();
  expect(channels).toHaveLength(3);
  await expect(contact.locator('#waCard')).toHaveAttribute('href', 'https://wa.me/5491167357139');
  await page.goto('/catalogo.html');
  await page.locator('.nav-desktop').getByRole('link', { name: 'Contacto' }).click();
  await expect(contact).toBeInViewport();
  await expect(contact.locator('.ch-kicker')).toHaveText(channels);
  await expect(contact.locator('#inquiryContext')).toBeHidden();
  const wa = new URL(await contact.locator('#waCard').evaluate(a => (a as HTMLAnchorElement).href));
  expect(wa.searchParams.get('text')).toContain('desde el catálogo web');
  await expect(contact.locator('#mailCard')).toHaveAttribute('href', /subject=Solicitud%20de%20cotizaci/);
  await expect(contact.locator('a[href^="tel:"]')).toHaveCount(3);
  await expect(contact.locator('.address-map-link')).toHaveAttribute('href', 'https://maps.app.goo.gl/A8c9eHjF8Bxjkia5A');
  await expect(contact).toContainText('8:00 a 16:45');
});
