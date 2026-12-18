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
          <td>${UI.esc(r.facilities.join(', ') || '–')}</td>
          <td>${r.isActive ? '<span class="badge badge-approved">Aktif</span>' : '<span class="badge badge-cancelled">Nonaktif</span>'}</td>
          <td class="actions">
            <button type="button" class="secondary outline small" data-edit="${UI.esc(r.id)}">Ubah</button>
            <button type="button" class="secondary outline small" data-toggle="${UI.esc(r.id)}">${r.isActive ? 'Nonaktifkan' : 'Aktifkan'}</button>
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
    }
    dialog.showModal();
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    UI.hideError();

    const data = new FormData(form);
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

    if (editBtn) {
      openForm(rooms.find((r) => r.id === editBtn.dataset.edit));
      return;
    }

    if (toggleBtn) {
      const room = rooms.find((r) => r.id === toggleBtn.dataset.toggle);
      const data = new FormData();
      data.set('isActive', String(!room.isActive));
      UI.busy(toggleBtn, true);
      try {
        await Api.request(`/rooms/${room.id}`, { method: 'PATCH', form: data });
        UI.toast(room.isActive ? `${room.name} dinonaktifkan.` : `${room.name} diaktifkan.`);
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

  document.getElementById('add-room').addEventListener('click', () => openForm(null));
  dialog.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) dialog.close();
  });

  load();
})();