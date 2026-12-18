(async () => {
  const user = await Api.requireUser();
  if (!user) return;

  const MAX_SIZE = 2 * 1024 * 1024;
  const form = document.getElementById('booking-form');
  const roomInfo = document.getElementById('room-info');
  const params = new URLSearchParams(location.search);
  let rooms = [];

  try {
    rooms = (await Api.request('/rooms?limit=50', { auth: false })).data;
    rooms.forEach((r) => form.roomId.add(new Option(`${r.name} · ${r.building}`, r.id)));
  } catch (err) {
    UI.showError(`Gagal memuat daftar ruangan: ${err.message}`);
  }

  // Prefill from the calendar link (?roomId=&date=&startTime=&endTime=).
  form.date.min = UI.todayJakarta();
  form.date.value = params.get('date') || UI.todayJakarta();
  form.roomId.value = params.get('roomId') || '';
  form.startTime.value = params.get('startTime') || '';
  form.endTime.value = params.get('endTime') || '';
  form.organization.value = user.organization;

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
    } finally {
      UI.busy(button, false);
    }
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