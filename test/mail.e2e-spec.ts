import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { BookingWithRelations } from '../src/bookings/booking.types';
import { formatDateId, toDbDate } from '../src/common/time';
import { MailService } from '../src/mail/mail.service';

// Uses the real MailService without SMTP, so only the rendered message is checked; nothing is sent.
describe('MailService (render email)', () => {
  const config = (values: Record<string, string>) =>
    ({ get: (key: string) => values[key] }) as unknown as ConfigService;

  const mail = new MailService(config({ ADMIN_EMAIL: 'admin@test.id', APP_URL: 'https://bookaroom.test/' }));

  // Keep the test output clean; the log calls themselves are expected.
  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterAll(() => jest.restoreAllMocks());

  const booking = (over: Partial<BookingWithRelations> = {}) =>
    ({
      id: 'b-123',
      activity: 'Rapat Kerja',
      organization: 'HMTC',
      participants: 20,
      date: toDbDate('2026-12-22'),
      startTime: '10:00',
      endTime: '12:00',
      status: 'APPROVED',
      rejectReason: null,
      cancelReason: null,
      user: {
        id: 'u-1', name: 'Budi', email: 'budi@test.id', userType: 'MAHASISWA', idNumber: '5025221001', phone: null,
      },
      room: { id: 'r-1', name: 'Aula Tesla', building: 'Gedung B', capacity: 40 },
      ...over,
    }) as unknown as BookingWithRelations;

  it('formatDateId: tanggal Indonesia tanpa bergeser hari', () => {
    expect(formatDateId('2026-12-22')).toBe('Selasa, 22 Desember 2026');
    expect(formatDateId('2027-01-01')).toBe('Jumat, 1 Januari 2027');
  });

  it('disetujui: ke peminjam, HTML + teks polos, tombol ke /riwayat?id=', async () => {
    const m = await mail.compose('APPROVED', booking());

    expect(m.to).toBe('budi@test.id');
    expect(m.subject).toBe('[BookARoom] Disetujui · Rapat Kerja');
    expect(m.html).toContain('Selasa, 22 Desember 2026');
    expect(m.html).toContain('10.00–12.00 WIB');
    expect(m.html).toContain('https://bookaroom.test/riwayat?id=b-123');
    expect(m.text).toContain('Ruangan: Aula Tesla (Gedung B)');
    expect(m.text).toContain('Lihat pengajuan: https://bookaroom.test/riwayat?id=b-123');
  });

  it('pengajuan baru: ke admin, membawa kategori dan nomor identitas', async () => {
    const m = await mail.compose('NEW', booking({ status: 'PENDING' }));

    expect(m.to).toBe('admin@test.id');
    expect(m.html).toContain('Budi (Mahasiswa)');
    expect(m.text).toContain('NRP: 5025221001');
    expect(m.html).toContain('https://bookaroom.test/admin?id=b-123');
  });

  it('ditolak dan dibatalkan: alasan ikut tampil', async () => {
    const rejected = await mail.compose('REJECTED', booking({ status: 'REJECTED', rejectReason: 'Surat belum ditandatangani' }));
    expect(rejected.text).toContain('Alasan penolakan: Surat belum ditandatangani');

    const byAdmin = await mail.compose('CANCELLED_BY_ADMIN', booking({ status: 'CANCELLED', cancelReason: 'Dipakai rektorat' }));
    expect(byAdmin.to).toBe('budi@test.id');
    expect(byAdmin.text).toContain('Alasan pembatalan: Dipakai rektorat');

    const byUser = await mail.compose('CANCELLED_BY_USER', booking({ status: 'CANCELLED', cancelReason: 'Acara diundur' }));
    expect(byUser.to).toBe('admin@test.id');
    expect(byUser.text).toContain('Acara diundur');
  });

  it.each([
    ['BLOCKED', 'diblokir'],
    ['DEACTIVATED', 'dinonaktifkan'],
  ] as const)('ruangan tidak tersedia (%s): penyebabnya disebut', async (cause, word) => {
    const m = await mail.compose(cause, booking({ status: 'CANCELLED', cancelReason: 'Ruangan diblokir: Renovasi' }));
    expect(m.subject).toBe('[BookARoom] Ruangan tidak tersedia · Rapat Kerja');
    expect(m.text).toContain(`ruangan Aula Tesla ${word} oleh admin`);

    const pending = await mail.compose(cause, booking({ status: 'REJECTED', rejectReason: 'Ruangan diblokir: Renovasi' }));
    expect(pending.text).toContain('Pengajuan Rapat Kerja ditolak');
  });

  it('teks dari pengguna di-escape, tidak bisa menyisipkan HTML', async () => {
    const m = await mail.compose('APPROVED', booking({ activity: '<script>alert(1)</script>' }));
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('tanpa SMTP: tidak mengirim dan tidak error, hanya dicatat', async () => {
    await expect(mail.sendApproved(booking())).resolves.toBeUndefined();
    expect(Logger.prototype.warn).toHaveBeenCalled();
  });

  it('safeSend: error email tidak menggagalkan proses utama', async () => {
    await expect(
      mail.safeSend(async () => {
        throw new Error('SMTP mati');
      }),
    ).resolves.toBeUndefined();
    expect(Logger.prototype.error).toHaveBeenCalled();
  });
});
