(async () => {
  const user = await Api.init();
  const roomBox = document.getElementById('room');
  const scheduleBox = document.getElementById('schedule');
  const id = location.pathname.split('/').pop();
  const hhmm = (t) => t.replace(':', '.');

  async function load() {
    let data;
    try {
      data = await Api.request(`/rooms/${encodeURIComponent(id)}/schedule?days=7`, { auth: false });
    } catch (err) {
      roomBox.removeAttribute('aria-busy');
      roomBox.innerHTML = `<p class="notice">${err.status === 404 || err.status === 400 ? 'Ruangan tidak ditemukan.' : UI.esc(err.message)}</p>`;
      scheduleBox.closest('section').hidden = true;
      return;
    }

    const { room, status, schedule } = data;
    document.title = `${room.name} · BookARoom`;
    roomBox.removeAttribute('aria-busy');
    roomBox.innerHTML = `
      <article class="room-detail">
        ${room.photoPath
          ? `<img src="${UI.esc(room.photoPath)}" alt="Foto ${UI.esc(room.name)}">`
          : '<div class="room-card-nophoto">Belum ada foto</div>'}
        <div>
          <h1>${UI.esc(room.name)}</h1>
          <p>${UI.roomState(status)}</p>
          <p>${UI.esc(room.building)} · kapasitas ${room.capacity} orang</p>
          ${room.facilities.length ? `<p>Fasilitas: ${room.facilities.map(UI.esc).join(', ')}</p>` : ''}
          ${UI.roomLimit(room) ? `<p>${UI.roomLimit(room)}</p>` : ''}
          ${!room.isActive
            ? ''
            : UI.canBook(room, user)
              ? `<a href="/pengajuan/baru?roomId=${UI.esc(room.id)}" role="button">Ajukan peminjaman</a>`
              : `<p class="muted">Kategorimu (${UI.esc(UI.userTypeLabel(user.userType))}) tidak bisa meminjam ruangan ini.</p>`}
        </div>
      </article>`;

    scheduleBox.innerHTML = schedule.map((day) => `
      <article class="day">
        <header><strong>${UI.esc(UI.formatDate(day.date))}</strong></header>
        ${day.items.length === 0
          ? '<p class="muted">Kosong sepanjang hari.</p>'
          : `<ul class="day-items">${day.items.map((it) => `
              <li class="${it.kind === 'BLOCKED' ? 'item-blocked' : ''}">
                <span class="item-time">${hhmm(it.startTime)}–${hhmm(it.endTime)}</span>
                ${it.kind === 'BLOCKED' ? 'Tidak tersedia · ' : ''}${UI.esc(it.label)}
              </li>`).join('')}</ul>`}
      </article>`).join('');
  }

  await load();
  // Live: reload when something changes in this room.
  const reload = UI.debounce(load);
  Api.onChange((e) => {
    if (e.schedule && e.roomId === id) reload();
  });
})();
