(async () => {
  const user = await Api.requireUser('ADMIN');
  if (!user) return;

  const LIMIT = 10;
  const $ = (id) => document.getElementById(id);
  const filters = {
    search: $('f-search'),
    status: $('f-status'),
    room: $('f-room'),
    from: $('f-from'),
    to: $('f-to'),
  };
  const rows = $('rows');
  const dialog = $('detail');
  const detailBody = $('detail-body');
  const detailActions = $('detail-actions');
  const reasonForm = $('reason-form');
  let reasonMode = null; // 'reject' | 'cancel'
  let page = 1;
  let current = null; // booking shown in the dialog

  async function loadStats() {
    try {
      const stats = await Api.request('/admin/stats');
      document.querySelectorAll('[data-stat]').forEach((el) => {
        el.textContent = stats[el.dataset.stat] ?? 0;
      });
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  async function loadRoomOptions() {
    try {
      const res = await Api.request('/rooms?includeInactive=true&limit=50', { auth: false });
      res.data.forEach((r) => filters.room.add(new Option(r.name, r.id)));
    } catch {
      // Filter stays "Semua ruangan".
    }
  }

  async function load() {
    const q = new URLSearchParams({ page, limit: LIMIT });
    if (filters.search.value.trim()) q.set('search', filters.search.value.trim());
    if (filters.status.value) q.set('status', filters.status.value);
    if (filters.room.value) q.set('roomId', filters.room.value);
    if (filters.from.value) q.set('from', filters.from.value);
    if (filters.to.value) q.set('to', filters.to.value);

    rows.setAttribute('aria-busy', 'true');
    try {
      render(await Api.request(`/bookings?${q}`));
    } catch (err) {
      rows.innerHTML = `<tr><td colspan="7" class="form-error">${UI.esc(err.message)}</td></tr>`;
    } finally {
      rows.removeAttribute('aria-busy');
    }
  }

  function render({ data, total }) {
    const pages = Math.max(1, Math.ceil(total / LIMIT));
    $('page-info').textContent = `Halaman ${page} dari ${pages} · ${total} pengajuan`;
    $('prev').disabled = page <= 1;
    $('next').disabled = page >= pages;

    if (!data.length) {
      rows.innerHTML = '<tr><td colspan="7">Tidak ada pengajuan.</td></tr>';
      return;
    }
    rows.innerHTML = data
      .map(
        (b) => `
        <tr>
          <td>${UI.esc(UI.formatDateShort(b.date))}</td>
          <td>${UI.esc(b.startTime)}–${UI.esc(b.endTime)}</td>
          <td>${UI.esc(b.room.name)}</td>
          <td>${UI.esc(b.activity)}<small class="muted">${UI.esc(b.organization)}</small></td>
          <td>${UI.esc(b.user.name)}<small class="muted">${UI.esc(b.user.email)}</small></td>
          <td>${UI.statusBadge(b.status)}</td>
          <td><button type="button" class="secondary outline small" data-detail="${UI.esc(b.id)}">Detail</button></td>
        </tr>`,
      )
      .join('');
  }

  async function openDetail(id) {
    try {
      current = await Api.request(`/bookings/${id}`);
    } catch (err) {
      UI.toast(err.message, 'error');
      return;
    }
    const b = current;
    const row = (label, value) => `<tr><th>${label}</th><td>${value}</td></tr>`;
    const submitted = new Date(b.createdAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

    detailBody.innerHTML = `
      ${b.nowConflicting ? '<p class="notice">Jadwal ini sekarang bentrok dengan booking yang sudah disetujui. Sebaiknya ditolak.</p>' : ''}
      <table class="detail-table">
        ${row('Kegiatan', UI.esc(b.activity))}
        ${row('Organisasi', UI.esc(b.organization))}
        ${row('Ruangan', `${UI.esc(b.room.name)} <small class="muted">${UI.esc(b.room.building)} · kapasitas ${b.room.capacity}</small>`)}
        ${row('Waktu', `${UI.esc(UI.formatDate(b.date))}, ${UI.esc(b.startTime)}–${UI.esc(b.endTime)}`)}
        ${row('Peserta', `${b.participants} orang`)}
        ${row('Peminjam', `${UI.esc(b.user.name)} <small class="muted">${UI.esc(UI.userTypeLabel(b.user.userType))} · ${UI.esc(b.user.idNumber)}</small><small class="muted">${UI.esc(b.user.email)}${b.user.phone ? ` · ${UI.esc(b.user.phone)}` : ''}</small>`)}
        ${row('Status', UI.statusBadge(b.status))}
        ${row('Diajukan', UI.esc(submitted))}
      </table>
      <h4>Riwayat status</h4>
      ${UI.stepper(b)}`;

    const pending = b.status === 'PENDING';
    const cancellable = ['PENDING', 'APPROVED'].includes(b.status) && !UI.hasStarted(b.date, b.startTime);
    detailActions.innerHTML = `
      <button type="button" class="secondary outline" data-action="letter">Buka surat</button>
      ${cancellable && !pending ? '<button type="button" class="contrast outline" data-action="cancel">Batalkan</button>' : ''}
      ${pending ? '<button type="button" class="contrast outline" data-action="reject">Tolak</button>' : ''}
      ${pending ? '<button type="button" data-action="approve">Setujui</button>' : ''}`;

    reasonForm.hidden = true;
    reasonForm.reset();
    dialog.showModal();
  }

  // Reject and cancel both require a reason; one form serves both.
  function askReason(mode) {
    reasonMode = mode;
    $('reason-label').textContent = mode === 'reject' ? 'Alasan penolakan' : 'Alasan pembatalan';
    $('reason-submit').textContent = mode === 'reject' ? 'Kirim penolakan' : 'Batalkan booking';
    reasonForm.hidden = false;
    reasonForm.reason.focus();
  }

  async function act(path, body, message) {
    try {
      await Api.request(path, { method: 'PATCH', body });
      dialog.close();
      UI.toast(message);
      load();
      loadStats();
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  rows.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-detail]');
    if (btn) openDetail(btn.dataset.detail);
  });

  detailActions.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn || !current) return;
    const id = current.id;

    switch (btn.dataset.action) {
      case 'letter':
        Api.openFile(`/bookings/${id}/letter`).catch((err) => UI.toast(err.message, 'error'));
        break;
      case 'approve':
        UI.busy(btn, true);
        await act(`/bookings/${id}/approve`, undefined, 'Pengajuan disetujui. Email dikirim ke peminjam.');
        UI.busy(btn, false);
        break;
      case 'reject':
        askReason('reject');
        break;
      case 'cancel':
        askReason('cancel');
        break;
    }
  });

  reasonForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('reason-submit');
    const body = { reason: reasonForm.reason.value.trim() };
    UI.busy(btn, true);
    if (reasonMode === 'reject') {
      await act(`/bookings/${current.id}/reject`, body, 'Pengajuan ditolak. Email dikirim ke peminjam.');
    } else {
      await act(`/bookings/${current.id}/cancel`, body, 'Booking dibatalkan. Email dikirim ke peminjam.');
    }
    UI.busy(btn, false);
  });

  dialog.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) dialog.close();
  });

  // Filters: debounce typing, reload immediately on selects/dates.
  let searchTimer;
  filters.search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      page = 1;
      load();
    }, 300);
  });
  [filters.status, filters.room, filters.from, filters.to].forEach((el) =>
    el.addEventListener('change', () => {
      page = 1;
      load();
    }),
  );
  $('prev').addEventListener('click', () => {
    page -= 1;
    load();
  });
  $('next').addEventListener('click', () => {
    page += 1;
    load();
  });

  loadStats();
  loadRoomOptions();
  load();
  // Live: list and counts follow every change, and a new request gets a small notice.
  const reload = UI.debounce(() => {
    loadStats();
    load();
  });
  Api.onChange((e) => {
    if (e.action === 'submitted') UI.toast('Ada pengajuan baru masuk.');
    reload();
  });
  // Link from an email: /admin?id=<booking id> opens that booking right away.
  const linkedId = new URLSearchParams(location.search).get('id');
  if (linkedId) openDetail(linkedId);
})();