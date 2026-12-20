import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDaysJakarta, toDbDate } from '../src/common/time';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  bigPdf, cleanUploads, createTestApp, createUser, fakePdf, loginAs, mailMock, pdfBuffer, resetDb,
} from './utils';

describe('Bookings (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let budiToken: string;
  let sitiToken: string;
  let budiId: string;
  let roomId: string;
  const tomorrow = addDaysJakarta(1);

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  beforeEach(async () => {
    await resetDb(prisma);
    jest.clearAllMocks();

    await createUser(prisma, { email: 'admin@test.id', role: 'ADMIN' });
    budiId = (await createUser(prisma, { email: 'budi@test.id', name: 'Budi' })).id;
    await createUser(prisma, { email: 'siti@test.id', name: 'Siti' });

    adminToken = (await loginAs(app, 'admin@test.id')).accessToken;
    budiToken = (await loginAs(app, 'budi@test.id')).accessToken;
    sitiToken = (await loginAs(app, 'siti@test.id')).accessToken;

    roomId = (
      await prisma.room.create({
        data: { name: 'Aula Tesla', building: 'Gedung B', capacity: 40, facilities: ['AC'] },
      })
    ).id;
  });

  afterAll(async () => {
    await resetDb(prisma);
    await cleanUploads();
    await app.close();
  });

  // Mengirim form pengajuan. `over` menimpa field default.
  const submit = (
    token: string | null,
    over: Record<string, string> = {},
    letter: Buffer | null = pdfBuffer,
    contentType = 'application/pdf',
  ) => {
    const fields: Record<string, string> = {
      roomId,
      activity: 'Rapat Kerja',
      organization: 'HMTC',
      participants: '20',
      date: tomorrow,
      startTime: '10:00',
      endTime: '12:00',
      ...over,
    };
    let req = request(app.getHttpServer()).post('/bookings');
    if (token) req = req.set('Authorization', `Bearer ${token}`);
    for (const [key, value] of Object.entries(fields)) req = req.field(key, value);
    if (letter) req = req.attach('letter', letter, { filename: 'surat.pdf', contentType });
    return req;
  };

  // Menyisipkan booking langsung ke database (tanpa lewat API).
  const addBooking = (status: 'PENDING' | 'APPROVED', startTime: string, endTime: string, date = tomorrow) =>
    prisma.booking.create({
      data: {
        userId: budiId, roomId, activity: 'Kegiatan Lain', organization: 'BEM', participants: 10,
        date: toDbDate(date), startTime, endTime, letterPath: 'x.pdf', status,
      },
    });

  describe('POST /bookings', () => {
    it('sukses: 201, status PENDING, admin dikirimi email', async () => {
      const res = await submit(budiToken).expect(201);

      expect(res.body).toMatchObject({
        status: 'PENDING',
        date: tomorrow,
        startTime: '10:00',
        endTime: '12:00',
        participants: 20,
      });
      expect(res.body).not.toHaveProperty('letterPath');
      expect(res.body).not.toHaveProperty('warning');
      expect(res.body.user).not.toHaveProperty('passwordHash');
      expect(mailMock.sendNewBooking).toHaveBeenCalledTimes(1);
    });

    it('tanpa token: 401', async () => {
      await submit(null).expect(401);
    });

    it('tanpa surat: 400', async () => {
      await submit(budiToken, {}, null).expect(400);
    });

    it('surat bukan PDF (mimetype salah): 400', async () => {
      await submit(budiToken, {}, Buffer.from('teks'), 'text/plain').expect(400);
    });

    it('PDF palsu (mimetype benar, isi salah): 400', async () => {
      await submit(budiToken, {}, fakePdf).expect(400);
    });

    it('surat lebih dari 2 MB: 413', async () => {
      await submit(budiToken, {}, bigPdf).expect(413);
    });

    it('tanggal sudah lewat: 400', async () => {
      await submit(budiToken, { date: addDaysJakarta(-1) }).expect(400);
    });

    it('jam selesai tidak setelah jam mulai: 400', async () => {
      await submit(budiToken, { startTime: '12:00', endTime: '12:00' }).expect(400);
    });

    it('di luar jam 07:00 sampai 21:00: 400', async () => {
      await submit(budiToken, { startTime: '06:00', endTime: '08:00' }).expect(400);
      await submit(budiToken, { startTime: '20:00', endTime: '22:00' }).expect(400);
    });

    it('peserta melebihi kapasitas: 400', async () => {
      await submit(budiToken, { participants: '41' }).expect(400);
    });

    it('format tanggal/jam salah: 400', async () => {
      await submit(budiToken, { date: '17-12-2026' }).expect(400);
      await submit(budiToken, { startTime: '9:00' }).expect(400);
    });

    it('ruangan nonaktif: 404', async () => {
      await prisma.room.update({ where: { id: roomId }, data: { isActive: false } });
      await submit(budiToken).expect(404);
    });

    it('ruangan tidak ada: 404', async () => {
      await submit(budiToken, { roomId: '00000000-0000-4000-8000-000000000000' }).expect(404);
    });

    it('bentrok dengan APPROVED: 409', async () => {
      await addBooking('APPROVED', '11:00', '13:00');
      await submit(budiToken).expect(409);
    });

    it('bentrok: 409 membawa saran ruangan lain dan jam lain', async () => {
      await prisma.room.createMany({
        data: [
          { name: 'Lab Lain Gedung', building: 'Gedung A', capacity: 22 },
          { name: 'Ruang Rapat', building: 'Gedung B', capacity: 25 },
          { name: 'Terlalu Kecil', building: 'Gedung B', capacity: 10 },
        ],
      });
      await addBooking('APPROVED', '11:00', '13:00');

      const res = await submit(budiToken).expect(409);
      expect(res.body.reason).toBe('BOOKED');
      // Same building first, then the fewest spare seats.
      expect(res.body.alternatives.rooms.map((r: { name: string }) => r.name)).toEqual(['Ruang Rapat', 'Lab Lain Gedung']);
      // Same 2-hour duration, closest to 10:00 first.
      expect(res.body.alternatives.times).toEqual([
        { startTime: '09:00', endTime: '11:00' },
        { startTime: '08:30', endTime: '10:30' },
        { startTime: '08:00', endTime: '10:00' },
      ]);
    });

    it('ruangan diblokir seharian: 409 dengan alasan, tanpa saran jam', async () => {
      const admin = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@test.id' } });
      await prisma.roomBlock.create({
        data: {
          roomId, dateFrom: toDbDate(tomorrow), dateTo: toDbDate(tomorrow),
          startTime: '07:00', endTime: '21:00', reason: 'Renovasi', createdById: admin.id,
        },
      });

      const res = await submit(budiToken).expect(409);
      expect(res.body.message).toContain('Renovasi');
      expect(res.body.reason).toBe('BLOCKED');
      expect(res.body.alternatives).toEqual({ rooms: [], times: [] });
    });

    it('batas tepat (12:00 sampai 14:00 setelah 10:00 sampai 12:00): 201', async () => {
      await addBooking('APPROVED', '10:00', '12:00');
      await submit(budiToken, { startTime: '12:00', endTime: '14:00' }).expect(201);
    });

    it('tumpang tindih dengan PENDING saja: 201 + warning', async () => {
      await addBooking('PENDING', '09:00', '11:00');
      const res = await submit(budiToken).expect(201);
      expect(res.body.warning).toEqual(expect.any(String));
    });
  });

  describe('GET /bookings/me', () => {
    it('hanya pengajuan milik sendiri, bisa difilter status', async () => {
      await submit(budiToken).expect(201);
      await submit(sitiToken, { startTime: '13:00', endTime: '14:00' }).expect(201);
      await addBooking('APPROVED', '15:00', '16:00');

      const all = await request(app.getHttpServer())
        .get('/bookings/me')
        .set('Authorization', `Bearer ${budiToken}`)
        .expect(200);
      expect(all.body.total).toBe(2);

      const approved = await request(app.getHttpServer())
        .get('/bookings/me?status=APPROVED')
        .set('Authorization', `Bearer ${budiToken}`)
        .expect(200);
      expect(approved.body.total).toBe(1);
      expect(approved.body.data[0].status).toBe('APPROVED');
    });

    it('status tidak dikenal: 400', async () => {
      await request(app.getHttpServer())
        .get('/bookings/me?status=SELESAI')
        .set('Authorization', `Bearer ${budiToken}`)
        .expect(400);
    });
  });

  describe('GET /bookings/:id dan /letter', () => {
    let bookingId: string;

    beforeEach(async () => {
      bookingId = (await submit(budiToken).expect(201)).body.id;
    });

    const get = (url: string, token: string) =>
      request(app.getHttpServer()).get(url).set('Authorization', `Bearer ${token}`);

    it('pemilik dan admin: 200', async () => {
      await get(`/bookings/${bookingId}`, budiToken).expect(200);
      const res = await get(`/bookings/${bookingId}`, adminToken).expect(200);
      expect(res.body.nowConflicting).toBe(false);
    });

    it('orang lain: 403', async () => {
      await get(`/bookings/${bookingId}`, sitiToken).expect(403);
    });

    it('tidak ada: 404', async () => {
      await get('/bookings/00000000-0000-4000-8000-000000000000', adminToken).expect(404);
    });

    it('nowConflicting true kalau sekarang bentrok dengan APPROVED', async () => {
      await addBooking('APPROVED', '11:00', '13:00');
      const res = await get(`/bookings/${bookingId}`, adminToken).expect(200);
      expect(res.body.nowConflicting).toBe(true);
    });

    it('surat: pemilik dan admin 200 (PDF), orang lain 403', async () => {
      const res = await get(`/bookings/${bookingId}/letter`, budiToken).expect(200);
      expect(res.headers['content-type']).toContain('application/pdf');
      await get(`/bookings/${bookingId}/letter`, adminToken).expect(200);
      await get(`/bookings/${bookingId}/letter`, sitiToken).expect(403);
    });
  });

  describe('GET /calendar', () => {
    it('hanya APPROVED, tanpa data pribadi peminjam', async () => {
      await addBooking('APPROVED', '10:00', '12:00');
      await addBooking('PENDING', '13:00', '14:00');

      const res = await request(app.getHttpServer()).get(`/calendar?date=${tomorrow}`).expect(200);
      const room = res.body.find((r: { id: string }) => r.id === roomId);

      expect(room.bookings).toHaveLength(1);
      expect(room.bookings[0]).toEqual({
        id: expect.any(String),
        activity: 'Kegiatan Lain',
        organization: 'BEM',
        startTime: '10:00',
        endTime: '12:00',
      });
    });

    it('ruangan nonaktif tidak tampil', async () => {
      await prisma.room.update({ where: { id: roomId }, data: { isActive: false } });
      const res = await request(app.getHttpServer()).get(`/calendar?date=${tomorrow}`).expect(200);
      expect(res.body).toHaveLength(0);
    });

    it('tanpa tanggal atau format salah: 400', async () => {
      await request(app.getHttpServer()).get('/calendar').expect(400);
      await request(app.getHttpServer()).get('/calendar?date=besok').expect(400);
    });
  });
});