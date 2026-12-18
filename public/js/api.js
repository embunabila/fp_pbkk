// Shared by every page.
// Access token lives in memory only; the refresh token is an httpOnly cookie.
const Api = (() => {
  let accessToken = null;
  let currentUser = null;
  let refreshing = null;

  function refresh() {
    // One refresh at a time, shared by concurrent callers.
    refreshing ??= fetch('/auth/refresh', { method: 'POST', credentials: 'include' })
      .then(async (res) => {
        if (!res.ok) {
          accessToken = null;
          currentUser = null;
          return false;
        }
        const body = await res.json();
        accessToken = body.accessToken;
        currentUser = body.user;
        return true;
      })
      .catch(() => false)
      .finally(() => {
        refreshing = null;
      });
    return refreshing;
  }

  async function request(path, { method = 'GET', body, form, auth = true } = {}) {
    const send = () => {
      const headers = {};
      if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
      let payload;
      if (form) {
        payload = form; // FormData: the browser sets the multipart header
      } else if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(body);
      }
      return fetch(path, { method, headers, body: payload, credentials: 'include' });
    };

    let res = await send();
    // Access token expired: refresh once, then retry.
    if (res.status === 401 && auth && (await refresh())) res = await send();

    const isJson = res.headers.get('content-type')?.includes('application/json');
    const data = isJson ? await res.json() : null;
    if (!res.ok) {
      const msg = Array.isArray(data?.message) ? data.message.join(', ') : data?.message;
      throw Object.assign(new Error(msg || `Terjadi kesalahan (${res.status})`), { status: res.status });
    }
    return data;
  }

  async function login(email, password) {
    const data = await request('/auth/login', { method: 'POST', body: { email, password }, auth: false });
    accessToken = data.accessToken;
    currentUser = data.user;
    return data.user;
  }

  async function logout() {
    try {
      await request('/auth/logout', { method: 'POST' });
    } catch {
      // Already logged out on the server; clear local state anyway.
    }
    accessToken = null;
    currentUser = null;
  }

  // Memory is empty after every navigation, so each page starts here.
  async function init() {
    await refresh();
    renderNav();
    return currentUser;
  }

  // Redirect to login (or home) when the page needs a signed-in user / admin.
  async function requireUser(role) {
    const user = await init();
    if (!user) {
      location.replace(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
      return null;
    }
    if (role && user.role !== role) {
      location.replace('/');
      return null;
    }
    return user;
  }

  function renderNav() {
    const u = currentUser;
    document.querySelectorAll('[data-auth]').forEach((el) => {
      const need = el.dataset.auth;
      el.hidden = need === 'guest' ? !!u : need === 'user' ? !u : !(u && u.role === 'ADMIN');
    });
    const name = document.getElementById('nav-name');
    if (name && u) name.textContent = u.name;
  }

  document.addEventListener('click', async (e) => {
    if (!e.target.closest('#logout-link')) return;
    e.preventDefault();
    await logout();
    location.href = '/login';
  });

  return { request, login, logout, init, requireUser, user: () => currentUser };
})();

const UI = (() => {
  // Escape user text before putting it into innerHTML (XSS).
  const esc = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // Asia/Jakarta is UTC+7 with no daylight saving.
  const todayJakarta = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

  const shiftDate = (date, days) => {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };

  const formatDate = (date) =>
    new Date(`${date}T00:00:00Z`).toLocaleDateString('id-ID', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
    });

  let toastTimer;
  function toast(message, type = 'info') {
    const el = document.getElementById('toast');
    el.textContent = message;
    el.className = `toast ${type}`;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), 4000);
  }

  function showError(message, id = 'form-error') {
    const el = document.getElementById(id);
    el.textContent = message;
    el.hidden = false;
  }

  function hideError(id = 'form-error') {
    document.getElementById(id).hidden = true;
  }

  function busy(button, on) {
    button.disabled = on;
    button.setAttribute('aria-busy', on ? 'true' : 'false');
  }

  return { esc, todayJakarta, shiftDate, formatDate, toast, showError, hideError, busy };
})();