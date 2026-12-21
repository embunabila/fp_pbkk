(async () => {
  await Api.init();

  const START = 7 * 60;
  const END = 21 * 60;
  const SPAN = END - START;
  const toMin = (t) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  };
  const pct = (min) => ((min - START) / SPAN) * 100;
  const pad = (n) => String(n).padStart(2, '0');

  const dateInput = document.getElementById('f-date');
  const buildingSelect = document.getElementById('f-building');
  const searchInput = document.getElementById('f-search');
  const cal = document.getElementById('calendar');
  let rooms = [];

  dateInput.value = new URLSearchParams(location.search).get('date') || UI.todayJakarta();

  // Building options come from the public room list.
  try {
    const list = await Api.request('/rooms?limit=50', { auth: false });
    [...new Set(list.data.map((r) => r.building))]
      .sort()
      .forEach((b) => buildingSelect.add(new Option(b, b)));
  } catch {
    // Keep "Semua gedung" only.
  }

  async function load() {
    cal.setAttribute('aria-busy', 'true');
    const q = new URLSearchParams({ date: dateInput.value });
    if (buildingSelect.value) q.set('building', buildingSelect.value);
    try {
      rooms = await Api.request(`/calendar?${q}`, { auth: false });
      render();
    } catch (err) {
      cal.innerHTML = `<p class="form-error">${UI.esc(err.message)}</p>`;
    } finally {
      cal.removeAttribute('aria-busy');
    }
  }

  function render() {
    const term = searchInput.value.trim().toLowerCase();
    const shown = rooms.filter(
      (r) =>
        !term ||
        r.name.toLowerCase().includes(term) ||
        r.facilities.some((f) => f.toLowerCase().includes(term)),
    );

    const hours = Array.from({ length: 15 }, (_, i) => 7 + i);
    const header = `
      <div class="cal-row">
        <div><strong>${UI.esc(UI.formatDate(dateInput.value))}</strong></div>
        <div class="cal-hours">${hours.map((h) => `<span style="left:${pct(h * 60)}%">${pad(h)}</span>`).join('')}</div>
      </div>`;

    if (!shown.length) {
      cal.innerHTML = `${header}<p>Tidak ada ruangan yang cocok.</p>`;
      return;
    }

    cal.innerHTML =
      header +
      shown
        .map((r) => {
          const info = [r.building, `${r.capacity} orang`, ...(r.facilities.length ? [r.facilities.join(', ')] : [])];
          const blocks = r.bookings
            .map((b) => {
              const left = pct(toMin(b.startTime));
              const width = pct(toMin(b.endTime)) - left;
              const label = `${b.startTime}–${b.endTime} · ${b.activity} (${b.organization})`;
              return `<div class="cal-block" style="left:${left}%;width:${width}%" title="${UI.esc(label)}">${UI.esc(b.startTime)} ${UI.esc(b.activity)}</div>`;
            })
            .join('');
          // Room blocks: grey striped, not clickable.
          const blocked = (r.blocks ?? [])
            .map((k) => {
              const left = pct(toMin(k.startTime));
              const width = pct(toMin(k.endTime)) - left;
              const label = `${k.startTime}–${k.endTime} · Tidak tersedia: ${k.reason}`;
              return `<div class="cal-block cal-blocked" style="left:${left}%;width:${width}%" title="${UI.esc(label)}">Tidak tersedia · ${UI.esc(k.reason)}</div>`;
            })
            .join('');
          return `
            <div class="cal-row">
              <div class="room-name"><strong>${UI.esc(r.name)}</strong><small>${UI.esc(info.join(' · '))}</small></div>
              <div class="cal-track" data-room="${UI.esc(r.id)}" title="Klik area kosong untuk mengajukan">${blocked}${blocks}</div>
            </div>`;
        })
        .join('');
  }

  // Click on an empty spot: open the form with room, date and that hour filled in.
  cal.addEventListener('click', (e) => {
    const track = e.target.closest('.cal-track');
    if (!track || e.target.closest('.cal-block')) return;
    const rect = track.getBoundingClientRect();
    const hour = Math.min(20, 7 + Math.floor(((e.clientX - rect.left) / rect.width) * 14));
    const q = new URLSearchParams({
      roomId: track.dataset.room,
      date: dateInput.value,
      startTime: `${pad(hour)}:00`,
      endTime: `${pad(hour + 1)}:00`,
    });
    location.href = `/pengajuan/baru?${q}`;
  });

  const setDate = (date) => {
    dateInput.value = date;
    history.replaceState(null, '', `/kalender?date=${date}`);
    load();
  };
  document.getElementById('prev-day').addEventListener('click', () => setDate(UI.shiftDate(dateInput.value, -1)));
  document.getElementById('next-day').addEventListener('click', () => setDate(UI.shiftDate(dateInput.value, 1)));
  dateInput.addEventListener('change', () => setDate(dateInput.value));
  buildingSelect.addEventListener('change', load);
  searchInput.addEventListener('input', render);

  load();
  // Live: reload only when the change touches the day on screen (room changes have no date).
  const reload = UI.debounce(load);
  Api.onChange((e) => {
    if (!e.schedule) return;
    const day = dateInput.value;
    if (!e.date || (e.date <= day && day <= (e.dateTo ?? e.date))) reload();
  });
})();