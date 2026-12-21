import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDaysJakarta, toDbDate } from '../src/common/time';
import { PrismaService } from '../src/prisma/prisma.service';
import { cleanUploads, createTestApp, createUser, loginAs, mailMock, pdfBuffer, resetDb } from './utils';

describe('Room blocks (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let adminId: string;
  let budiToken: string;
  let budiId: string;
  let roomId: string;
  const tomorrow = addDaysJakarta(1);

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  beforeEach(async () => {
    await resetDb(prisma);
    jest.clearAllMocks();

    adminId = (await createUser(prisma, { email: 'admin@test.id', role: 'ADMIN' })).id;
    budiId = (await createUser(prisma, { email: 'budi@test.id', name: 'Budi' })).id;
    adminToken = (await loginAs(app, 'admin@test.id')).accessToken;
    budiToken = (await loginAs(app, 'budi@test.id')).accessToken;
    roomId = (await prisma.room.create({ data: { name: 'Aula Tesla', building: 'Gedung B', capacity: 40 } })).id;
  });

  afterAll(async () => {
    await resetDb(prisma);
    await cleanUploads();
    await app.close();
  });

  const block = { dateFrom: tomorrow, dateTo: tomorrow, startTime: '10:00', endTime: '14:00', reason: 'Renovasi' };

  const postBlock = (body: object, token = adminToken, room = roomId) =>
    request(app.getHttpServer()).post(`/rooms/${room}/blocks`).set('Authorization', `Bearer ${token}`).send(body);

  const addBooking = (status: 'PENDING' | 'APPROVED', startTime: string, endTime: string, date = tomorrow) =>
    prisma.booking.create({
      data: {
        userId: budiId, roomId, activity: 'Rapat Kerja', organization: 'HMTC', participants: 10,
        date: toDbDate(date), startTime, endTime, letterPath: 'x.pdf', status,
      },
    });

  const statusOf = async (id: string) => (await prisma.booking.findUniqueOrThrow({ where: { id } })).status;

  describe('POST /rooms/:id/blocks', () => {
    it('tanpa pengajuan yang terkena: 201', async () => {
      const res = await postBlock(block).expect(201);
      expect(res.body).toMatchObject({
        block: { dateFrom: tomorrow, dateTo: tomorrow, startTime: '10:00', endTime: '14:00', reason: 'Renovasi' },
        cancelled: 0,
        rejected: 0,
      });
      expect(mailMock.sendRoomUnavailable).not.toHaveBeenCalled();
    });

    it('seharian disimpan sebagai 07:00 sampai 21:00', async () => {
      const res = await postBlock({ dateFrom: tomorrow, dateTo: tomorrow, allDay: true, reason: 'UAS' }).expect(201);
      expect(res.body.block).toMatchObject({ startTime: '07:00', endTime: '21:00' });
    });

    it('booking di luar jam blokir tidak terkena', async () => {
      const outside = await addBooking('APPROVED', '15:00', '16:00');
      await postBlock(block).expect(201);
      expect(await statusOf(outside.id)).toBe('APPROVED');
    });

    it('ada yang terkena, tanpa confirm: 409 + affected, database tidak berubah', async () => {
      const approved = await addBooking('APPROVED', '09:00', '11:00');
      const pending = await addBooking('PENDING', '13:00', '15:00');

      const res = await postBlock(block).expect(409);

      expect(res.body.message).toBe('Ada 2 pengajuan di rentang ini');
      expect(res.body.affected.map((b: { id: string }) => b.id)).toEqual([approved.id, pending.id]);
      expect(res.body.affected[0]).toMatchObject({ activity: 'Rapat Kerja', date: tomorrow, status: 'APPROVED' });
      expect(res.body.affected[0]).not.toHaveProperty('userId');
      expect(await prisma.roomBlock.count()).toBe(0);
      expect(await statusOf(approved.id)).toBe('APPROVED');
      expect(await statusOf(pending.id)).toBe('PENDING');
    });

    it('confirm dengan expectedIds yang cocok: 201, APPROVED jadi CANCELLED, PENDING jadi REJECTED', async () => {
      // Arrange: step 1 returns the affected list.
      const approved = await addBooking('APPROVED', '09:00', '11:00');
      const pending = await addBooking('PENDING', '13:00', '15:00');
      const first = await postBlock(block).expect(409);
      const expectedIds = first.body.affected.map((b: { id: string }) => b.id);

      // Act: step 2 with confirmation.
      const res = await postBlock({ ...block, confirm: true, expectedIds }).expect(201);

      // Assert
      expect(res.body).toMatchObject({ cancelled: 1, rejected: 1 });
      const a = await prisma.booking.findUniqueOrThrow({ where: { id: approved.id } });
      const p = await prisma.booking.findUniqueOrThrow({ where: { id: pending.id } });
      expect(a).toMatchObject({ status: 'CANCELLED', cancelReason: 'Ruangan diblokir: Renovasi' });
      expect(p).toMatchObject({ status: 'REJECTED', rejectReason: 'Ruangan diblokir: Renovasi', reviewedById: adminId });

      const events = await prisma.bookingEvent.findMany({ orderBy: { type: 'asc' } });
      expect(events.map((e) => e.type).sort()).toEqual(['CANCELLED', 'REJECTED']);
      expect(events.every((e) => e.actorId === adminId && e.note === 'Ruangan diblokir: Renovasi')).toBe(true);
      expect(mailMock.sendRoomUnavailable).toHaveBeenCalledTimes(2);
      expect(mailMock.sendRoomUnavailable).toHaveBeenCalledWith(expect.anything(), 'BLOCKED');
    });

    it('blokir yang mulai kemarin tidak mengubah booking kemarin, hanya yang belum mulai', async () => {
      const yesterday = addDaysJakarta(-1);
      const past = await addBooking('APPROVED', '09:00', '11:00', yesterday);
      const upcoming = await addBooking('APPROVED', '09:00', '11:00');
      const body = { dateFrom: yesterday, dateTo: tomorrow, allDay: true, reason: 'Renovasi' };

      const first = await postBlock(body).expect(409);
      expect(first.body.affected.map((b: { id: string }) => b.id)).toEqual([upcoming.id]);

      const res = await postBlock({ ...body, confirm: true, expectedIds: [upcoming.id] }).expect(201);

      expect(res.body).toMatchObject({ cancelled: 1, rejected: 0 });
      expect(await statusOf(past.id)).toBe('APPROVED');
      expect(await statusOf(upcoming.id)).toBe('CANCELLED');
      expect(await prisma.bookingEvent.count({ where: { bookingId: past.id } })).toBe(0);
      expect(mailMock.sendRoomUnavailable).toHaveBeenCalledTimes(1);
    });

    it('hanya ada booking yang sudah lewat di rentang blokir: langsung 201 tanpa konfirmasi', async () => {
      const yesterday = addDaysJakarta(-1);
      const past = await addBooking('APPROVED', '09:00', '11:00', yesterday);

      await postBlock({ dateFrom: yesterday, dateTo: tomorrow, allDay: true, reason: 'Renovasi' }).expect(201);

      expect(await statusOf(past.id)).toBe('APPROVED');
      expect(mailMock.sendRoomUnavailable).not.toHaveBeenCalled();
    });

    it('expectedIds tidak cocok karena ada pengajuan baru: 409 dengan daftar terbaru', async () => {
      await addBooking('APPROVED', '09:00', '11:00');
      const first = await postBlock(block).expect(409);
      const oldIds = first.body.affected.map((b: { id: string }) => b.id);
      await addBooking('PENDING', '12:00', '13:00'); // arrives between the two steps

      const res = await postBlock({ ...block, confirm: true, expectedIds: oldIds }).expect(409);

      expect(res.body.affected).toHaveLength(2);
      expect(await prisma.roomBlock.count()).toBe(0);
    });

    it('peminjam: 403, tanpa token: 401', async () => {
      await postBlock(block, budiToken).expect(403);
      await request(app.getHttpServer()).post(`/rooms/${roomId}/blocks`).send(block).expect(401);
    });

    it('ruangan tidak ada: 404', async () => {
      await postBlock(block, adminToken, '00000000-0000-4000-8000-000000000000').expect(404);
    });

    it('validasi tanggal, jam, dan alasan: 400', async () => {
      const cases = [
        { ...block, dateFrom: addDaysJakarta(3), dateTo: addDaysJakarta(2) }, // dateTo before dateFrom
        { ...block, dateFrom: addDaysJakarta(-3), dateTo: addDaysJakarta(-1) }, // already past
        { ...block, dateTo: addDaysJakarta(40) }, // longer than 31 days
        { ...block, reason: '   ' },
        { ...block, startTime: '12:00', endTime: '12:00' },
        { ...block, startTime: '06:00' },
        { dateFrom: tomorrow, dateTo: tomorrow, reason: 'Tanpa jam' }, // no allDay, no times
      ];
      for (const body of cases) await postBlock(body).expect(400);
      expect(await prisma.roomBlock.count()).toBe(0);
    });
  });

  describe('dampak blokir ke fitur lain', () => {
    beforeEach(async () => {
      await postBlock(block).expect(201);
    });

    it('mengajukan ke slot yang diblokir: 409 dengan alasan blokir', async () => {
      const res = await request(app.getHttpServer())
        .post('/bookings')
        .set('Authorization', `Bearer ${budiToken}`)
        .field('roomId', roomId)
        .field('activity', 'Seminar')
        .field('organization', 'HMTC')
        .field('participants', '10')
        .field('date', tomorrow)
        .field('startTime', '11:00')
        .field('endTime', '12:00')
        .attach('letter', pdfBuffer, { filename: 'surat.pdf', contentType: 'application/pdf' })
        .expect(409);
      expect(res.body.message).toBe('Ruangan tidak tersedia: Renovasi');
    });

    it('approve pengajuan lama ke slot yang diblokir: 409', async () => {
      // Created directly, as if it was submitted before the block existed.
      const old = await addBooking('PENDING', '11:00', '12:00');
      await request(app.getHttpServer())
        .patch(`/bookings/${old.id}/approve`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(409);
      expect(await statusOf(old.id)).toBe('PENDING');
    });

    it('kalender menampilkan blokir', async () => {
      const res = await request(app.getHttpServer()).get(`/calendar?date=${tomorrow}`).expect(200);
      const room = res.body.find((r: { id: string }) => r.id === roomId);
      expect(room.blocks).toEqual([{ id: expect.any(String), startTime: '10:00', endTime: '14:00', reason: 'Renovasi' }]);
    });
  });

  describe('GET /rooms/:id/blocks dan DELETE /room-blocks/:id', () => {
    it('daftar blokir, hapus sebagai admin, lalu daftar kosong', async () => {
      await postBlock(block).expect(201);
      const list = await request(app.getHttpServer()).get(`/rooms/${roomId}/blocks`).expect(200);
      expect(list.body).toHaveLength(1);

      await request(app.getHttpServer())
        .delete(`/room-blocks/${list.body[0].id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect((await request(app.getHttpServer()).get(`/rooms/${roomId}/blocks`).expect(200)).body).toHaveLength(0);
    });

    it('filter rentang tanggal', async () => {
      await postBlock({ ...block, dateFrom: addDaysJakarta(5), dateTo: addDaysJakarta(6) }).expect(201);
      const before = await request(app.getHttpServer())
        .get(`/rooms/${roomId}/blocks?from=${tomorrow}&to=${addDaysJakarta(3)}`)
        .expect(200);
      expect(before.body).toHaveLength(0);
    });

    it('ruangan tidak ada: 404; hapus blokir yang tidak ada: 404; peminjam menghapus: 403', async () => {
      await request(app.getHttpServer()).get('/rooms/00000000-0000-4000-8000-000000000000/blocks').expect(404);
      await request(app.getHttpServer())
        .delete('/room-blocks/00000000-0000-4000-8000-000000000000')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
      await request(app.getHttpServer())
        .delete('/room-blocks/00000000-0000-4000-8000-000000000000')
        .set('Authorization', `Bearer ${budiToken}`)
        .expect(403);
    });
  });
});
