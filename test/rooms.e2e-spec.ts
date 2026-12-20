import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDaysJakarta, toDbDate } from '../src/common/time';
import { PrismaService } from '../src/prisma/prisma.service';
import { bigPng, cleanUploads, createTestApp, createUser, loginAs, mailMock, pngBuffer, resetDb } from './utils';

describe('Rooms (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let userToken: string;
  let userId: string;

  const createRoom = (
    data: Partial<{ name: string; building: string; capacity: number; facilities: string[]; isActive: boolean }> = {},
  ) =>
    prisma.room.create({
      data: { name: 'R101', building: 'Gedung A', capacity: 40, facilities: ['AC'], ...data },
    });

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  beforeEach(async () => {
    await resetDb(prisma);
    jest.clearAllMocks();
    await createUser(prisma, { email: 'admin@test.id', role: 'ADMIN' });
    userId = (await createUser(prisma, { email: 'budi@test.id' })).id;
    adminToken = (await loginAs(app, 'admin@test.id')).accessToken;
    userToken = (await loginAs(app, 'budi@test.id')).accessToken;
  });

  afterAll(async () => {
    await resetDb(prisma);
    await cleanUploads();
    await app.close();
  });

  describe('POST /rooms', () => {
    const post = (token?: string) => {
      const req = request(app.getHttpServer()).post('/rooms');
      return token ? req.set('Authorization', `Bearer ${token}`) : req;
    };

    it('admin tanpa foto: 201, fasilitas jadi array', async () => {
      const res = await post(adminToken)
        .field('name', 'Aula Tesla')
        .field('building', 'Gedung B')
        .field('capacity', '150')
        .field('facilities', 'Proyektor, AC, Sound')
        .expect(201);

      expect(res.body).toMatchObject({
        name: 'Aula Tesla',
        capacity: 150,
        facilities: ['Proyektor', 'AC', 'Sound'],
        isActive: true,
        photoPath: null,
      });
    });

    it('admin dengan foto PNG: 201 dan foto bisa dibuka publik', async () => {
      const res = await post(adminToken)
        .field('name', 'R102')
        .field('building', 'Gedung A')
        .field('capacity', '30')
        .attach('photo', pngBuffer, { filename: 'foto.png', contentType: 'image/png' })
        .expect(201);

      expect(res.body.photoPath).toMatch(/^\/uploads\/rooms\/.+\.png$/);
      await request(app.getHttpServer()).get(res.body.photoPath).expect(200);
    });

    it('foto yang tidak ada atau nama file aneh: 404', async () => {
      await request(app.getHttpServer())
        .get('/uploads/rooms/00000000-0000-4000-8000-000000000000.png')
        .expect(404);
      await request(app.getHttpServer()).get('/uploads/rooms/..%2F..%2F.env').expect(404);
    });

    it('peminjam: 403', async () => {
      await post(userToken).field('name', 'X').field('building', 'A').field('capacity', '10').expect(403);
    });

    it('tanpa token: 401', async () => {
      await post().field('name', 'X').field('building', 'A').field('capacity', '10').expect(401);
    });

    it('foto bukan gambar: 400', async () => {
      await post(adminToken)
        .field('name', 'X')
        .field('building', 'A')
        .field('capacity', '10')
        .attach('photo', Buffer.from('teks'), { filename: 'a.txt', contentType: 'text/plain' })
        .expect(400);
    });

    it('PNG palsu (mimetype benar, isi bukan PNG): 400', async () => {
      await post(adminToken)
        .field('name', 'X')
        .field('building', 'A')
        .field('capacity', '10')
        .attach('photo', Buffer.from('bukan gambar'), { filename: 'palsu.png', contentType: 'image/png' })
        .expect(400);
    });

    it('foto lebih dari 2 MB: 413', async () => {
      await post(adminToken)
        .field('name', 'X')
        .field('building', 'A')
        .field('capacity', '10')
        .attach('photo', bigPng, { filename: 'besar.png', contentType: 'image/png' })
        .expect(413);
    });

    it('kapasitas bukan angka: 400', async () => {
      await post(adminToken).field('name', 'X').field('building', 'A').field('capacity', 'banyak').expect(400);
    });
  });

  describe('GET /rooms', () => {
    beforeEach(async () => {
      await createRoom({ name: 'Ruang Sidang 1.2.1', building: 'Gedung A', capacity: 30, facilities: ['Proyektor', 'AC'] });
      await createRoom({ name: 'Aula Tesla', building: 'Gedung B', capacity: 150, facilities: ['Proyektor', 'AC', 'Sound'] });
      await createRoom({ name: 'Ruang Rapat', building: 'Gedung A', capacity: 20, facilities: ['AC'] });
      await createRoom({ name: 'Ruang Lama', building: 'Gedung A', capacity: 50, isActive: false });
    });

    const list = (query = '') => request(app.getHttpServer()).get(`/rooms${query}`).expect(200);

    it('tanpa filter: hanya ruangan aktif', async () => {
      const res = await list();
      expect(res.body.total).toBe(3);
      expect(res.body.data.map((r: { name: string }) => r.name)).not.toContain('Ruang Lama');
    });

    it('includeInactive=true: ruangan nonaktif ikut tampil', async () => {
      expect((await list('?includeInactive=true')).body.total).toBe(4);
    });

    it('filter gedung, kapasitas minimal, fasilitas, search', async () => {
      expect((await list('?building=gedung%20a')).body.total).toBe(2);
      expect((await list('?minCapacity=100')).body.total).toBe(1);
      expect((await list('?facility=Sound')).body.data[0].name).toBe('Aula Tesla');
      expect((await list('?search=sidang')).body.total).toBe(1);
    });

    it('pagination: limit dan total', async () => {
      const res = await list('?page=2&limit=2');
      expect(res.body).toMatchObject({ total: 3, page: 2, limit: 2 });
      expect(res.body.data).toHaveLength(1);
    });

    it('limit lebih dari 50: 400', async () => {
      await request(app.getHttpServer()).get('/rooms?limit=100').expect(400);
    });
  });

  describe('GET /rooms/:id', () => {
    it('ada: 200', async () => {
      const room = await createRoom();
      const res = await request(app.getHttpServer()).get(`/rooms/${room.id}`).expect(200);
      expect(res.body.name).toBe('R101');
    });

    it('tidak ada: 404', async () => {
      await request(app.getHttpServer()).get('/rooms/00000000-0000-4000-8000-000000000000').expect(404);
    });

    it('id bukan UUID: 400', async () => {
      await request(app.getHttpServer()).get('/rooms/abc').expect(400);
    });
  });

  describe('PATCH /rooms/:id', () => {
    it('admin ubah kapasitas: 200', async () => {
      const room = await createRoom();
      const res = await request(app.getHttpServer())
        .patch(`/rooms/${room.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .field('capacity', '60')
        .expect(200);
      expect(res.body).toMatchObject({ capacity: 60, isActive: true });
    });

    it('isActive tidak bisa diubah lewat PATCH (harus lewat konfirmasi): 400', async () => {
      const room = await createRoom();
      await request(app.getHttpServer())
        .patch(`/rooms/${room.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .field('isActive', 'false')
        .expect(400);
      expect((await prisma.room.findUniqueOrThrow({ where: { id: room.id } })).isActive).toBe(true);
    });

    it('admin ganti foto: 200', async () => {
      const room = await createRoom();
      const res = await request(app.getHttpServer())
        .patch(`/rooms/${room.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .attach('photo', pngBuffer, { filename: 'baru.png', contentType: 'image/png' })
        .expect(200);
      expect(res.body.photoPath).toMatch(/\.png$/);
    });

    it('peminjam: 403', async () => {
      const room = await createRoom();
      await request(app.getHttpServer())
        .patch(`/rooms/${room.id}`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ capacity: 60 })
        .expect(403);
    });

    it('tidak ada: 404', async () => {
      await request(app.getHttpServer())
        .patch('/rooms/00000000-0000-4000-8000-000000000000')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ capacity: 60 })
        .expect(404);
    });
  });

  describe('POST /rooms/:id/deactivate dan /activate', () => {
    const deactivate = (id: string, body: Record<string, unknown>, token = adminToken) =>
      request(app.getHttpServer())
        .post(`/rooms/${id}/deactivate`)
        .set('Authorization', `Bearer ${token}`)
        .send(body);

    const addBooking = (roomId: string, date: string, status: 'PENDING' | 'APPROVED' | 'CANCELLED') =>
      prisma.booking.create({
        data: {
          userId, roomId, activity: 'Rapat', organization: 'HMTC', participants: 10,
          date: toDbDate(date), startTime: '10:00', endTime: '12:00', letterPath: 'x.pdf', status,
        },
      });

    const reason = { reason: 'Dipakai gudang sementara' };

    it('tanpa pengajuan mendatang: 200, langsung nonaktif tanpa email', async () => {
      const room = await createRoom();
      await addBooking(room.id, addDaysJakarta(-2), 'APPROVED'); // past, not affected

      const res = await deactivate(room.id, reason).expect(200);

      expect(res.body).toMatchObject({ room: { isActive: false }, cancelled: 0, rejected: 0 });
      expect(mailMock.sendRoomUnavailable).not.toHaveBeenCalled();
    });

    it('ada pengajuan mendatang tanpa confirm: 409 + affected, tidak ada yang berubah', async () => {
      const room = await createRoom();
      const approved = await addBooking(room.id, addDaysJakarta(1), 'APPROVED');
      const pending = await addBooking(room.id, addDaysJakarta(2), 'PENDING');
      await addBooking(room.id, addDaysJakarta(3), 'CANCELLED'); // already cancelled, not affected
      await addBooking(room.id, addDaysJakarta(-1), 'PENDING'); // past, not affected

      const res = await deactivate(room.id, reason).expect(409);

      expect(res.body.affected.map((b: { id: string }) => b.id)).toEqual([approved.id, pending.id]);
      expect((await prisma.room.findUniqueOrThrow({ where: { id: room.id } })).isActive).toBe(true);
      expect(await prisma.booking.count({ where: { status: 'APPROVED' } })).toBe(1);
      expect(await prisma.bookingEvent.count()).toBe(0);
    });

    it('confirm dengan expectedIds yang cocok: 200, booking dilepas, riwayat ditulis, email terkirim', async () => {
      const room = await createRoom();
      const approved = await addBooking(room.id, addDaysJakarta(1), 'APPROVED');
      const pending = await addBooking(room.id, addDaysJakarta(2), 'PENDING');
      const first = await deactivate(room.id, reason).expect(409);
      const expectedIds = first.body.affected.map((b: { id: string }) => b.id);

      const res = await deactivate(room.id, { ...reason, confirm: true, expectedIds }).expect(200);

      const note = 'Ruangan dinonaktifkan: Dipakai gudang sementara';
      expect(res.body).toMatchObject({ room: { isActive: false }, cancelled: 1, rejected: 1 });
      expect(await prisma.booking.findUniqueOrThrow({ where: { id: approved.id } }))
        .toMatchObject({ status: 'CANCELLED', cancelReason: note });
      expect(await prisma.booking.findUniqueOrThrow({ where: { id: pending.id } }))
        .toMatchObject({ status: 'REJECTED', rejectReason: note });
      const events = await prisma.bookingEvent.findMany();
      expect(events.map((e) => e.type).sort()).toEqual(['CANCELLED', 'REJECTED']);
      expect(events.every((e) => e.note === note)).toBe(true);
      expect(mailMock.sendRoomUnavailable).toHaveBeenCalledTimes(2);
      expect(mailMock.sendRoomUnavailable).toHaveBeenCalledWith(expect.anything(), 'DEACTIVATED');
    });

    it('expectedIds tidak cocok karena ada pengajuan baru: 409, ruangan tetap aktif', async () => {
      const room = await createRoom();
      await addBooking(room.id, addDaysJakarta(1), 'APPROVED');
      const first = await deactivate(room.id, reason).expect(409);
      const oldIds = first.body.affected.map((b: { id: string }) => b.id);
      await addBooking(room.id, addDaysJakarta(2), 'PENDING'); // arrives between the two steps

      const res = await deactivate(room.id, { ...reason, confirm: true, expectedIds: oldIds }).expect(409);

      expect(res.body.affected).toHaveLength(2);
      expect((await prisma.room.findUniqueOrThrow({ where: { id: room.id } })).isActive).toBe(true);
    });

    it.each([
      ['tanpa alasan', {}],
      ['alasan berisi spasi saja', { reason: '   ' }],
      ['confirm tanpa expectedIds', { ...reason, confirm: true }],
    ])('%s: 400', async (_label, body) => {
      const room = await createRoom();
      await deactivate(room.id, body).expect(400);
    });

    it('ruangan yang sudah nonaktif: 400', async () => {
      const room = await createRoom({ isActive: false });
      await deactivate(room.id, reason).expect(400);
    });

    it('peminjam: 403, tanpa token: 401, ruangan tidak ada: 404', async () => {
      const room = await createRoom();
      await deactivate(room.id, reason, userToken).expect(403);
      await request(app.getHttpServer()).post(`/rooms/${room.id}/deactivate`).send(reason).expect(401);
      await deactivate('00000000-0000-4000-8000-000000000000', reason).expect(404);
    });

    it('aktifkan lagi: 200', async () => {
      const room = await createRoom({ isActive: false });
      const res = await request(app.getHttpServer())
        .post(`/rooms/${room.id}/activate`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(res.body.isActive).toBe(true);
    });

    it('aktifkan: peminjam 403', async () => {
      const room = await createRoom({ isActive: false });
      await request(app.getHttpServer())
        .post(`/rooms/${room.id}/activate`)
        .set('Authorization', `Bearer ${userToken}`)
        .expect(403);
    });
  });

  describe('DELETE /rooms/:id', () => {
    const del = (id: string) =>
      request(app.getHttpServer()).delete(`/rooms/${id}`).set('Authorization', `Bearer ${adminToken}`);

    const addBooking = (roomId: string, date: string, status: 'PENDING' | 'APPROVED' | 'CANCELLED') =>
      prisma.booking.create({
        data: {
          userId,
          roomId,
          activity: 'Rapat',
          organization: 'HMTC',
          participants: 10,
          date: toDbDate(date),
          startTime: '10:00',
          endTime: '12:00',
          letterPath: 'x.pdf',
          status,
        },
      });

    it('tanpa booking: 200', async () => {
      const room = await createRoom();
      await del(room.id).expect(200);
      expect(await prisma.room.count()).toBe(0);
    });

    it('punya booking mendatang: 409', async () => {
      const room = await createRoom();
      await addBooking(room.id, addDaysJakarta(1), 'APPROVED');
      await del(room.id).expect(409);
    });

    it('punya riwayat booking lama: 409', async () => {
      const room = await createRoom();
      await addBooking(room.id, addDaysJakarta(-3), 'APPROVED');
      await del(room.id).expect(409);
    });

    it('tidak ada: 404', async () => {
      await del('00000000-0000-4000-8000-000000000000').expect(404);
    });
  });
});