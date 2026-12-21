// Asia/Jakarta = UTC+7 dan tidak punya daylight saving,
// jadi "jam Jakarta" cukup dihitung dengan menambah 7 jam ke waktu UTC.
const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function jakartaIso(extraMs = 0) {
  return new Date(Date.now() + JAKARTA_OFFSET_MS + extraMs).toISOString();
}

// { date: 'yyyy-MM-dd', time: 'HH:mm' } menurut jam Jakarta, apa pun zona waktu server.
export function nowJakarta() {
  const iso = jakartaIso();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

// Tanggal Jakarta n hari dari sekarang (1 = besok).
export function addDaysJakarta(days: number) {
  return jakartaIso(days * DAY_MS).slice(0, 10);
}

// Booking dianggap sudah lewat kalau waktu mulainya <= sekarang.
export function hasStarted(date: string, startTime: string) {
  const now = nowJakarta();
  return date < now.date || (date === now.date && startTime <= now.time);
}

// Konversi 'yyyy-MM-dd' <-> kolom DATE Prisma tanpa bergeser satu hari.
export const toDbDate = (date: string) => new Date(`${date}T00:00:00.000Z`);
export const fromDbDate = (date: Date) => date.toISOString().slice(0, 10);
// '2026-12-31' + 1 -> '2027-01-01'
export const addDays = (date: string, days: number) => fromDbDate(new Date(toDbDate(date).getTime() + days * DAY_MS));
// "HH:mm" <-> minutes since midnight, for slot arithmetic.
export const toMin = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
export const fromMin = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

const DAYS_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

// '2026-12-22' -> 'Selasa, 22 Desember 2026'. Read in UTC so the day never shifts.
export function formatDateId(date: string) {
  const d = toDbDate(date);
  return `${DAYS_ID[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS_ID[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
