import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { ApiProduct } from '../src/types/liveCatalog';
import { createMockCatalogPayload, mockAdminSession, mockCatalogApi } from './fixtures/catalogMock';

function buildFixtureProducts(): ApiProduct[] {
  const { products } = createMockCatalogPayload();
  // Keep 6 products with a realistic mix of published/draft, featured/non-featured, and single-leaf subcategory items:
  // id 1: published + featured (cat 11 only -> single-leaf reorderable)
  // id 2: published + featured (cat 11 only -> single-leaf reorderable)
  // id 3: draft + featured (cat 11 only -> single-leaf reorderable, tests both .draft-label and .featured-label)
  // id 4: published + not featured (cat 21 only)
  // id 5: draft + not featured (cat 22 only)
  // id 6: published + not featured + empty slug (edge case: must not render broken /producto/ link)
  return [
    { ...products[0]!, published: true, featured: true, category_ids: [11] },
    { ...products[1]!, published: true, featured: true, category_ids: [11] },
    { ...products[2]!, published: false, featured: true, category_ids: [11] },
    { ...products[3]!, published: true, featured: false, category_ids: [21] },
    { ...products[4]!, published: false, featured: false, category_ids: [22] },
    { ...products[5]!, published: true, featured: false, slug: '', category_ids: [11] },
  ];
}

async function setupAdmin(page: Page, products = buildFixtureProducts()): Promise<void> {
  await mockCatalogApi(page, { products });
  await mockAdminSession(page);
  await page.goto('/admin.html', { waitUntil: 'networkidle' });
  await page
    .locator('#productsTableBody tr:visible, #mobileProductsList .m-prod-card:visible')
    .first()
    .waitFor({ state: 'visible' });
}

async function expectNoAxeViolations(page: Page, contextLabel: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const summary = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.slice(0, 3).map((n) => ({
      target: n.target,
      failureSummary: n.failureSummary,
    })),
  }));
  expect(summary, `WCAG AA violations in ${contextLabel}`).toEqual([]);
}

