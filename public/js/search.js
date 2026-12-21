(async () => {
  const user = await Api.init();
  const form = document.getElementById('search-form');
  const results = document.getElementById('results');
  const facilityList = document.getElementById('facility-list');

  form.date.min = UI.todayJakarta();
  form.date.value = UI.todayJakarta();

  // Building and facility options come from the room list.
  try {
    const rooms = (await Api.request('/rooms?limit=50', { auth: false })).data;
    [...new Set(rooms.map((r) => r.building))].sort().forEach((b) => form.building.add(new Option(b, b)));
    const facilities = [...new Set(rooms.flatMap((r) => r.facilities))].sort();
    facilityList.hidden = facilities.length === 0;
    facilities.forEach((f) => {
      const label = document.createElement('label');
      label.innerHTML = `<input type="checkbox" name="facilities" value="${UI.esc(f)}"> ${UI.esc(f)}`;
      facilityList.append(label);
    });
  } catch (err) {
    UI.showError(`Gagal memuat daftar ruangan: ${err.message}`);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    UI.hideError();

    const q = new URLSearchParams({
      date: form.date.value,
      startTime: form.startTime.value,
      endTime: form.endTime.value,
      participants: form.participants.value,
    });
    const checked = [...form.querySelectorAll('input[name="facilities"]:checked')].map((c) => c.value);
    if (checked.length) q.set('facilities', checked.join(','));
    if (form.building.value) q.set('building', form.building.value);
    // A borrower only sees rooms their category may book; admins see everything.
    if (user && user.role !== 'ADMIN') q.set('userType', user.userType);

    const button = form.querySelector('button[type="submit"]');
    UI.busy(button, true);
    try {
      const rooms = await Api.request(`/rooms/available?${q}`, { auth: false });
      render(rooms, q);
    } catch (err) {
      results.innerHTML = '';
      UI.showError(err.message);
    } finally {
      UI.busy(button, false);
    }
  });

  function render(rooms, q) {
    if (rooms.length === 0) {
      results.innerHTML = '<p class="notice">Tidak ada ruangan yang cocok dan kosong di jam itu. Coba ubah jam, gedung, atau fasilitasnya.</p>';
      return;
    }
    results.innerHTML = `<h2>${rooms.length} ruangan tersedia</h2>` + rooms.map((r) => {
      const link = new URLSearchParams({
        roomId: r.id,
        date: q.get('date'),
        startTime: q.get('startTime'),
        endTime: q.get('endTime'),
        participants: q.get('participants'),
      });
      const pending = r.pendingCount
        ? `<p class="notice">Ada ${r.pendingCount} pengajuan lain yang sedang menunggu di jam ini.</p>`
        : '';
      return `
        <article class="room-result">
          <header><a href="/ruangan/${UI.esc(r.id)}"><strong>${UI.esc(r.name)}</strong></a> · ${UI.esc(r.building)} ${UI.roomLimit(r)}</header>
          <p>Kapasitas ${r.capacity} orang (sisa ${r.spareSeats} kursi)
            ${r.facilities.length ? `<br><small>${r.facilities.map(UI.esc).join(', ')}</small>` : ''}</p>
          ${pending}
          <a href="/pengajuan/baru?${link}" role="button">Ajukan</a>
        </article>`;
    }).join('');
  }
})();
