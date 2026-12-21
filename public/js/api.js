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

  function authHeaders() {
    return accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
  }

  async function errorFrom(res) {
    const isJson = res.headers.get('content-type')?.includes('application/json');
    const data = isJson ? await res.json() : null;
    const msg = Array.isArray(data?.message) ? data.message.join(', ') : data?.message;
    // Keep the whole body: some 409s carry extra data (e.g. `affected` for room blocks).
    return Object.assign(new Error(msg || `Terjadi kesalahan (${res.status})`), { status: res.status, data });
  }

  async function request(path, { method = 'GET', body, form, auth = true } = {}) {
    const send = () => {
      const headers = auth ? authHeaders() : {};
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
    if (!res.ok) throw await errorFrom(res);

    return res.headers.get('content-type')?.includes('application/json') ? res.json() : null;
  }

  // Protected files need the Authorization header, so a plain link cannot open them.
  async function openFile(path) {
    // Open the tab before any await so popup blockers allow it.
    const tab = window.open('', '_blank');
    try {
      const send = () => fetch(path, { headers: authHeaders(), credentials: 'include' });
      let res = await send();
      if (res.status === 401 && (await refresh())) res = await send();
      if (!res.ok) throw await errorFrom(res);
      const url = URL.createObjectURL(await res.blob());
      if (tab) tab.location.href = url;
      else location.href = url;
    } catch (err) {
      tab?.close();
      throw err;
    }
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

  // Live updates over Server-Sent Events: one connection per page, shared by every listener.
  // The browser reconnects by itself if the connection drops.
  let source = null;
  const listeners = [];
  function onChange(fn) {
    listeners.push(fn);
    if (source || !('EventSource' in window)) return;
    source = new EventSource('/events');
    source.addEventListener('change', (e) => {
      let data;
      try {
        data = JSON.parse(e.data);
      } catch {
        return;
      }
      listeners.forEach((l) => l(data));
    });
  }

  return { request, openFile, login, logout, init, requireUser, onChange, user: () => currentUser };
})();

const UI = (() => {
  // Escape user text before putting it into innerHTML (XSS).
  const esc = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // Asia/Jakarta is UTC+7 with no daylight saving.
  const nowJakarta = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString();
  const todayJakarta = () => nowJakarta().slice(0, 10);

  // Same rule as the server: started when start time <= now.
  const hasStarted = (date, startTime) => {
    const now = nowJakarta();
    const today = now.slice(0, 10);
    return date < today || (date === today && startTime <= now.slice(11, 16));
  };

  // Ended when the end time <= now (Jakarta).
  const hasEnded = (date, endTime) => {
    const now = nowJakarta();
    const today = now.slice(0, 10);
    return date < today || (date === today && endTime <= now.slice(11, 16));
  };

  const shiftDate = (date, days) => {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };

  const formatDate = (date) =>
    new Date(`${date}T00:00:00Z`).toLocaleDateString('id-ID', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
    });

  const formatDateShort = (date) =>
    new Date(`${date}T00:00:00Z`).toLocaleDateString('id-ID', {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
    });

  const STATUS_LABEL = {
    PENDING: 'Menunggu',
    APPROVED: 'Disetujui',
    REJECTED: 'Ditolak',
    CANCELLED: 'Dibatalkan',
  };
  // "Mahasiswa · NRP" / "Dosen · NIP/NPP" / "Tendik · NIP/NPP"
  const USER_TYPE_LABEL = {
    MAHASISWA: 'Mahasiswa · NRP',
    DOSEN: 'Dosen · NIP/NPP',
    TENDIK: 'Tendik · NIP/NPP',
  };
  const userTypeLabel = (type) => USER_TYPE_LABEL[type] ?? type;

  // Several events can arrive together (e.g. a block releasing many bookings): reload once.
  const debounce = (fn, ms = 300) => {
    let timer;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), ms);
    };
  };

  // Room category rule. Empty list = everyone; admins are never limited (same rule as the server).
  const roomLimit = (room) =>
    room.allowedUserTypes?.length
      ? `<span class="room-limit">Khusus ${esc(room.allowedUserTypes.map(userTypeLabel).join(', '))}</span>`
      : '';
  const canBook = (room, user) =>
    !user || user.role === 'ADMIN' || !room.allowedUserTypes?.length || room.allowedUserTypes.includes(user.userType);

  // Room status now (GET /rooms/status-now, /rooms/:id/schedule) -> badge.
  const hhmm = (t) => t.replace(':', '.');
  const ROOM_STATE = {
    FREE: (s) => ({ cls: 'state-free', text: `Kosong sampai ${hhmm(s.until)}` }),
    IN_USE: (s) => ({ cls: 'state-busy', text: `Dipakai: ${s.label}, selesai ${hhmm(s.until)}` }),
    BLOCKED: (s) => ({ cls: 'state-blocked', text: `Diblokir: ${s.label}, sampai ${hhmm(s.until)}` }),
    CLOSED: () => ({ cls: 'state-closed', text: 'Tutup (buka 07.00–21.00)' }),
    INACTIVE: () => ({ cls: 'state-closed', text: 'Ruangan nonaktif' }),
  };
  const roomState = (status) => {
    const { cls, text } = ROOM_STATE[status.state](status);
    return `<span class="room-state ${cls}">${esc(text)}</span>`;
  };

  const statusBadge = (status) =>
    `<span class="badge badge-${esc(status.toLowerCase())}">${esc(STATUS_LABEL[status] ?? status)}</span>`;

  const EVENT_LABEL = {
    SUBMITTED: 'Diajukan',
    APPROVED: 'Disetujui',
    REJECTED: 'Ditolak',
    CANCELLED: 'Dibatalkan',
  };
  const formatDateTime = (iso) =>
    new Date(iso).toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    });

  // Parcel-tracking style history. "Selesai" is not stored: it is derived from APPROVED + end time passed.
  function stepper(b) {
    const events = b.events?.length ? b.events : [{ type: 'SUBMITTED', createdAt: b.createdAt, actor: b.user }];
    const steps = events.map((e) => {
      const meta = [formatDateTime(e.createdAt), e.actor ? `oleh ${e.actor.name}` : ''].filter(Boolean).join(' · ');
      const note = e.note ? `<small class="step-note">Alasan: ${esc(e.note)}</small>` : '';
      return `<li class="step done step-${esc(e.type.toLowerCase())}"><strong>${esc(EVENT_LABEL[e.type] ?? e.type)}</strong><small>${esc(meta)}</small>${note}</li>`;
    });

    if (b.status === 'PENDING') {
      steps.push('<li class="step current"><strong>Menunggu persetujuan admin</strong></li>');
    }
    if (b.status === 'PENDING' || b.status === 'APPROVED') {
      const ended = b.status === 'APPROVED' && hasEnded(b.date, b.endTime);
      steps.push(
        `<li class="step ${ended ? 'done step-finished' : 'upcoming'}"><strong>Selesai</strong><small>${ended ? 'Kegiatan sudah berakhir' : `setelah ${esc(b.endTime)}, ${esc(formatDateShort(b.date))}`}</small></li>`,
      );
    }
    return `<ol class="stepper">${steps.join('')}</ol>`;
  }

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

  return {
    esc, todayJakarta, hasStarted, hasEnded, shiftDate, formatDate, formatDateShort, stepper,
    debounce, statusBadge, roomState, userTypeLabel, roomLimit, canBook, toast, showError, hideError, busy,
  };
})();