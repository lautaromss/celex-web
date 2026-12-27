import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { mockAdminSession, mockCatalogApi } from './fixtures/catalogMock';

test.describe('Admin change password modal', () => {
  test('opens from sidebar, manages focus, clears inputs, and closes via Escape and backdrop', async ({
    page,
  }) => {
    await mockCatalogApi(page);
    await mockAdminSession(page);
    await page.goto('/admin.html');

    const trigger = page.locator('#changePasswordBtn');
    const backdrop = page.locator('#passwordModalBackdrop');
    const dialog = page.getByRole('dialog', { name: 'Cambiar contraseña' });

    await expect(backdrop).toBeHidden();
    await trigger.click();

    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(page.locator('#currentPassword')).toBeFocused();

    const axeResults = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axeResults.violations).toEqual([]);

    await page.fill('#currentPassword', 'old-secret-123');
    await page.fill('#newPassword', 'new-secret-456');
    await page.fill('#confirmPassword', 'new-secret-456');

    await page.keyboard.press('Escape');
    await expect(backdrop).toBeHidden();
    await expect(trigger).toBeFocused();

    await trigger.click();
    await expect(page.locator('#currentPassword')).toHaveValue('');
    await expect(page.locator('#newPassword')).toHaveValue('');
    await expect(page.locator('#confirmPassword')).toHaveValue('');

    // Clicking the backdrop outside the dialog closes it.
    await backdrop.click({ position: { x: 8, y: 8 } });
    await expect(backdrop).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('validates required fields, min length, confirmation mismatch, and same password client-side', async ({
    page,
  }) => {
    await mockCatalogApi(page);
    await mockAdminSession(page);

    let apiCalls = 0;
    await page.route('**/api/auth/change-password', (route) => {
      apiCalls++;
      return route.fulfill({ status: 200, json: { token: null, user: { id: '1' } } });
    });

    await page.goto('/admin.html');
    await page.click('#changePasswordBtn');

    const error = page.locator('#passwordFormError');

    // Empty fields
    await page.click('#savePasswordBtn');
    await expect(error).toContainText('Completá todos los campos');

    // Minimum 8 characters
    await page.fill('#currentPassword', 'actual-1234');
    await page.fill('#newPassword', 'corta');
    await page.fill('#confirmPassword', 'corta');
    await page.click('#savePasswordBtn');
    await expect(error).toContainText('al menos 8 caracteres');

    // Mismatch confirmation
    await page.fill('#newPassword', 'nueva-clave-123');
    await page.fill('#confirmPassword', 'otra-clave-999');
    await page.click('#savePasswordBtn');
    await expect(error).toContainText('no coinciden');

    // Same as current password
    await page.fill('#newPassword', 'actual-1234');
    await page.fill('#confirmPassword', 'actual-1234');
    await page.click('#savePasswordBtn');
    await expect(error).toContainText('diferente a la actual');

    expect(apiCalls).toBe(0);
  });

  test('handles wrong current password (400/401), rate limit (429), and network errors', async ({
    page,
  }) => {
    await mockCatalogApi(page);
    await mockAdminSession(page);

    const responses = [
      { status: 400, json: { code: 'INVALID_PASSWORD', message: 'Invalid password' } },
      { status: 401, json: { code: 'INVALID_PASSWORD' } },
      { status: 429, json: { message: 'Too many requests' } },
      { abort: true as const },
    ];
    let attempt = 0;

    await page.route('**/api/auth/change-password', (route) => {
      const next = responses[attempt++]!;
      if ('abort' in next) return route.abort('failed');
      return route.fulfill({ status: next.status, json: next.json });
    });

    await page.goto('/admin.html');
    await page.click('#changePasswordBtn');

    const submitAttempt = async () => {
      await page.fill('#currentPassword', 'incorrecta-123');
      await page.fill('#newPassword', 'nueva-valida-456');
      await page.fill('#confirmPassword', 'nueva-valida-456');
      await page.click('#savePasswordBtn');
    };

    // 400 wrong current password
    await submitAttempt();
    await expect(page.locator('#passwordFormError')).toContainText(
      'La contraseña actual es incorrecta',
    );
    await expect(page.locator('#currentPassword')).toHaveValue('');
    await expect(page.locator('#newPassword')).toHaveValue('');
    await expect(page.locator('#confirmPassword')).toHaveValue('');

    // 401 wrong current password
    await submitAttempt();
    await expect(page.locator('#passwordFormError')).toContainText(
      'La contraseña actual es incorrecta',
    );

    // 429 rate limit
    await submitAttempt();
    await expect(page.locator('#passwordFormError')).toContainText('Demasiados intentos');

    // Network error
    await submitAttempt();
    await expect(page.locator('#passwordFormError')).toContainText('Revisá la conexión');

    await expect(page.locator('#passwordModalBackdrop')).toBeVisible();
  });

  test('submits expected payload, shows loading state, closes modal, and displays confirmation toast on success', async ({
    page,
  }) => {
    await mockCatalogApi(page);
    await mockAdminSession(page);

    let capturedBody: unknown;
    let releaseRequest!: () => void;
    const requestReady = new Promise<void>((resolve) => {
      releaseRequest = resolve;
    });

    await page.route('**/api/auth/change-password', async (route) => {
      capturedBody = route.request().postDataJSON();
      await requestReady;
      await route.fulfill({
        status: 200,
        json: { token: null, user: { id: '1', name: 'Editor' } },
      });
    });

    await page.goto('/admin.html');
    await page.click('#changePasswordBtn');
    await page.fill('#currentPassword', 'clave-actual-123');
    await page.fill('#newPassword', 'clave-nueva-456');
    await page.fill('#confirmPassword', 'clave-nueva-456');

    const submitPromise = page.click('#savePasswordBtn');
    await expect(page.locator('#savePasswordBtn')).toBeDisabled();
    await expect(page.locator('#savePasswordBtn')).toHaveText('Actualizando…');
    releaseRequest();
    await submitPromise;

    expect(capturedBody).toEqual({
      currentPassword: 'clave-actual-123',
      newPassword: 'clave-nueva-456',
      revokeOtherSessions: false,
    });

    await expect(page.locator('#passwordModalBackdrop')).toBeHidden();
    await expect(page.locator('#toast')).toHaveClass(/show/);
    await expect(page.locator('#toast')).toContainText('Contraseña actualizada');
    await expect(page.locator('#currentPassword')).toHaveValue('');
    await expect(page.locator('#newPassword')).toHaveValue('');
    await expect(page.locator('#confirmPassword')).toHaveValue('');
  });

  test('works cleanly on mobile viewport without overlapping the sidebar drawer', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockCatalogApi(page);
    await mockAdminSession(page);
    await page.goto('/admin.html');

    await page.click('#openRailBtn');
    await expect(page.locator('#adminRail')).toHaveClass(/open/);

    await page.click('#changePasswordBtn');
    await expect(page.locator('#adminRail')).not.toHaveClass(/open/);
    await expect(page.getByRole('dialog', { name: 'Cambiar contraseña' })).toBeVisible();

    const axeResults = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axeResults.violations).toEqual([]);

    await page.click('#cancelPasswordModalBtn');
    await expect(page.locator('#passwordModalBackdrop')).toBeHidden();
    await expect(page.locator('#openRailBtn')).toBeFocused();
  });
});
