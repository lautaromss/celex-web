import { apiClient, ApiError } from '../../api/client';
import { getById } from '../../utils/dom';

type Session = { user: { id: string; name: string; username: string } } | null;
const session = () => apiClient.get<Session>('/auth/get-session');

export function startSession(loadCatalog: () => Promise<void>) {
  const workspace = getById('workspace');
  const login = getById('loginPage');
  const form = getById<HTMLFormElement>('loginForm');
  const submit = getById<HTMLButtonElement>('loginBtn');
  const logout = getById<HTMLButtonElement>('logoutBtn');
  const retry = getById('retrySession');
  const message = getById('authMessage');
  const password = getById<HTMLInputElement>('password');
  const username = getById<HTMLInputElement>('username');
  let userId: string | undefined;

  function status(text: string, error = false) {
    message.textContent = text;
    message.classList.toggle('error', error);
  }

  function reset() {
    workspace.hidden = true;
    // Discard the previous user's entire in-memory catalog and open editors.
    location.reload();
  }

  async function restore(afterLogin = false) {
    retry.hidden = form.hidden = true;
    status('Verificando sesión…');
    try {
      const current = await session();
      if (!current) {
        status(
          afterLogin ? 'No se pudo mantener la sesión. Revisá las cookies del navegador.' : '',
          afterLogin,
        );
        form.hidden = false;
        username.focus();
        return;
      }
      userId = current.user.id;
      status('Cargando catálogo…');
      await loadCatalog();
      getById('apiStatusPill').textContent = current.user.name || current.user.username;
      getById('apiStatusPill').classList.add('live');
      login.hidden = true;
      workspace.hidden = false;
    } catch (error) {
      status(
        error instanceof ApiError && error.status === 503
          ? 'El acceso de administración no está configurado.'
          : 'No se pudo cargar el panel. Verificá la conexión con la API.',
        true,
      );
      retry.hidden = false;
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    status('Iniciando sesión…');
    try {
      await apiClient.post('/auth/sign-in/username', {
        username: username.value.trim(),
        password: password.value,
        rememberMe: true,
      });
      await restore(true);
    } catch (error) {
      const code = error instanceof ApiError ? error.status : 0;
      status(
        code === 401 || code === 400
          ? 'Usuario o contraseña incorrectos.'
          : code === 429
            ? 'Demasiados intentos. Volvé a intentar más tarde.'
            : 'No se pudo iniciar sesión. Revisá la conexión.',
        true,
      );
      password.focus();
    } finally {
      password.value = '';
      submit.disabled = false;
    }
  });
  logout.addEventListener('click', async () => {
    logout.disabled = true;
    try {
      await apiClient.post('/auth/sign-out', {});
      reset();
    } catch {
      logout.disabled = false;
      window.alert('No se pudo cerrar la sesión. Volvé a intentarlo.');
    }
  });
  retry.addEventListener('click', () => void restore());
  window.addEventListener('session-expired', reset);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) reset();
  });
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || !userId || workspace.hidden) return;
    try {
      if ((await session())?.user.id !== userId) reset();
    } catch {
      reset();
    }
  });
  void restore();
}
