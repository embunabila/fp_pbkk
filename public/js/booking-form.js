(async () => {
  const user = await Api.requireUser();
  if (!user) return;

  const MAX_SIZE = 2 * 1024 * 1024;
  const form = document.getElementById('booking-form');
  const roomInfo = document.getElementById('room-info');
  const suggest = document.getElementById('suggest');
  const params = new URLSearchParams(location.search);
  let rooms = [];

  try {
    rooms = (await Api.request('/rooms?limit=50', { auth: false })).data;
    // Rooms limited to other categories are shown but cannot be picked (the server checks again).
    rooms.forEach((r) => {
      const allowed = UI.canBook(r, user);
      const limit = r.allowedUserTypes.length ? ` · khusus ${r.allowedUserTypes.map(UI.userTypeLabel).join(', ')}` : '';
      const option = new Option(`${r.name} · ${r.building}${limit}`, r.id);
      option.disabled = !allowed;
      form.roomId.add(option);
    });
  } catch (err) {
    UI.showError(`Gagal memuat daftar ruangan: ${err.message}`);
  }

  // Prefill from the calendar or search link (?roomId=&date=&startTime=&endTime=&participants=).
  form.date.min = UI.todayJakarta();
  form.date.value = params.get('date') || UI.todayJakarta();
  form.roomId.value = params.get('roomId') || '';
  form.startTime.value = params.get('startTime') || '';
  form.endTime.value = params.get('endTime') || '';
  form.participants.value = params.get('participants') || '';

  function showRoomInfo() {
    const room = rooms.find((r) => r.id === form.roomId.value);
    roomInfo.textContent = room
      ? `Kapasitas ${room.capacity} orang${room.facilities.length ? ` · ${room.facilities.join(', ')}` : ''}`
      : '';
    form.participants.max = room ? room.capacity : '';
  }
  form.roomId.addEventListener('change', showRoomInfo);
  showRoomInfo();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    UI.hideError();
    suggest.hidden = true;

    // Quick check before uploading; the server checks again.
    const file = form.letter.files[0];
    if (file && file.size > MAX_SIZE) return UI.showError('Ukuran surat maksimal 2 MB.');

    const button = form.querySelector('button[type="submit"]');
    UI.busy(button, true);
    try {
      const booking = await Api.request('/bookings', { method: 'POST', form: new FormData(form) });
      showResult(booking);
    } catch (err) {
      UI.showError(err.status === 413 ? 'Ukuran surat maksimal 2 MB.' : err.message);
      if (err.status === 409 && err.data?.alternatives) showSuggestions(err.data.alternatives);
    } finally {
      UI.busy(button, false);
    }
  });

  // Clicking a suggestion only changes the form; the user still presses submit.
  function showSuggestions({ rooms: altRooms, times }) {
    if (!altRooms.length && !times.length) {
      suggest.innerHTML = '<p>Tidak ada ruangan atau jam lain yang kosong di hari itu. Coba tanggal lain.</p>';
      suggest.hidden = false;
      return;
    }
    const roomButtons = altRooms.map((r) =>
      `<button type="button" class="secondary outline" data-room="${UI.esc(r.id)}">${UI.esc(r.name)} · ${UI.esc(r.building)} (${r.capacity} orang)</button>`).join('');
    const timeButtons = times.map((t) =>
      `<button type="button" class="secondary outline" data-start="${UI.esc(t.startTime)}" data-end="${UI.esc(t.endTime)}">${UI.esc(t.startTime)}–${UI.esc(t.endTime)}</button>`).join('');
    suggest.innerHTML = `
      <p><strong>Slot ini sudah terisi. Coba salah satu ini:</strong></p>
      ${altRooms.length ? `<p class="muted">Ruangan lain di jam yang sama</p><div class="chips">${roomButtons}</div>` : ''}
      ${times.length ? `<p class="muted">Jam lain di ruangan ini</p><div class="chips">${timeButtons}</div>` : ''}`;
    suggest.hidden = false;
  }

  suggest.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.room) {
      form.roomId.value = btn.dataset.room;
      showRoomInfo();
    } else {
      form.startTime.value = btn.dataset.start;
      form.endTime.value = btn.dataset.end;
    }
    suggest.hidden = true;
    UI.hideError();
  });

  function showResult(b) {
    document.getElementById('form-card').hidden = true;
    const card = document.getElementById('result-card');
    card.innerHTML = `
      <h2>Pengajuan terkirim</h2>
      <p>${UI.esc(b.activity)} di <strong>${UI.esc(b.room.name)}</strong>,
        ${UI.esc(UI.formatDate(b.date))} pukul ${UI.esc(b.startTime)}–${UI.esc(b.endTime)}.</p>
      <p>Status: ${UI.statusBadge(b.status)}. Admin sudah diberi tahu dan hasilnya akan dikirim ke emailmu.</p>
      ${b.warning ? `<p class="notice">${UI.esc(b.warning)}</p>` : ''}
      <div class="actions">
        <a href="/riwayat" role="button">Lihat riwayat</a>
        <a href="/pengajuan/baru" role="button" class="secondary outline">Ajukan lagi</a>
      </div>`;
    card.hidden = false;
  }
})();