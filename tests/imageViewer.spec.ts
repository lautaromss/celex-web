import { expect, test, type Page } from '@playwright/test';
import { createMockCatalogPayload, mockCatalogApi } from './fixtures/catalogMock';

async function openGallery(page: Page) {
  const { products } = createMockCatalogPayload();
  const product = products[0]!;
  product.name =
    'Estación meteorológica con anemómetro, sensores de temperatura y pluviómetro profesional';
  product.images = products.slice(0, 3).map((p, i) => ({
    ...p.images[0]!,
    product_id: product.id,
    sort_position: i,
    is_primary: i === 0,
  }));
  await mockCatalogApi(page, { products });
  await page.goto('/catalogo.html');
  await page.click('.quote-trigger[data-quote-id="1"]');
  return product.images;
}

test('viewer starts on selected image, zooms and restores the quote dialog', async ({ page }) => {
  const photos = await openGallery(page);
  await page.click('#mNext');
  await page.click('#mImg');
  const viewer = page.locator('#imageViewer');
  const photo = page.locator('#viewerImage');
  await expect(viewer).toBeVisible();
  await expect(photo).toHaveAttribute('src', photos[1]!.url);
  await expect(photo).toHaveAttribute('alt', photos[1]!.alt_text!);
  await expect(page.locator('#viewerCount')).toHaveText('2 de 3');
  await page.click('#viewerIn');
  await expect(page.locator('#viewerReset')).toHaveText('150%');
  await page.keyboard.press('+');
  await expect(page.locator('#viewerReset')).toHaveText('200%');
  await page.keyboard.press('ArrowRight');
  await expect(photo).toHaveAttribute('src', photos[2]!.url);
  await expect(page.locator('#viewerReset')).toHaveText('100%');
  await page.click('#viewerNext');
  await expect(photo).toHaveAttribute('src', photos[0]!.url);
  await page.click('#viewerPrev');
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
  await expect(page.locator('#quoteModalBackdrop')).toBeVisible();
  await expect(page.locator('#mEnlarge')).toBeFocused();
  await expect(page.locator('#mImg')).toHaveAttribute('src', photos[2]!.url);
  await page.keyboard.press('Escape');
  await expect(page.locator('#quoteModalBackdrop')).toBeHidden();
  await page.click('.quote-trigger[data-quote-id="2"]');
  await page.click('#mEnlarge');
  await expect(page.locator('#viewerNext')).toBeHidden();
  await page.click('#viewerStage');
  await expect(page.locator('#viewerReset')).toHaveText('200%');
  for (let i = 0; i < 4; i++) await page.click('#viewerIn');
  await expect(page.locator('#viewerIn')).toBeDisabled();
  await expect(page.locator('#viewerReset')).toHaveText('400%');
  await page.keyboard.press('0');
  await expect(page.locator('#viewerReset')).toHaveText('100%');
  await page.click('#viewerClose');
  await page.click('#closeQuoteModal');
  await page.click('.quote-trigger[data-quote-id="6"]');
  await expect(page.locator('#mEnlarge')).toBeDisabled();
});

test.describe('touch gestures', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('swipe, pinch and pan stay within the fullscreen viewer', async ({ page }) => {
    const photos = await openGallery(page);
    await page.tap('#mImg');
    const viewer = page.locator('#imageViewer');
    await expect(viewer).toBeVisible();
    const box = await viewer.boundingBox();
    expect(box?.width).toBe(390);
    expect(box?.height).toBe(844);
    expect(await viewer.evaluate((el) => el.scrollWidth)).toBe(390);
    await expect(page.locator('#viewerPrev')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#viewerNext')).toBeInViewport({ ratio: 1 });
    const session = await page.context().newCDPSession(page);
    async function touch(type: 'touchStart' | 'touchMove' | 'touchEnd', ...xs: number[]) {
      await session.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: xs.map((x, id) => ({ id, x, y: 410 })),
      });
    }
    const swipe = async (a: number, b: number) => {
      await touch('touchStart', a);
      await touch('touchMove', (a + b) / 2);
      await touch('touchMove', b);
      await touch('touchEnd');
    };
    const img = page.locator('#viewerImage');
    await swipe(310, 60);
    await expect(img).toHaveAttribute('src', photos[1]!.url);
    await img.evaluate((el) => (el as HTMLImageElement).decode());
    await touch('touchStart', 145, 245);
    await touch('touchMove', 95, 295);
    await touch('touchEnd');
    await expect(page.locator('#viewerReset')).toHaveText('200%');
    const before = await img.evaluate((el) => (el as HTMLImageElement).style.transform);
    await swipe(300, 85);
    await expect(img).toHaveAttribute('src', photos[1]!.url);
    await expect
      .poll(() => img.evaluate((el) => (el as HTMLImageElement).style.transform))
      .not.toBe(before);
    await page.tap('#viewerReset');
    await swipe(60, 310);
    await expect(img).toHaveAttribute('src', photos[0]!.url);
    await swipe(60, 310);
    await expect(img).toHaveAttribute('src', photos[2]!.url);
    await page.tap('#viewerClose');
    await expect(page.locator('#mImg')).toHaveAttribute('src', photos[2]!.url);
  });
});
