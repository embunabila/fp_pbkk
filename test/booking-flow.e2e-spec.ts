import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDaysJakarta, toDbDate } from '../src/common/time';
import { PrismaService } from '../src/prisma/prisma.service';
import { cleanUploads, createTestApp, createUser, loginAs, mailMock, pdfBuffer, resetDb } from './utils';

type Status = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

describe('Booking approval, cancel, admin (e2e)', () => {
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

  const addBooking = (
    status: Status,
    startTime = '10:00',
    endTime = '12:00',
    opts: { date?: string; activity?: string; organization?: string; room?: string } = {},
  ) =>
    prisma.booking.create({
      data: {
        userId: budiId,
        roomId: opts.room ?? roomId,
        activity: opts.activity ?? 'Rapat Kerja',
        organization: opts.organization ?? 'HMTC',
        participants: 10,
        date: toDbDate(opts.date ?? tomorrow),
        startTime,
        endTime,
        letterPath: 'x.pdf',
        status,
      },
    });

  const patch = (url: string, token: string) =>
    request(app.getHttpServer()).patch(url).set('Authorization', `Bearer ${token}`);

  describe('PATCH /bookings/:id/approve', () => {
    it('sukses: 200, APPROVED, peminjam dikirimi email', async () => {
      const b = await addBooking('PENDING');
      const res = await patch(`/bookings/${b.id}/approve`, adminToken).expect(200);
      expect(res.body.status).toBe('APPROVED');
      expect(mailMock.sendApproved).toHaveBeenCalledTimes(1);
    });

    it('approve dua kali: 400', async () => {
      const b = await addBooking('PENDING');
      await patch(`/bookings/${b.id}/approve`, adminToken).expect(200);
      await patch(`/bookings/${b.id}/approve`, adminToken).expect(400);
    });

    it('sekarang bentrok dengan APPROVED lain: 409', async () => {
      await addBooking('APPROVED', '11:00', '13:00');
      const b = await addBooking('PENDING', '10:00', '12:00');
      await patch(`/bookings/${b.id}/approve`, adminToken).expect(409);
    });

    it('waktu mulai sudah lewat: 400', async () => {
      const b = await addBooking('PENDING', '10:00', '12:00', { date: addDaysJakarta(-1) });
      await patch(`/bookings/${b.id}/approve`, adminToken).expect(400);
    });

    it('dua approve bersamaan untuk jam yang bentrok: satu 200, satu 409', async () => {
      const a = await addBooking('PENDING', '10:00', '12:00');
      const b = await addBooking('PENDING', '11:00', '13:00');

      const results = await Promise.all([
        patch(`/bookings/${a.id}/approve`, adminToken),
        patch(`/bookings/${b.id}/approve`, adminToken),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await prisma.booking.count({ where: { status: 'APPROVED' } })).toBe(1);
    });

    it('peminjam: 403', async () => {
      const b = await addBooking('PENDING');
      await patch(`/bookings/${b.id}/approve`, budiToken).expect(403);
    });

    it('tidak ada: 404', async () => {
      await patch('/bookings/00000000-0000-4000-8000-000000000000/approve', adminToken).expect(404);
    });
  });

  describe('PATCH /bookings/:id/reject', () => {
    it('dengan alasan: 200, alasan tersimpan, peminjam dikirimi email', async () => {
      const b = await addBooking('PENDING');
      const res = await patch(`/bookings/${b.id}/reject`, adminToken)
        .send({ reason: 'Ruangan dipakai rapat dekanat' })
        .expect(200);
      expect(res.body).toMatchObject({ status: 'REJECTED', rejectReason: 'Ruangan dipakai rapat dekanat' });
      expect(mailMock.sendRejected).toHaveBeenCalledTimes(1);
    });

    it('tanpa alasan: 400', async () => {
      const b = await addBooking('PENDING');
      await patch(`/bookings/${b.id}/reject`, adminToken).send({}).expect(400);
      await patch(`/bookings/${b.id}/reject`, adminToken).send({ reason: '' }).expect(400);
    });

    it('bukan PENDING: 400', async () => {
      const b = await addBooking('APPROVED');
      await patch(`/bookings/${b.id}/reject`, adminToken).send({ reason: 'x' }).expect(400);
    });

    it('tidak ada: 404', async () => {
      await patch('/bookings/00000000-0000-4000-8000-000000000000/reject', adminToken)
        .send({ reason: 'x' })
        .expect(404);
    });
  });

  describe('PATCH /bookings/:id/cancel', () => {
    const reason = { reason: 'Acara diundur ke minggu depan' };

    it('pemilik membatalkan dengan alasan: 200, alasan tersimpan, admin dikirimi email', async () => {
      const b = await addBooking('PENDING');
      const res = await patch(`/bookings/${b.id}/cancel`, budiToken).send(reason).expect(200);
      expect(res.body).toMatchObject({ status: 'CANCELLED', cancelReason: reason.reason });
      expect(mailMock.sendCancelled).toHaveBeenCalledWith(
        expect.objectContaining({ cancelReason: reason.reason }),
        false,
      );
    });

    it('tanpa alasan atau alasan hanya spasi: 400, status tidak berubah', async () => {
      const b = await addBooking('PENDING');
      await patch(`/bookings/${b.id}/cancel`, budiToken).send({}).expect(400);
      await patch(`/bookings/${b.id}/cancel`, budiToken).send({ reason: '   ' }).expect(400);
      expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('PENDING');
    });

    it('booking APPROVED juga bisa dibatalkan', async () => {
      const b = await addBooking('APPROVED');
      await patch(`/bookings/${b.id}/cancel`, budiToken).send(reason).expect(200);
    });

    it('admin membatalkan: 200, peminjam dikirimi email', async () => {
      const b = await addBooking('APPROVED');
      await patch(`/bookings/${b.id}/cancel`, adminToken).send(reason).expect(200);
      expect(mailMock.sendCancelled).toHaveBeenCalledWith(expect.anything(), true);
    });

    it('milik orang lain: 403', async () => {
      const b = await addBooking('PENDING');
      await patch(`/bookings/${b.id}/cancel`, sitiToken).send(reason).expect(403);
    });

    it('sudah dibatalkan atau ditolak: 400', async () => {
      const cancelled = await addBooking('CANCELLED');
      const rejected = await addBooking('REJECTED', '13:00', '14:00');
      await patch(`/bookings/${cancelled.id}/cancel`, budiToken).send(reason).expect(400);
      await patch(`/bookings/${rejected.id}/cancel`, budiToken).send(reason).expect(400);
    });

    it('waktu mulai sudah lewat: 400', async () => {
      const b = await addBooking('APPROVED', '10:00', '12:00', { date: addDaysJakarta(-1) });
      await patch(`/bookings/${b.id}/cancel`, budiToken).send(reason).expect(400);
    });
  });

  describe('riwayat status (events)', () => {
    const getDetail = async (id: string) =>
      (await request(app.getHttpServer()).get(`/bookings/${id}`).set('Authorization', `Bearer ${adminToken}`).expect(200))
        .body as { events: { type: string; note: string | null; actor: { name: string } | null }[] };

    it('reject menulis event REJECTED dengan alasan', async () => {
      const b = await addBooking('PENDING');
      await patch(`/bookings/${b.id}/reject`, adminToken).send({ reason: 'Ruangan dipakai UAS' }).expect(200);

      const { events } = await getDetail(b.id);
      expect(events.map((e) => e.type)).toEqual(['REJECTED']);
      expect(events[0]).toMatchObject({ note: 'Ruangan dipakai UAS', actor: { name: 'User Tes' } });
    });

    it('cancel menulis event CANCELLED dengan alasan dan pelakunya', async () => {
      const b = await addBooking('APPROVED');
      await patch(`/bookings/${b.id}/cancel`, budiToken).send({ reason: 'Acara batal' }).expect(200);

      const { events } = await getDetail(b.id);
      expect(events.at(-1)).toMatchObject({ type: 'CANCELLED', note: 'Acara batal', actor: { name: 'Budi' } });
    });
  });

  describe('GET /bookings (admin)', () => {
    let otherRoomId: string;

    beforeEach(async () => {
      otherRoomId = (
        await prisma.room.create({ data: { name: 'Ruang Rapat', building: 'Gedung A', capacity: 20 } })
      ).id;
      await addBooking('PENDING', '08:00', '09:00', { activity: 'Seminar AI', organization: 'HMTC' });
      await addBooking('APPROVED', '10:00', '11:00', { activity: 'Rapat BEM', organization: 'BEM' });
      await addBooking('REJECTED', '12:00', '13:00', { activity: 'Latihan Paduan Suara', organization: 'UKM PSM', room: otherRoomId });
      await addBooking('PENDING', '08:00', '09:00', { activity: 'Seminar Web', organization: 'HMTC', date: addDaysJakarta(5) });
    });

    const list = (query = '') =>
      request(app.getHttpServer())
        .get(`/bookings${query}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

    it('tanpa filter: semua, dengan total', async () => {
      const res = await list();
      expect(res.body.total).toBe(4);
      expect(res.body.data[0].user).not.toHaveProperty('passwordHash');
    });

    it('search kegiatan atau organisasi', async () => {
      expect((await list('?search=seminar')).body.total).toBe(2);
      expect((await list('?search=bem')).body.total).toBe(1);
    });

    it('filter status, ruangan, rentang tanggal', async () => {
      expect((await list('?status=PENDING')).body.total).toBe(2);
      expect((await list(`?roomId=${otherRoomId}`)).body.total).toBe(1);
      expect((await list(`?from=${tomorrow}&to=${tomorrow}`)).body.total).toBe(3);
    });

    it('pagination', async () => {
      const res = await list('?page=2&limit=3');
      expect(res.body).toMatchObject({ total: 4, page: 2, limit: 3 });
      expect(res.body.data).toHaveLength(1);
    });

    it('peminjam: 403', async () => {
      await request(app.getHttpServer())
        .get('/bookings')
        .set('Authorization', `Bearer ${budiToken}`)
        .expect(403);
    });
  });

  describe('GET /admin/stats', () => {
    it('jumlah per status, termasuk yang 0', async () => {
      await addBooking('PENDING', '08:00', '09:00');
      await addBooking('PENDING', '09:00', '10:00');
      await addBooking('APPROVED', '10:00', '11:00');

      const res = await request(app.getHttpServer())
        .get('/admin/stats')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(res.body).toEqual({ PENDING: 2, APPROVED: 1, REJECTED: 0, CANCELLED: 0 });
    });

    it('peminjam: 403', async () => {
      await request(app.getHttpServer())
        .get('/admin/stats')
        .set('Authorization', `Bearer ${budiToken}`)
        .expect(403);
    });
  });

  describe('alur lengkap', () => {
    it('register → login → ajukan + PDF → admin approve → tampil di kalender', async () => {
      const server = app.getHttpServer();

      await request(server)
        .post('/auth/register')
        .send({ name: 'Rina', email: 'rina@test.id', password: 'rahasia123', userType: 'MAHASISWA', idNumber: '5025221999' })
        .expect(201);
      const login = await request(server)
        .post('/auth/login')
        .send({ email: 'rina@test.id', password: 'rahasia123' })
        .expect(200);

      const booking = await request(server)
        .post('/bookings')
        .set('Authorization', `Bearer ${login.body.accessToken}`)
        .field('roomId', roomId)
        .field('activity', 'Rapat Kerja HMTC')
        .field('organization', 'HMTC')
        .field('participants', '20')
        .field('date', tomorrow)
        .field('startTime', '10:00')
        .field('endTime', '12:00')
        .attach('letter', pdfBuffer, { filename: 'surat.pdf', contentType: 'application/pdf' })
        .expect(201);
      expect(mailMock.sendNewBooking).toHaveBeenCalledTimes(1);

      // Not on the calendar until approved.
      const before = await request(server).get(`/calendar?date=${tomorrow}`).expect(200);
      expect(before.body.find((r: { id: string }) => r.id === roomId).bookings).toHaveLength(0);

      await patch(`/bookings/${booking.body.id}/approve`, adminToken).expect(200);
      expect(mailMock.sendApproved).toHaveBeenCalledTimes(1);

      // History: submitted by the borrower, then approved by the admin, in order.
      const detail = await request(server)
        .get(`/bookings/${booking.body.id}`)
        .set('Authorization', `Bearer ${login.body.accessToken}`)
        .expect(200);
      expect(detail.body.events.map((e: { type: string }) => e.type)).toEqual(['SUBMITTED', 'APPROVED']);
      expect(detail.body.events[0].actor.name).toBe('Rina');

      const after = await request(server).get(`/calendar?date=${tomorrow}`).expect(200);
      const slot = after.body.find((r: { id: string }) => r.id === roomId).bookings[0];
      expect(slot).toMatchObject({ activity: 'Rapat Kerja HMTC', startTime: '10:00', endTime: '12:00' });
      expect(slot).not.toHaveProperty('email');
    });
  });
});