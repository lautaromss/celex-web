import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { createMockCatalogPayload, mockAdminSession, mockCatalogApi } from './fixtures/catalogMock';

test.describe('Responsive admin products table & full-page product editor', () => {
  test('desktop table has zero horizontal scroll at 1280x720, 1150x720, and 980x720 with all actions unclipped', async ({
    page,
  }) => {
    const { products } = createMockCatalogPayload();
    await mockCatalogApi(page, { products });
    await mockAdminSession(page);

    for (const width of [1280, 1150, 980]) {
      await page.setViewportSize({ width, height: 720 });
      await page.goto('/admin.html', { waitUntil: 'networkidle' });

      await expect(page.locator('.table-card')).toBeVisible();
      await expect(page.locator('#mobileProductsList')).toBeHidden();

      const metrics = await page.evaluate(() => {
        const card = document.querySelector('.table-card') as HTMLElement;
        const headers = Array.from(document.querySelectorAll<HTMLElement>('.admin-table thead th'));
        const visibleHeaders = headers
          .filter((th) => window.getComputedStyle(th).display !== 'none')
          .map((th) => th.textContent?.trim());
        const inlineBrandVisible =
          window.getComputedStyle(
            document.querySelector('#productsTableBody .prod-brand-inline') as HTMLElement,
          ).display !== 'none';
        const clippedActions: string[] = [];
        document.querySelectorAll('#productsTableBody td:last-child').forEach((cell) => {
          const cellRect = cell.getBoundingClientRect();
          cell.querySelectorAll('a, button').forEach((btn) => {
            const r = btn.getBoundingClientRect();
            if (r.right > cellRect.right + 1 || r.left < cellRect.left - 1) {
              clippedActions.push((btn.textContent || '').trim());
            }
          });
        });
        return {
          pageOverflow: Math.round(
            document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
          tableOverflow: Math.round(card.scrollWidth - card.clientWidth),
          visibleHeaders,
          inlineBrandVisible,
          clippedActions,
        };
      });

      expect(metrics.pageOverflow, `page overflow at ${width}px`).toBeLessThanOrEqual(1);
      expect(metrics.tableOverflow, `table-card horizontal scroll at ${width}px`).toBeLessThanOrEqual(1);
      expect(metrics.clippedActions, `clipped actions at ${width}px`).toEqual([]);

      if (width === 1280) {
        expect(metrics.visibleHeaders).toHaveLength(5);
        expect(metrics.inlineBrandVisible).toBe(false);
      } else if (width === 1150) {
        expect(metrics.visibleHeaders).toHaveLength(4);
        expect(metrics.inlineBrandVisible).toBe(true);
      } else if (width === 980) {
        expect(metrics.visibleHeaders).toHaveLength(3);
        expect(metrics.inlineBrandVisible).toBe(true);
      }
    }

    await page.setViewportSize({ width: 1280, height: 720 });
    const axe = await new AxeBuilder({ page })
      .include('#view-products')
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    expect(axe.violations).toEqual([]);
  });

  test('switches to 2-column card grid at 900px (<= 960px) and 1-column at 390px with zero overflow', async ({
    page,
  }) => {
    const { products } = createMockCatalogPayload();
    await mockCatalogApi(page, { products });
    await mockAdminSession(page);

    await page.setViewportSize({ width: 900, height: 720 });
    await page.goto('/admin.html', { waitUntil: 'networkidle' });

    await expect(page.locator('.table-card')).toBeHidden();
    await expect(page.locator('#mobileProductsList')).toBeVisible();

    const tabletGrid = await page.evaluate(() => {
      const list = document.getElementById('mobileProductsList')!;
      const cards = Array.from(list.querySelectorAll<HTMLElement>('.m-prod-card'));
      const firstRect = cards[0]!.getBoundingClientRect();
      const secondRect = cards[1]!.getBoundingClientRect();
      return {
        overflow: Math.round(
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
        sameRow: Math.abs(firstRect.top - secondRect.top) < 8,
        secondToRight: secondRect.left > firstRect.right - 2,
      };
    });
    expect(tabletGrid.overflow).toBeLessThanOrEqual(1);
    expect(tabletGrid.sameRow).toBe(true);
    expect(tabletGrid.secondToRight).toBe(true);

    const axeTablet = await new AxeBuilder({ page })
      .include('#view-products')
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    expect(axeTablet.violations).toEqual([]);

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileStack = await page.evaluate(() => {
      const cards = Array.from(
        document.querySelectorAll<HTMLElement>('#mobileProductsList .m-prod-card'),
      );
      return {
        overflow: Math.round(
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
        stacked: cards[1]!.getBoundingClientRect().top >= cards[0]!.getBoundingClientRect().bottom - 2,
      };
    });
    expect(mobileStack.overflow).toBeLessThanOrEqual(1);
    expect(mobileStack.stacked).toBe(true);
  });

  test('create, edit, and duplicate open a full-page editor with taller Descripción and Características textboxes', async ({
    page,
  }) => {
    const { products } = createMockCatalogPayload();
    await mockCatalogApi(page, { products });
    await mockAdminSession(page);

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/admin.html', { waitUntil: 'networkidle' });

    const checks: Array<{ label: string; trigger: () => Promise<void>; expectedTitle: string }> = [
      {
        label: 'create',
        trigger: () => page.click('#heroNewProductBtn'),
        expectedTitle: 'Cargar Nuevo Instrumento',
      },
      {
        label: 'edit',
        trigger: () => page.locator('#productsTableBody [data-edit-prod="1"]').click(),
        expectedTitle: 'Modificar Producto',
      },
      {
        label: 'duplicate',
        trigger: () => page.locator('#productsTableBody [data-dup-prod="1"]').click(),
        expectedTitle: 'Duplicar Producto',
      },
    ];

    for (const item of checks) {
      await item.trigger();
      await expect(page.locator('#productDrawerBackdrop')).toBeVisible();
      await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
      await expect(page.locator('#view-products')).toBeHidden();
      await expect(page.locator('#kpiGrid')).toBeHidden();
      await expect(page.locator('#topbarTitle')).toHaveText(item.expectedTitle);

      const box = await page.evaluate(() => {
        const editor = document.getElementById('productDrawerBackdrop')!;
        const desc = document.getElementById('pDescription')!;
        const specs = document.getElementById('pCharacteristics')!;
        return {
          position: window.getComputedStyle(editor).position,
          editorWidth: Math.round(editor.getBoundingClientRect().width),
          descHeight: Math.round(desc.getBoundingClientRect().height),
          specsHeight: Math.round(specs.getBoundingClientRect().height),
          pageOverflow: Math.round(
            document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
        };
      });

      expect(box.position, `${item.label} should be in-flow full page, not fixed modal`).not.toBe('fixed');
      expect(box.editorWidth, `${item.label} editor uses full workspace width`).toBeGreaterThan(800);
      expect(box.descHeight, `${item.label} Descripción textarea height`).toBeGreaterThanOrEqual(190);
      expect(box.specsHeight, `${item.label} Características textarea height`).toBeGreaterThanOrEqual(170);
      expect(box.pageOverflow).toBeLessThanOrEqual(1);

      if (item.label === 'edit') {
        const axe = await new AxeBuilder({ page })
          .include('#productDrawerBackdrop')
          .withTags(['wcag2a', 'wcag2aa'])
          .analyze();
        expect(axe.violations).toEqual([]);
      }

      await page.click('#closeDrawerBtn');
      await expect(page.locator('#productDrawerBackdrop')).toBeHidden();
      await expect(page.locator('#view-products')).toBeVisible();
      await expect(page.locator('#kpiGrid')).toBeVisible();
    }
  });
});