test.describe('Admin featured visibility, filtering & direct live product links', () => {
  test('KPI shows published, draft, and featured counts; badges render on desktop and filter combines cleanly with status and leaf reorder', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await setupAdmin(page);

    // 4 published (ids 1, 2, 4, 6), 2 drafts (ids 3, 5), 3 featured (ids 1, 2, 3)
    await expect(page.locator('#kpiTotal')).toHaveText('6');
    await expect(page.locator('#kpiSplit')).toHaveText(
      '4 publicados · 2 borradores · 3 destacados',
    );

    const rows = page.locator('#productsTableBody tr');
    await expect(rows).toHaveCount(6);

    // Featured badge renders on featured items (ids 1, 2, 3) and not on non-featured (4, 5, 6)
    await expect(page.locator('#productsTableBody tr[data-order-id="1"] .featured-label')).toContainText(
      'Destacado',
    );
    await expect(page.locator('#productsTableBody tr[data-order-id="1"] .draft-label')).toHaveCount(0);
    // Featured draft (id 3) displays BOTH .draft-label and .featured-label
    await expect(page.locator('#productsTableBody tr[data-order-id="3"] .draft-label')).toContainText(
      'Borrador',
    );
    await expect(page.locator('#productsTableBody tr[data-order-id="3"] .featured-label')).toContainText(
      'Destacado',
    );
    await expect(page.locator('#productsTableBody tr[data-order-id="4"] .featured-label')).toHaveCount(0);

    // Leaf subcategory selection shows reorder handles when no other filter is active
    await page.selectOption('#fCategory', '11');
    await expect(rows).toHaveCount(4);
    await expect(rows.locator('[data-step]')).not.toHaveCount(0);

    // Enabling "Solo destacados" filters the leaf and hides reorder handles
    await page.locator('#fFeatured').check();
    await expect(rows).toHaveCount(3);
    await expect(rows.locator('[data-step]')).toHaveCount(0);
    await expect(page.locator('#orderHint')).toContainText('Quitá los demás filtros');

    // Combine with #fStatus = published -> only published featured products (exact homepage set)
    await page.selectOption('#fStatus', 'published');
    await expect(rows).toHaveCount(2);
    await expect(page.locator('#productsTableBody tr[data-order-id="1"]')).toBeVisible();
    await expect(page.locator('#productsTableBody tr[data-order-id="2"]')).toBeVisible();

    // Combine with #fStatus = draft -> only featured drafts
    await page.selectOption('#fStatus', 'draft');
    await expect(rows).toHaveCount(1);
    await expect(page.locator('#productsTableBody tr[data-order-id="3"]')).toBeVisible();

    // Axe check while featured filter + draft/featured badges are active
    await expectNoAxeViolations(page, 'desktop filtered table with featured & draft badges');

    // Reset with #fClear clears #fFeatured and restores all products
    await page.click('#fClear');
    await expect(page.locator('#fFeatured')).not.toBeChecked();
    await expect(page.locator('#fStatus')).toHaveValue('');
    await expect(page.locator('#fCategory')).toHaveValue('');
    await expect(rows).toHaveCount(6);

    // Filter alone by "Solo destacados" across all categories
    await page.getByLabel('Solo destacados').check();
    await expect(rows).toHaveCount(3);
    await page.getByLabel('Solo destacados').uncheck();
    await expect(rows).toHaveCount(6);
  });

  test('published products expose direct /producto/<slug> links in table and edit drawer; drafts and new products hide dead links', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await setupAdmin(page);

    // Published product with slug (id 1) -> has Ver ↗ link with target/rel/aria-label
    const pubLink = page.locator('#productsTableBody tr[data-order-id="1"] a.prod-live-link');
    await expect(pubLink).toBeVisible();
    await expect(pubLink).toHaveAttribute('href', '/producto/klimalogg-pro');
    await expect(pubLink).toHaveAttribute('target', '_blank');
    await expect(pubLink).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(pubLink).toHaveAttribute(
      'aria-label',
      'Ver KlimaLogg Pro Termohigrómetro Datalogger en el sitio',
    );

    // Draft product (id 3) and published product without slug (id 6) -> no dead public link
    await expect(page.locator('#productsTableBody tr[data-order-id="3"] a.prod-live-link')).toHaveCount(0);
    await expect(page.locator('#productsTableBody tr[data-order-id="5"] a.prod-live-link')).toHaveCount(0);
    await expect(page.locator('#productsTableBody tr[data-order-id="6"] a.prod-live-link')).toHaveCount(0);

    // Edit drawer for published product (id 1): shows #pLiveLink, hides #pDraftHint
    await page.locator('#productsTableBody [data-edit-prod="1"]').click();
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
    const drawerLiveLink = page.locator('#pLiveLink');
    await expect(drawerLiveLink).toBeVisible();
    await expect(drawerLiveLink).toContainText('Ver ficha pública');
    await expect(drawerLiveLink).toHaveAttribute('href', '/producto/klimalogg-pro');
    await expect(drawerLiveLink).toHaveAttribute('target', '_blank');
    await expect(drawerLiveLink).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(page.locator('#pDraftHint')).toBeHidden();
    await expectNoAxeViolations(page, 'edit drawer for published product');
    await page.click('#closeDrawerBtn');

    // Edit drawer for draft product (id 3): hides #pLiveLink, shows #pDraftHint
    await page.locator('#productsTableBody [data-edit-prod="3"]').click();
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
    await expect(page.locator('#pLiveLink')).toBeHidden();
    await expect(page.locator('#pDraftHint')).toBeVisible();
    await expect(page.locator('#pDraftHint')).toContainText(
      'En borrador: publicalo para verlo en el catálogo público.',
    );
    await expectNoAxeViolations(page, 'edit drawer for draft product');
    await page.click('#closeDrawerBtn');

    // New product drawer: hides both #pLiveLink and #pDraftHint
    await page.click('#heroNewProductBtn');
    await expect(page.locator('#productDrawerBackdrop')).toHaveClass(/open/);
    await expect(page.locator('#pLiveLink')).toBeHidden();
    await expect(page.locator('#pDraftHint')).toBeHidden();
    await page.click('#closeDrawerBtn');
  });

  test('desktop action cells do not overflow or clip at 960px and 1280px', async ({ page }) => {
    for (const width of [960, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await setupAdmin(page);

      const layoutCheck = await page.evaluate(() => {
        const overflowPx = Math.round(
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        const clippedActions: string[] = [];
        document.querySelectorAll('#productsTableBody td:last-child').forEach((cell) => {
          const cellRect = cell.getBoundingClientRect();
          cell.querySelectorAll('a, button').forEach((btn) => {
            const btnRect = btn.getBoundingClientRect();
            if (btnRect.right > cellRect.right + 1 || btnRect.left < cellRect.left - 1) {
              clippedActions.push((btn.textContent || '').trim());
            }
          });
        });
        return { overflowPx, clippedActions };
      });

      expect(layoutCheck.overflowPx, `page horizontal overflow at ${width}px`).toBeLessThanOrEqual(1);
      expect(layoutCheck.clippedActions, `clipped action buttons at ${width}px`).toEqual([]);
    }
  });

  test('mobile cards show featured badges, live links, filter correctly, have zero overflow at 390px, and pass Axe WCAG AA', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setupAdmin(page);

    const cards = page.locator('#mobileProductsList .m-prod-card');
    await expect(cards).toHaveCount(6);

    // Featured badge and live link on published featured card (id 1)
    const card1 = page.locator('#mobileProductsList .m-prod-card[data-order-id="1"]');
    await expect(card1.locator('.featured-label')).toContainText('Destacado');
    const card1Link = card1.locator('a.prod-live-link');
    await expect(card1Link).toBeVisible();
    await expect(card1Link).toHaveAttribute('href', '/producto/klimalogg-pro');
    await expect(card1Link).toHaveAttribute('target', '_blank');
    await expect(card1Link).toHaveAttribute('rel', 'noopener noreferrer');

    // Featured draft card (id 3): both badges visible, no live link
    const card3 = page.locator('#mobileProductsList .m-prod-card[data-order-id="3"]');
    await expect(card3.locator('.draft-label')).toContainText('Borrador');
    await expect(card3.locator('.featured-label')).toContainText('Destacado');
    await expect(card3.locator('a.prod-live-link')).toHaveCount(0);

    // Filter on mobile with Solo destacados
    await page.locator('#fFeatured').check();
    await expect(cards).toHaveCount(3);

    // No horizontal overflow at 390px, and check with leaf reorder tools active too
    const mobileOverflowFiltered = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(mobileOverflowFiltered).toBeLessThanOrEqual(1);

    await page.click('#fClear');
    await page.selectOption('#fCategory', '11');
    const mobileOverflowReorder = await page.evaluate(() => {
      const overflowPx = Math.round(
        document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      const clipped: string[] = [];
      document.querySelectorAll('#mobileProductsList .m-prod-card').forEach((card) => {
        const cardRect = card.getBoundingClientRect();
        card.querySelectorAll('.m-prod-actions a, .m-prod-actions button').forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.right > cardRect.right + 1 || r.left < cardRect.left - 1) {
            clipped.push((el.textContent || '').trim());
          }
        });
      });
      return { overflowPx, clipped };
    });
    expect(mobileOverflowReorder.overflowPx).toBeLessThanOrEqual(1);
    expect(mobileOverflowReorder.clipped).toEqual([]);

    await expectNoAxeViolations(page, 'mobile admin view at 390px');
  });
});
