import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mockCatalogApi, mockAdminSession } from './fixtures/catalogMock';

const SCREENSHOT_DIR = process.env.AUDIT_SCREENSHOT_DIR || '';

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 820, height: 1024 },
  { name: 'mobile', width: 390, height: 844 },
] as const;

const PAGES = [
  { name: 'home', url: '/index.html', readySelector: '#featuredProductsGrid .product-card' },
  { name: 'catalog', url: '/catalogo.html', readySelector: '#productsGrid .product-card:not(.skeleton-card)' },
  { name: 'admin', url: '/admin.html', readySelector: '#productsTableBody tr:visible, #mobileProductsList .m-prod-card:visible' },
] as const;

async function maybeScreenshot(page: Page, filename: string, fullPage = true): Promise<void> {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, filename),
    fullPage,
  });
}

async function auditLayoutAndAssets(page: Page): Promise<{
  overflowPx: number;
  brokenImages: Array<{ src: string; alt: string }>;
  distortedImages: Array<{ src: string; ratioDiff: number }>;
  smallTapTargets: Array<{ tag: string; text: string; width: number; height: number }>;
}> {
  return page.evaluate(async () => {
    // Trigger lazy images to load before inspecting them
    const imgs = Array.from(document.querySelectorAll('img'));
    for (const img of imgs) {
      if (img.loading === 'lazy') {
        img.loading = 'eager';
      }
    }

    await Promise.all(
      imgs
        .filter((img) => {
          const style = window.getComputedStyle(img);
          return style.display !== 'none' && style.visibility !== 'hidden' && img.getAttribute('src');
        })
        .map(
          (img) =>
            img.complete
              ? Promise.resolve()
              : new Promise<void>((resolve) => {
                  const done = () => resolve();
                  img.addEventListener('load', done, { once: true });
                  img.addEventListener('error', done, { once: true });
                  setTimeout(done, 4000);
                }),
        ),
    );

    const overflowPx = Math.round(
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );

    const brokenImages: Array<{ src: string; alt: string }> = [];
    const distortedImages: Array<{ src: string; ratioDiff: number }> = [];

    for (const img of imgs) {
      const rect = img.getBoundingClientRect();
      const style = window.getComputedStyle(img);
      const isVisible =
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        parseFloat(style.opacity) > 0 &&
        rect.width > 0 &&
        rect.height > 0;

      if (!isVisible) continue;

      if (!img.complete || img.naturalWidth === 0) {
        brokenImages.push({ src: img.getAttribute('src') ?? '', alt: img.alt });
        continue;
      }

      const objectFit = style.objectFit;
      if (objectFit === 'fill' || !objectFit) {
        const naturalRatio = img.naturalWidth / img.naturalHeight;
        const renderedRatio = rect.width / rect.height;
        const ratioDiff = Math.max(naturalRatio / renderedRatio, renderedRatio / naturalRatio);
        if (ratioDiff > 1.35) {
          distortedImages.push({
            src: img.getAttribute('src') ?? '',
            ratioDiff: Number(ratioDiff.toFixed(2)),
          });
        }
      }
    }

    const smallTapTargets: Array<{ tag: string; text: string; width: number; height: number }> = [];
    if (window.innerWidth <= 480) {
      const interactives = Array.from(
        document.querySelectorAll<HTMLElement>('button, a, input, select'),
      );
      for (const el of interactives) {
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          rect.width === 0 ||
          rect.height === 0
        ) {
          continue;
        }
        if (rect.width < 36 || rect.height < 36) {
          smallTapTargets.push({
            tag: el.tagName.toLowerCase(),
            text: (el.textContent || el.getAttribute('aria-label') || el.id || '').trim().slice(0, 40),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          });
        }
      }
    }

    return { overflowPx, brokenImages, distortedImages, smallTapTargets };
  });
}

