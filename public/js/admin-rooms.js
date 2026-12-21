(async () => {
  const user = await Api.requireUser('ADMIN');
  if (!user) return;

  const MAX_SIZE = 2 * 1024 * 1024;
  const rows = document.getElementById('rows');
  const dialog = document.getElementById('room-dialog');
  const form = document.getElementById('room-form');
  const dialogTitle = document.getElementById('room-dialog-title');
  let rooms = [];
  let editingId = null;

  async function load() {
    rows.setAttribute('aria-busy', 'true');
    try {
      rooms = (await Api.request('/rooms?includeInactive=true&limit=50')).data;
      render();
    } catch (err) {
      rows.innerHTML = `<tr><td colspan="7" class="form-error">${UI.esc(err.message)}</td></tr>`;
    } finally {
      rows.removeAttribute('aria-busy');
    }
  }

  function render() {
    if (!rooms.length) {
      rows.innerHTML = '<tr><td colspan="7">Belum ada ruangan.</td></tr>';
      return;
    }
    rows.innerHTML = rooms
      .map(
        (r) => `
        <tr>
          <td>${r.photoPath ? `<img class="thumb" src="${UI.esc(r.photoPath)}" alt="Foto ${UI.esc(r.name)}">` : '<span class="muted">–</span>'}</td>
          <td><strong>${UI.esc(r.name)}</strong></td>
          <td>${UI.esc(r.building)}</td>
          <td>${r.capacity}</td>
          <td>${UI.esc(r.facilities.join(', ') || '–')} ${UI.roomLimit(r)}</td>
          <td>${r.isActive ? '<span class="badge badge-approved">Aktif</span>' : '<span class="badge badge-cancelled">Nonaktif</span>'}</td>
          <td class="actions">
            <button type="button" class="secondary outline small" data-edit="${UI.esc(r.id)}">Ubah</button>
            <button type="button" class="secondary outline small" data-toggle="${UI.esc(r.id)}">${r.isActive ? 'Nonaktifkan' : 'Aktifkan'}</button>
            <button type="button" class="secondary outline small" data-block="${UI.esc(r.id)}">Blokir</button>
            <button type="button" class="contrast outline small" data-delete="${UI.esc(r.id)}">Hapus</button>
          </td>
        </tr>`,
      )
      .join('');
  }

  function openForm(room) {
    editingId = room ? room.id : null;
    dialogTitle.textContent = room ? `Ubah ${room.name}` : 'Tambah ruangan';
    form.reset();
    UI.hideError();
    if (room) {
      form.name.value = room.name;
      form.building.value = room.building;
      form.capacity.value = room.capacity;
      form.facilities.value = room.facilities.join(', ');
      form.querySelectorAll('[name="allowedUserTypes"]').forEach((c) => {
        c.checked = room.allowedUserTypes.includes(c.value);
      });
    }
    dialog.showModal();
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    UI.hideError();

    const data = new FormData(form);
    // Checkboxes become one "DOSEN,TENDIK" field; "" means everyone (so unticking all clears the rule).
    data.set('allowedUserTypes', data.getAll('allowedUserTypes').join(','));
    // An empty file input is still sent as an empty file; drop it.
    const photo = data.get('photo');
    if (!(photo instanceof File) || photo.size === 0) data.delete('photo');
    else if (photo.size > MAX_SIZE) return UI.showError('Ukuran foto maksimal 2 MB.');

    const button = form.querySelector('button[type="submit"]');
    UI.busy(button, true);
    try {
      await Api.request(editingId ? `/rooms/${editingId}` : '/rooms', {
        method: editingId ? 'PATCH' : 'POST',
        form: data,
      });
      dialog.close();
      UI.toast(editingId ? 'Ruangan diperbarui.' : 'Ruangan ditambahkan.');
      load();
    } catch (err) {
      UI.showError(err.status === 413 ? 'Ukuran foto maksimal 2 MB.' : err.message);
    } finally {
      UI.busy(button, false);
    }
  });

  rows.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit]');
    const toggleBtn = e.target.closest('[data-toggle]');
    const deleteBtn = e.target.closest('[data-delete]');
    const blockBtn = e.target.closest('[data-block]');

    if (blockBtn) {
      openBlocks(rooms.find((r) => r.id === blockBtn.dataset.block));
      return;
    }

    if (editBtn) {
      openForm(rooms.find((r) => r.id === editBtn.dataset.edit));
      return;
    }

    if (toggleBtn) {
      const room = rooms.find((r) => r.id === toggleBtn.dataset.toggle);
      // Deactivating needs a reason and may release bookings, so it gets its own dialog.
      if (room.isActive) {
        openDeactivate(room);
        return;
      }
      UI.busy(toggleBtn, true);
      try {
        await Api.request(`/rooms/${room.id}/activate`, { method: 'POST' });
        UI.toast(`${room.name} diaktifkan.`);
        load();
      } catch (err) {
        UI.toast(err.message, 'error');
        UI.busy(toggleBtn, false);
      }
      return;
    }

    if (deleteBtn) {
      const room = rooms.find((r) => r.id === deleteBtn.dataset.delete);
      if (!confirm(`Hapus ${room.name}? Tindakan ini tidak bisa dibatalkan.`)) return;
      UI.busy(deleteBtn, true);
      try {
        await Api.request(`/rooms/${room.id}`, { method: 'DELETE' });
        UI.toast(`${room.name} dihapus.`);
        load();
      } catch (err) {
        // 409: room has bookings; the message suggests deactivating instead.
        UI.toast(err.message, 'error');
        UI.busy(deleteBtn, false);
      }
    }
  });

  // Step 1 of 2 for blocks and deactivation: list the bookings that would be released.
  function affectedHtml(message, list, action) {
    return `<strong>${UI.esc(message)}:</strong><ul>${list
      .map((b) => `<li>${UI.esc(b.activity)} · ${UI.esc(b.organization)}, ${UI.esc(UI.formatDateShort(b.date))} ${UI.esc(b.startTime)}–${UI.esc(b.endTime)} ${UI.statusBadge(b.status)}</li>`)
      .join('')}</ul>Kalau ${action}, booking yang disetujui akan dibatalkan dan pengajuan yang menunggu akan ditolak. Peminjamnya diberi tahu lewat email.`;
  }

  function releasedText(res) {
    const parts = [];
    if (res.cancelled) parts.push(`${res.cancelled} booking dibatalkan`);
    if (res.rejected) parts.push(`${res.rejected} pengajuan ditolak`);
    return parts.length ? ` ${parts.join(', ')}; peminjam diberi tahu lewat email.` : '';
  }

  // ---- Deactivate ----
  const deactDialog = document.getElementById('deactivate-dialog');
  const deactForm = document.getElementById('deactivate-form');
  const deactAffected = document.getElementById('deactivate-affected');
  const deactSubmit = document.getElementById('deactivate-submit');
  let deactRoom = null;
  let deactIds = null; // set after step 1

  function resetDeactConfirm() {
    deactIds = null;
    deactAffected.hidden = true;
    deactSubmit.textContent = 'Nonaktifkan';
    deactSubmit.classList.remove('contrast');
  }

  function openDeactivate(room) {
    deactRoom = room;
    document.getElementById('deactivate-title').textContent = `Nonaktifkan ${room.name}`;
    deactForm.reset();
    resetDeactConfirm();
    UI.hideError('deactivate-error');
    deactDialog.showModal();
  }

  // Changing the reason after the warning means confirming again.
  deactForm.addEventListener('input', () => {
    if (deactIds) resetDeactConfirm();
  });

  deactForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    UI.hideError('deactivate-error');

    const body = { reason: deactForm.reason.value.trim() };
    if (deactIds) Object.assign(body, { confirm: true, expectedIds: deactIds });

    UI.busy(deactSubmit, true);
    try {
      const res = await Api.request(`/rooms/${deactRoom.id}/deactivate`, { method: 'POST', body });
      deactDialog.close();
      UI.toast(`${deactRoom.name} dinonaktifkan.${releasedText(res)}`);
      load();
    } catch (err) {
      if (err.status === 409 && err.data?.affected) {
        const list = err.data.affected;
        deactIds = list.map((b) => b.id);
        deactAffected.innerHTML = affectedHtml(err.message, list, 'dinonaktifkan');
        deactAffected.hidden = false;
        deactSubmit.textContent = `Tetap nonaktifkan dan batalkan ${list.length} pengajuan`;
        deactSubmit.classList.add('contrast');
      } else {
        UI.showError(err.message, 'deactivate-error');
      }
    } finally {
      UI.busy(deactSubmit, false);
    }
  });

  deactDialog.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) deactDialog.close();
  });

  // ---- Room blocks ----
  const blockDialog = document.getElementById('block-dialog');
  const blockForm = document.getElementById('block-form');
  const blockTimes = document.getElementById('block-times');
  const blockAffected = document.getElementById('block-affected');
  const blockSubmit = document.getElementById('block-submit');
  const blockList = document.getElementById('block-list');
  let blockRoom = null;
  let confirmIds = null; // set after the server listed affected bookings (step 1 of 2)

  function resetConfirm() {
    confirmIds = null;
    blockAffected.hidden = true;
    blockSubmit.textContent = 'Blokir';
    blockSubmit.classList.remove('contrast');
  }

  function toggleTimes() {
    const allDay = blockForm.allDay.checked;
    blockTimes.hidden = allDay;
    blockForm.startTime.required = !allDay;
    blockForm.endTime.required = !allDay;
  }

  async function loadBlocks() {
    blockList.setAttribute('aria-busy', 'true');
    try {
      const blocks = await Api.request(`/rooms/${blockRoom.id}/blocks`, { auth: false });
      blockList.innerHTML = blocks.length
        ? `<ul>${blocks
            .map((k) => {
              const dates = k.dateFrom === k.dateTo
                ? UI.formatDateShort(k.dateFrom)
                : `${UI.formatDateShort(k.dateFrom)} – ${UI.formatDateShort(k.dateTo)}`;
              return `<li>${UI.esc(dates)}, ${UI.esc(k.startTime)}–${UI.esc(k.endTime)} · ${UI.esc(k.reason)}
                <button type="button" class="contrast outline small" data-unblock="${UI.esc(k.id)}">Hapus</button></li>`;
            })
            .join('')}</ul>`
        : '<p class="muted">Tidak ada blokir aktif.</p>';
    } catch (err) {
      blockList.innerHTML = `<p class="form-error">${UI.esc(err.message)}</p>`;
    } finally {
      blockList.removeAttribute('aria-busy');
    }
  }

  function openBlocks(room) {
    blockRoom = room;
    document.getElementById('block-title').textContent = `Blokir ${room.name}`;
    blockForm.reset();
    blockForm.dateFrom.value = UI.todayJakarta();
    blockForm.dateTo.value = UI.todayJakarta();
    toggleTimes();
    resetConfirm();
    UI.hideError('block-error');
    loadBlocks();
    blockDialog.showModal();
  }

  blockForm.allDay.addEventListener('change', toggleTimes);
  // Any change after the warning invalidates the confirmation.
  blockForm.addEventListener('input', () => {
    if (confirmIds) resetConfirm();
  });

  blockForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    UI.hideError('block-error');

    const body = {
      dateFrom: blockForm.dateFrom.value,
      dateTo: blockForm.dateTo.value,
      reason: blockForm.reason.value.trim(),
    };
    if (blockForm.allDay.checked) body.allDay = true;
    else Object.assign(body, { startTime: blockForm.startTime.value, endTime: blockForm.endTime.value });
    if (confirmIds) Object.assign(body, { confirm: true, expectedIds: confirmIds });

    UI.busy(blockSubmit, true);
    try {
      const res = await Api.request(`/rooms/${blockRoom.id}/blocks`, { method: 'POST', body });
      UI.toast(`Ruangan diblokir.${releasedText(res)}`);
      blockForm.reason.value = '';
      resetConfirm();
      loadBlocks();
    } catch (err) {
      if (err.status === 409 && err.data?.affected) {
        // Step 1 of 2: show what would be cancelled and ask for confirmation.
        const list = err.data.affected;
        confirmIds = list.map((b) => b.id);
        blockAffected.innerHTML = affectedHtml(err.message, list, 'diblokir');
        blockAffected.hidden = false;
        blockSubmit.textContent = `Tetap blokir dan batalkan ${list.length} pengajuan`;
        blockSubmit.classList.add('contrast');
      } else {
        UI.showError(err.message, 'block-error');
      }
    } finally {
      UI.busy(blockSubmit, false);
    }
  });

  blockList.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-unblock]');
    if (!btn || !confirm('Hapus blokir ini? Booking yang sudah dibatalkan tidak dikembalikan.')) return;
    UI.busy(btn, true);
    try {
      await Api.request(`/room-blocks/${btn.dataset.unblock}`, { method: 'DELETE' });
      UI.toast('Blokir dihapus.');
      loadBlocks();
    } catch (err) {
      UI.toast(err.message, 'error');
      UI.busy(btn, false);
    }
  });

  blockDialog.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) blockDialog.close();
  });

  document.getElementById('add-room').addEventListener('click', () => openForm(null));
  dialog.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) dialog.close();
  });

  load();
})();