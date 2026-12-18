(async () => {
  const user = await Api.requireUser();
  if (!user) return;

  const LIMIT = 10;
  const rows = document.getElementById('rows');
  const statusSelect = document.getElementById('f-status');
  const prev = document.getElementById('prev');
  const next = document.getElementById('next');
  const pageInfo = document.getElementById('page-info');
  let page = 1;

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
        const cancellable = ['PENDING', 'APPROVED'].includes(b.status) && !UI.hasStarted(b.date, b.startTime);
        return `
          <tr>
            <td>${UI.esc(UI.formatDateShort(b.date))}</td>
            <td>${UI.esc(b.startTime)}–${UI.esc(b.endTime)}</td>
            <td>${UI.esc(b.room.name)}</td>
            <td>${UI.esc(b.activity)}<small class="muted">${UI.esc(b.organization)} · ${b.participants} orang</small></td>
            <td>${UI.statusBadge(b.status)}${b.rejectReason ? `<small class="muted">Alasan: ${UI.esc(b.rejectReason)}</small>` : ''}</td>
            <td class="actions">
              <button type="button" class="secondary outline small" data-letter="${UI.esc(b.id)}">Surat</button>
              ${cancellable ? `<button type="button" class="contrast outline small" data-cancel="${UI.esc(b.id)}">Batalkan</button>` : ''}
            </td>
          </tr>`;
      })
      .join('');
  }

  rows.addEventListener('click', async (e) => {
    const letterBtn = e.target.closest('[data-letter]');
    if (letterBtn) {
      Api.openFile(`/bookings/${letterBtn.dataset.letter}/letter`).catch((err) => UI.toast(err.message, 'error'));
      return;
    }

    const cancelBtn = e.target.closest('[data-cancel]');
    if (!cancelBtn || !confirm('Batalkan pengajuan ini?')) return;
    UI.busy(cancelBtn, true);
    try {
      await Api.request(`/bookings/${cancelBtn.dataset.cancel}/cancel`, { method: 'PATCH' });
      UI.toast('Pengajuan dibatalkan.');
      load();
    } catch (err) {
      UI.toast(err.message, 'error');
      UI.busy(cancelBtn, false);
    }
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
})();