(async () => {
  await Api.init(); // fills the nav for a signed-in user
  const grid = document.getElementById('rooms');
  const buildingSelect = document.getElementById('f-building');
  const onlyFree = document.getElementById('f-free');
  const updatedAt = document.getElementById('updated-at');
  let rooms = [];

  async function load() {
    try {
      const q = buildingSelect.value ? `?building=${encodeURIComponent(buildingSelect.value)}` : '';
      rooms = await Api.request(`/rooms/status-now${q}`, { auth: false });
      fillBuildings();
      render();
      updatedAt.textContent = `Diperbarui ${new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`;
    } catch (err) {
      grid.innerHTML = `<p class="form-error">Gagal memuat ruangan: ${UI.esc(err.message)}</p>`;
    } finally {
      grid.removeAttribute('aria-busy');
    }
  }

  // Filled once from the first (unfiltered) response.
  function fillBuildings() {
    if (buildingSelect.options.length > 1) return;
    [...new Set(rooms.map((r) => r.building))].forEach((b) => buildingSelect.add(new Option(b, b)));
  }

  function render() {
    const list = onlyFree.checked ? rooms.filter((r) => r.status.state === 'FREE') : rooms;
    if (list.length === 0) {
      grid.innerHTML = '<p class="notice">Tidak ada ruangan yang cocok saat ini.</p>';
      return;
    }
    grid.innerHTML = list.map((r) => `
      <a class="room-card" href="/ruangan/${UI.esc(r.id)}">
        ${r.photoPath
          ? `<img src="${UI.esc(r.photoPath)}" alt="Foto ${UI.esc(r.name)}" loading="lazy">`
          : '<div class="room-card-nophoto">Belum ada foto</div>'}
        <div class="room-card-body">
          ${UI.roomState(r.status)}
          <strong>${UI.esc(r.name)}</strong>
          <small class="muted">${UI.esc(r.building)} · ${r.capacity} orang</small>
          ${UI.roomLimit(r)}
        </div>
      </a>`).join('');
  }

  buildingSelect.addEventListener('change', load);
  onlyFree.addEventListener('change', render);

  load();
  // Live: reload when a booking is approved/cancelled or a room is blocked or changed.
  const reload = UI.debounce(load);
  Api.onChange((e) => {
    if (e.schedule) reload();
  });
  // Still needed: "free until 13.00" turns into "in use" by the clock alone, without any event.
  setInterval(load, 60 * 1000);
})();
