(async () => {
  const user = await Api.requireUser();
  if (!user) return;

  const LIMIT = 10;
  const rows = document.getElementById('rows');
  const statusSelect = document.getElementById('f-status');
  const prev = document.getElementById('prev');
  const next = document.getElementById('next');
  const pageInfo = document.getElementById('page-info');
  const dialog = document.getElementById('detail');
  const detailBody = document.getElementById('detail-body');
  const detailActions = document.getElementById('detail-actions');
  const cancelForm = document.getElementById('cancel-form');
  let page = 1;
  let current = null; // booking shown in the dialog

  const isCancellable = (b) => ['PENDING', 'APPROVED'].includes(b.status) && !UI.hasStarted(b.date, b.startTime);

  async function load() {
    const q = new URLSearchParams({ page, limit: LIMIT });
    if (statusSelect.value) q.set('status', statusSelect.value);
    rows.setAttribute('aria-busy', 'true');
    try {
      render(await Api.request(`/bookings/me?${q}`));
    } catch (err) {
      rows.innerHTML = `<tr><td colspan="6" class="form-error">${UI.esc(err.message)}</td></tr>`;
    } finally {
      rows.removeAttribute('aria-busy');
    }
  }

  function render({ data, total }) {
    const pages = Math.max(1, Math.ceil(total / LIMIT));
    pageInfo.textContent = `Halaman ${page} dari ${pages} · ${total} pengajuan`;
    prev.disabled = page <= 1;
    next.disabled = page >= pages;

    if (!data.length) {
      rows.innerHTML = '<tr><td colspan="6">Belum ada pengajuan.</td></tr>';
      return;
    }

    rows.innerHTML = data
      .map((b) => {
        const reason = b.rejectReason ?? b.cancelReason;
        return `
          <tr>
            <td>${UI.esc(UI.formatDateShort(b.date))}</td>
            <td>${UI.esc(b.startTime)}–${UI.esc(b.endTime)}</td>
            <td>${UI.esc(b.room.name)}</td>
            <td>${UI.esc(b.activity)}<small class="muted">${UI.esc(b.organization)} · ${b.participants} orang</small></td>
            <td>${UI.statusBadge(b.status)}${reason ? `<small class="muted">Alasan: ${UI.esc(reason)}</small>` : ''}</td>
            <td class="actions">
              <button type="button" class="secondary outline small" data-detail="${UI.esc(b.id)}">Detail</button>
              <button type="button" class="secondary outline small" data-letter="${UI.esc(b.id)}">Surat</button>
              ${isCancellable(b) ? `<button type="button" class="contrast outline small" data-cancel="${UI.esc(b.id)}">Batalkan</button>` : ''}
            </td>
          </tr>`;
      })
      .join('');
  }

  // Detail dialog with the status history; withCancel opens the reason form right away.
  async function openDetail(id, withCancel = false) {
    try {
      current = await Api.request(`/bookings/${id}`);
    } catch (err) {
      UI.toast(err.message, 'error');
      return;
    }
    const b = current;
    detailBody.innerHTML = `
      <p><strong>${UI.esc(b.activity)}</strong> · ${UI.esc(b.organization)}<br>
        ${UI.esc(b.room.name)}, ${UI.esc(UI.formatDate(b.date))} pukul ${UI.esc(b.startTime)}–${UI.esc(b.endTime)}</p>
      ${UI.stepper(b)}`;
    detailActions.innerHTML = isCancellable(b)
      ? '<button type="button" class="contrast outline" data-action="cancel">Batalkan pengajuan</button>'
      : '';

    cancelForm.reset();
    cancelForm.hidden = !withCancel;
    UI.hideError();
    dialog.showModal();
    if (withCancel) cancelForm.reason.focus();
  }

  rows.addEventListener('click', (e) => {
    const letterBtn = e.target.closest('[data-letter]');
    if (letterBtn) {
      Api.openFile(`/bookings/${letterBtn.dataset.letter}/letter`).catch((err) => UI.toast(err.message, 'error'));
      return;
    }
    const detailBtn = e.target.closest('[data-detail]');
    if (detailBtn) openDetail(detailBtn.dataset.detail);
    const cancelBtn = e.target.closest('[data-cancel]');
    if (cancelBtn) openDetail(cancelBtn.dataset.cancel, true);
  });

  detailActions.addEventListener('click', (e) => {
    if (!e.target.closest('[data-action="cancel"]')) return;
    cancelForm.hidden = false;
    cancelForm.reason.focus();
  });

  cancelForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = cancelForm.querySelector('button');
    UI.busy(button, true);
    UI.hideError();
    try {
      await Api.request(`/bookings/${current.id}/cancel`, {
        method: 'PATCH',
        body: { reason: cancelForm.reason.value.trim() },
      });
      dialog.close();
      UI.toast('Pengajuan dibatalkan. Admin sudah diberi tahu.');
      load();
    } catch (err) {
      UI.showError(err.message);
    } finally {
      UI.busy(button, false);
    }
  });

  dialog.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) dialog.close();
  });

  statusSelect.addEventListener('change', () => {
    page = 1;
    load();
  });
  prev.addEventListener('click', () => {
    page -= 1;
    load();
  });
  next.addEventListener('click', () => {
    page += 1;
    load();
  });

  load();
  // Live: statuses update when the admin approves, rejects, blocks or deactivates.
  // The event has no user id, so this simply reloads the user's own list (a cheap request).
  const reload = UI.debounce(load);
  Api.onChange((e) => {
    if (e.action !== 'submitted') reload();
  });
  // Link from an email: /riwayat?id=<booking id> opens that booking right away.
  const linkedId = new URLSearchParams(location.search).get('id');
  if (linkedId) openDetail(linkedId);
})();
