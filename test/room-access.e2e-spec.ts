import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDaysJakarta, toDbDate } from '../src/common/time';
import { PrismaService } from '../src/prisma/prisma.service';
import { cleanUploads, createTestApp, createUser, loginAs, pdfBuffer, resetDb } from './utils';

// Booking rule per user category, e.g. "Ruang Rapat Dekanat only for Dosen and Tendik".
describe('Aturan peminjaman per kategori (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let budiToken: string; // Mahasiswa
  let sariToken: string; // Dosen
  let budiId: string;
  let dekanatId: string;
  let openRoomId: string;
  const tomorrow = addDaysJakarta(1);

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  beforeEach(async () => {
    await resetDb(prisma);
    await createUser(prisma, { email: 'admin@test.id', role: 'ADMIN', userType: 'TENDIK' });
    budiId = (await createUser(prisma, { email: 'budi@test.id', userType: 'MAHASISWA' })).id;
    await createUser(prisma, { email: 'sari@test.id', userType: 'DOSEN', idNumber: '198501012015042001' });
    adminToken = (await loginAs(app, 'admin@test.id')).accessToken;
    budiToken = (await loginAs(app, 'budi@test.id')).accessToken;
    sariToken = (await loginAs(app, 'sari@test.id')).accessToken;

    dekanatId = (
      await prisma.room.create({
        data: { name: 'Ruang Rapat Dekanat', building: 'Gedung A', capacity: 20, allowedUserTypes: ['DOSEN', 'TENDIK'] },
      })
    ).id;
    openRoomId = (await prisma.room.create({ data: { name: 'Ruang Sidang', building: 'Gedung A', capacity: 30 } })).id;
  });

  afterAll(async () => {
    await resetDb(prisma);
    await cleanUploads();
    await app.close();
  });

  const submit = (token: string, roomId: string, over: Record<string, string> = {}) => {
    const fields: Record<string, string> = {
      roomId, activity: 'Rapat', organization: 'HMTC', participants: '10',
      date: tomorrow, startTime: '10:00', endTime: '12:00', ...over,
    };
    let req = request(app.getHttpServer()).post('/bookings').set('Authorization', `Bearer ${token}`);
    for (const [key, value] of Object.entries(fields)) req = req.field(key, value);
    return req.attach('letter', pdfBuffer, { filename: 'surat.pdf', contentType: 'application/pdf' });
  };

  describe('POST /bookings', () => {
    it('Mahasiswa ke ruangan khusus Dosen dan Tendik: 403 dengan pesan yang jelas', async () => {
      const res = await submit(budiToken, dekanatId).expect(403);
      expect(res.body.message).toBe('Ruangan ini khusus Dosen dan Tendik');
      expect(await prisma.booking.count()).toBe(0);
    });

    it('Dosen ke ruangan yang sama: 201', async () => {
      await submit(sariToken, dekanatId).expect(201);
    });

    it('admin tidak dibatasi aturan kategori: 201', async () => {
      await submit(adminToken, dekanatId).expect(201);
    });

    it('ruangan tanpa aturan terbuka untuk semua kategori: 201', async () => {
      await submit(budiToken, openRoomId).expect(201);
    });

    it('saran ruangan saat bentrok hanya berisi ruangan yang boleh dipinjam pemohon', async () => {
      const busy = await prisma.room.create({ data: { name: 'Ruang Terisi', building: 'Gedung A', capacity: 30 } });
      await prisma.booking.create({
        data: {
          userId: budiId, roomId: busy.id, activity: 'Lain', organization: 'BEM', participants: 10,
          date: toDbDate(tomorrow), startTime: '09:00', endTime: '13:00', letterPath: 'x.pdf', status: 'APPROVED',
        },
      });

      const asStudent = await submit(budiToken, busy.id).expect(409);
      expect(asStudent.body.alternatives.rooms.map((r: { name: string }) => r.name)).toEqual(['Ruang Sidang']);

      const asLecturer = await submit(sariToken, busy.id).expect(409);
      expect(asLecturer.body.alternatives.rooms.map((r: { name: string }) => r.name).sort())
        .toEqual(['Ruang Rapat Dekanat', 'Ruang Sidang']);
    });
  });

  describe('PATCH /bookings/:id/approve', () => {
    it('aturan diubah setelah pengajuan masuk: approve ditolak 409', async () => {
      const created = await submit(budiToken, openRoomId).expect(201);
      await prisma.room.update({ where: { id: openRoomId }, data: { allowedUserTypes: ['DOSEN'] } });

      const res = await request(app.getHttpServer())
        .patch(`/bookings/${created.body.id}/approve`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(409);

      expect(res.body.message).toBe('Pemohon (Mahasiswa) tidak termasuk kategori yang diizinkan: Dosen');
      expect((await prisma.booking.findUniqueOrThrow({ where: { id: created.body.id } })).status).toBe('PENDING');
    });
  });

  describe('GET /rooms/available?userType=', () => {
    const search = (userType?: string) =>
      request(app.getHttpServer())
        .get('/rooms/available')
        .query({ date: tomorrow, startTime: '10:00', endTime: '12:00', participants: '5', ...(userType ? { userType } : {}) });

    it('Mahasiswa tidak melihat ruangan khusus; tanpa userType semua tampil', async () => {
      const student = await search('MAHASISWA').expect(200);
      expect(student.body.map((r: { name: string }) => r.name)).toEqual(['Ruang Sidang']);

      const everyone = await search().expect(200);
      expect(everyone.body.map((r: { name: string }) => r.name).sort()).toEqual(['Ruang Rapat Dekanat', 'Ruang Sidang']);
      expect(everyone.body.find((r: { name: string }) => r.name === 'Ruang Rapat Dekanat').allowedUserTypes)
        .toEqual(['DOSEN', 'TENDIK']);
    });

    it('userType tidak dikenal: 400', async () => {
      await search('ALUMNI').expect(400);
    });
  });

  describe('admin mengatur aturan lewat POST/PATCH /rooms', () => {
    it('membuat ruangan dengan aturan, lalu mengosongkannya kembali', async () => {
      const created = await request(app.getHttpServer())
        .post('/rooms')
        .set('Authorization', `Bearer ${adminToken}`)
        .field('name', 'Lab Riset')
        .field('building', 'Gedung C')
        .field('capacity', '15')
        .field('allowedUserTypes', 'DOSEN,TENDIK,DOSEN')
        .expect(201);
      expect(created.body.allowedUserTypes).toEqual(['DOSEN', 'TENDIK']);

      const cleared = await request(app.getHttpServer())
        .patch(`/rooms/${created.body.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .field('allowedUserTypes', '')
        .expect(200);
      expect(cleared.body.allowedUserTypes).toEqual([]);
    });

    it('kategori tidak dikenal: 400', async () => {
      await request(app.getHttpServer())
        .patch(`/rooms/${openRoomId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .field('allowedUserTypes', 'DOSEN,ALUMNI')
        .expect(400);
    });

    it('PATCH tanpa allowedUserTypes tidak mengubah aturan yang ada', async () => {
      await request(app.getHttpServer())
        .patch(`/rooms/${dekanatId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .field('capacity', '25')
        .expect(200);
      expect((await prisma.room.findUniqueOrThrow({ where: { id: dekanatId } })).allowedUserTypes).toEqual(['DOSEN', 'TENDIK']);
    });
  });

  it('beranda dan halaman ruangan membawa allowedUserTypes untuk label "Khusus ..."', async () => {
    const now = await request(app.getHttpServer()).get('/rooms/status-now').expect(200);
    expect(now.body.find((r: { name: string }) => r.name === 'Ruang Rapat Dekanat').allowedUserTypes).toEqual(['DOSEN', 'TENDIK']);

    const page = await request(app.getHttpServer()).get(`/rooms/${dekanatId}/schedule`).expect(200);
    expect(page.body.room.allowedUserTypes).toEqual(['DOSEN', 'TENDIK']);
  });
});
