import { apiClient, ApiError } from '../../api/client';
import { getById } from '../../utils/dom';

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

interface PasswordModalOptions {
  onSuccess: (title: string, message: string) => void;
  onBeforeOpen?: () => void;
}

function getErrorCode(details: unknown): string | undefined {
  if (details && typeof details === 'object' && 'code' in details) {
    const code = (details as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

function getApiErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const code = getErrorCode(error.details);
    if (error.status === 400) {
      if (code === 'PASSWORD_TOO_SHORT') {
        return `La nueva contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`;
      }
      if (code === 'PASSWORD_TOO_LONG') {
        return `La nueva contraseña no puede superar los ${MAX_PASSWORD_LENGTH} caracteres.`;
      }
      return 'La contraseña actual es incorrecta.';
    }
    if (error.status === 401) {
      if (code === 'UNAUTHORIZED') {
        return 'Tu sesión venció. Volvé a iniciar sesión.';
      }
      return 'La contraseña actual es incorrecta.';
    }
    if (error.status === 429) {
      return 'Demasiados intentos. Volvé a intentar más tarde.';
    }
  }
  return 'No se pudo actualizar la contraseña. Revisá la conexión e intentá nuevamente.';
}

export function setupPasswordModal({ onSuccess, onBeforeOpen }: PasswordModalOptions) {
  const trigger = getById<HTMLButtonElement>('changePasswordBtn');
  const backdrop = getById('passwordModalBackdrop');
  const dialog = getById('passwordModalDialog');
  const form = getById<HTMLFormElement>('changePasswordForm');
  const closeBtn = getById<HTMLButtonElement>('closePasswordModalBtn');
  const cancelBtn = getById<HTMLButtonElement>('cancelPasswordModalBtn');
  const saveBtn = getById<HTMLButtonElement>('savePasswordBtn');
  const currentInput = getById<HTMLInputElement>('currentPassword');
  const newInput = getById<HTMLInputElement>('newPassword');
  const confirmInput = getById<HTMLInputElement>('confirmPassword');
  const errorEl = getById('passwordFormError');

  let submitting = false;
  let previousFocus: HTMLElement | null = null;

  function clearInputs(): void {
    currentInput.value = '';
    newInput.value = '';
    confirmInput.value = '';
  }

  function setError(message: string): void {
    errorEl.textContent = message;
  }

  function isOpen(): boolean {
    return !backdrop.hidden;
  }

  function open(): void {
    if (isOpen()) return;
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    onBeforeOpen?.();
    clearInputs();
    setError('');
    backdrop.hidden = false;
    currentInput.focus();
  }

  function close(): void {
    if (!isOpen() || submitting) return;
    clearInputs();
    setError('');
    backdrop.hidden = true;
    const isFocusable = (el: HTMLElement | null): el is HTMLElement =>
      Boolean(el && el.isConnected && window.getComputedStyle(el).visibility !== 'hidden');
    const target = isFocusable(previousFocus)
      ? previousFocus
      : isFocusable(trigger)
        ? trigger
        : getById<HTMLButtonElement>('openRailBtn');
    previousFocus = null;
    target.focus();
  }

  function setBusy(busy: boolean): void {
    submitting = busy;
    saveBtn.disabled = busy;
    cancelBtn.disabled = busy;
    closeBtn.disabled = busy;
    currentInput.disabled = busy;
    newInput.disabled = busy;
    confirmInput.disabled = busy;
    saveBtn.textContent = busy ? 'Actualizando…' : 'Actualizar contraseña';
  }

  trigger.addEventListener('click', open);
  closeBtn.addEventListener('click', close);
  cancelBtn.addEventListener('click', close);

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });

  document.addEventListener('keydown', (event) => {
    if (!isOpen()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'Tab') {
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null);
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting) return;

    const currentPassword = currentInput.value;
    const newPassword = newInput.value;
    const confirmPassword = confirmInput.value;

    if (!currentPassword || !newPassword || !confirmPassword) {
      setError('Completá todos los campos.');
      if (!currentPassword) currentInput.focus();
      else if (!newPassword) newInput.focus();
      else confirmInput.focus();
      return;
    }

    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setError(`La nueva contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`);
      newInput.focus();
      return;
    }

    if (newPassword.length > MAX_PASSWORD_LENGTH) {
      setError(`La nueva contraseña no puede superar los ${MAX_PASSWORD_LENGTH} caracteres.`);
      newInput.focus();
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('La nueva contraseña y su confirmación no coinciden.');
      confirmInput.focus();
      return;
    }

    if (newPassword === currentPassword) {
      setError('La nueva contraseña debe ser diferente a la actual.');
      newInput.focus();
      return;
    }

    setError('');
    setBusy(true);
    let succeeded = false;
    try {
      await apiClient.post('/auth/change-password', {
        currentPassword,
        newPassword,
        revokeOtherSessions: false,
      });
      succeeded = true;
    } catch (error) {
      setError(getApiErrorMessage(error));
    } finally {
      clearInputs();
      setBusy(false);
    }

    if (succeeded) {
      close();
      onSuccess('Contraseña actualizada', 'Tu contraseña se cambió correctamente.');
    } else {
      currentInput.focus();
    }
  });

  return { open, close, isOpen };
}