test.describe('Visual, Layout, Runtime & Accessibility Audit', () => {
  for (const pageSpec of PAGES) {
    for (const vp of VIEWPORTS) {
      test(`${pageSpec.name} @ ${vp.name} (${vp.width}x${vp.height})`, async ({ page }) => {
        const pageErrors: string[] = [];
        const consoleErrors: string[] = [];
        const failedRequests: string[] = [];

        page.on('pageerror', (err) => pageErrors.push(err.message));
        page.on('console', (msg) => {
          if (msg.type() === 'error') {
            const loc = msg.location()?.url ? ` [${msg.location().url}]` : '';
            consoleErrors.push(`${msg.text()}${loc}`);
          }
        });
        page.on('response', (res) => {
          if (res.status() >= 400) {
            failedRequests.push(`${res.status()} ${res.url()}`);
          }
        });

        await page.setViewportSize({ width: vp.width, height: vp.height });
        await mockCatalogApi(page);
        if (pageSpec.name === 'admin') await mockAdminSession(page);

        await page.goto(pageSpec.url, { waitUntil: 'networkidle' });
        await page.locator(pageSpec.readySelector).first().waitFor({ state: 'visible' });

        const audit = await auditLayoutAndAssets(page);
        await maybeScreenshot(page, `${pageSpec.name}-${vp.name}.png`, true);

        const axeResults = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();

        const axeSummary = axeResults.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          nodes: v.nodes.slice(0, 4).map((n) => ({
            target: n.target,
            failureSummary: n.failureSummary,
          })),
        }));

        expect.soft(pageErrors, 'Uncaught page errors').toEqual([]);
        expect.soft(consoleErrors, 'Console errors').toEqual([]);
        expect.soft(failedRequests, 'Failed local requests').toEqual([]);
        expect.soft(audit.overflowPx, 'Horizontal overflow (px)').toBeLessThanOrEqual(1);
        expect.soft(audit.brokenImages, 'Broken visible images').toEqual([]);
        expect.soft(audit.distortedImages, 'Distorted images').toEqual([]);
        expect.soft(axeSummary, 'WCAG A/AA accessibility violations').toEqual([]);
      });
    }
  }

  test('interactive states layout, a11y, and screenshots', async ({ page }) => {
    const assertNoAxeViolations = async (label: string): Promise<void> => {
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      const summary = results.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        nodes: v.nodes.slice(0, 3).map((n) => ({
          target: n.target,
          failureSummary: n.failureSummary,
        })),
      }));
      expect.soft(summary, `WCAG violations in ${label}`).toEqual([]);
    };

    // Home mobile: hero horizontal padding + mobile drawer + slide 2
    await page.setViewportSize({ width: 390, height: 844 });
    await mockCatalogApi(page);
    await page.goto('/index.html', { waitUntil: 'networkidle' });
    const heroPadLeft = await page
      .locator('.banner-inner')
      .evaluate((el) => parseFloat(window.getComputedStyle(el).paddingLeft));
    expect(heroPadLeft).toBeGreaterThanOrEqual(16);

    await page.locator('#menuToggle').click();
    await maybeScreenshot(page, 'state-home-mobile-drawer.png', false);
    await page.keyboard.press('Escape');
    await expect(page.locator('#mobileDrawer')).not.toHaveClass(/open/);
    await page.locator('#nextSlide').click();
    await page.waitForTimeout(200);
    await maybeScreenshot(page, 'state-home-mobile-slide2.png', false);

    // Catalog: quote modal (desktop + mobile) + mobile filter drawer
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockCatalogApi(page);
    await page.goto('/catalogo.html', { waitUntil: 'networkidle' });
    await page.locator('#productsGrid .product-card .quote-trigger').first().click();
    await expect(page.locator('#quoteModalBackdrop')).toHaveClass(/open/);
    await assertNoAxeViolations('catalog quote modal');
    await maybeScreenshot(page, 'state-catalog-quote-modal-desktop.png', false);
    await page.keyboard.press('Escape');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#openFilterMobile').click();
    await assertNoAxeViolations('catalog mobile filter drawer');
    await maybeScreenshot(page, 'state-catalog-filter-drawer-mobile.png', false);
    await page.keyboard.press('Escape');
    await expect(page.locator('#filterRail')).not.toHaveClass(/mobile-open/);

    await page.locator('#productsGrid .product-card .quote-trigger').first().click();
    await maybeScreenshot(page, 'state-catalog-quote-modal-mobile.png', false);
    await page.keyboard.press('Escape');

    // Admin: closed mobile rail casts no shadow + open editor drawer + subcategories/industries a11y
    await page.setViewportSize({ width: 390, height: 844 });
    await mockAdminSession(page);
    await page.goto('/admin.html', { waitUntil: 'networkidle' });
    const closedRailStyle = await page.locator('#adminRail').evaluate((el) => {
      const s = window.getComputedStyle(el);
      return { visibility: s.visibility, boxShadow: s.boxShadow };
    });
    expect(closedRailStyle.visibility).toBe('hidden');
    expect(closedRailStyle.boxShadow).toBe('none');

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('#heroNewProductBtn').click();
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
    await assertNoAxeViolations('admin editor drawer');
    await maybeScreenshot(page, 'state-admin-editor-drawer-desktop.png', false);
    await page.locator('#closeDrawerBtn').click();

    await page.locator('button[data-view="subcategories"]').click();
    await page.waitForTimeout(200);
    await assertNoAxeViolations('admin subcategories view');
    await maybeScreenshot(page, 'state-admin-subcategories-desktop.png', true);

    await page.locator('button[data-view="industries"]').click();
    await page.waitForTimeout(200);
    await assertNoAxeViolations('admin industries view');
  });
});
