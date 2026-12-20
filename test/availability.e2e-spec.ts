import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDaysJakarta, toDbDate } from '../src/common/time';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, createUser, resetDb } from './utils';

describe('Cari ruangan (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userId: string;
  const tomorrow = addDaysJakarta(1);

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  beforeEach(async () => {
    await resetDb(prisma);
    userId = (await createUser(prisma, { email: 'admin@test.id', role: 'ADMIN' })).id;
  });

  afterAll(async () => {
    await resetDb(prisma);
    await app.close();
  });

  const room = (name: string, capacity: number, facilities: string[] = [], building = 'Gedung A', isActive = true) =>
    prisma.room.create({ data: { name, building, capacity, facilities, isActive } });

  const booking = (roomId: string, status: 'PENDING' | 'APPROVED', startTime: string, endTime: string) =>
    prisma.booking.create({
      data: {
        userId, roomId, activity: 'Kegiatan Lain', organization: 'BEM', participants: 10,
        date: toDbDate(tomorrow), startTime, endTime, letterPath: 'x.pdf', status,
      },
    });

  // GET /rooms/available. `over` menimpa query default.
  const search = (over: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .get('/rooms/available')
      .query({ date: tomorrow, startTime: '10:00', endTime: '12:00', participants: '20', ...over });

  const names = (body: { name: string }[]) => body.map((r) => r.name);

  it('publik, dan "available" tidak dianggap id ruangan', async () => {
    await room('Ruang Rapat', 25);
    const res = await search().expect(200);
    expect(names(res.body)).toEqual(['Ruang Rapat']);
  });

  it('urut dari sisa kursi paling sedikit, yang kapasitasnya kurang tidak muncul', async () => {
    await room('Aula', 150);
    await room('Ruang Rapat', 25);
    await room('Kelas', 40);
    await room('Ruang Kecil', 10);

    const res = await search().expect(200);
    expect(names(res.body)).toEqual(['Ruang Rapat', 'Kelas', 'Aula']);
    expect(res.body[0]).toMatchObject({ capacity: 25, spareSeats: 5, pendingCount: 0 });
  });

  it('ruangan nonaktif tidak muncul', async () => {
    await room('Ruang Rapat', 25, [], 'Gedung A', false);
    const res = await search().expect(200);
    expect(res.body).toEqual([]);
  });

  it('harus punya semua fasilitas yang diminta, tanpa beda huruf besar-kecil', async () => {
    await room('Lengkap', 30, ['AC', 'Proyektor']);
    await room('Hanya AC', 30, ['AC']);

    const res = await search({ facilities: 'ac,PROYEKTOR' }).expect(200);
    expect(names(res.body)).toEqual(['Lengkap']);
  });

  it('filter gedung', async () => {
    await room('Di A', 30, [], 'Gedung A');
    await room('Di B', 30, [], 'Gedung B');

    const res = await search({ building: 'gedung b' }).expect(200);
    expect(names(res.body)).toEqual(['Di B']);
  });

  it('yang sudah terisi (APPROVED) tidak muncul, batas tepat tetap muncul', async () => {
    const full = await room('Terisi', 30);
    const edge = await room('Batas Tepat', 30);
    await booking(full.id, 'APPROVED', '11:00', '13:00');
    await booking(edge.id, 'APPROVED', '12:00', '14:00');

    const res = await search().expect(200);
    expect(names(res.body)).toEqual(['Batas Tepat']);
  });

  it('yang diblokir tidak muncul', async () => {
    const blocked = await room('Diblokir', 30);
    await room('Bebas', 30);
    await prisma.roomBlock.create({
      data: {
        roomId: blocked.id, dateFrom: toDbDate(tomorrow), dateTo: toDbDate(tomorrow),
        startTime: '07:00', endTime: '21:00', reason: 'Renovasi', createdById: userId,
      },
    });

    const res = await search().expect(200);
    expect(names(res.body)).toEqual(['Bebas']);
  });

  it('PENDING tidak menghalangi, tapi dihitung di pendingCount', async () => {
    const r = await room('Ruang Rapat', 25);
    await booking(r.id, 'PENDING', '09:00', '11:00');
    await booking(r.id, 'PENDING', '13:00', '14:00');

    const res = await search().expect(200);
    expect(res.body[0]).toMatchObject({ name: 'Ruang Rapat', pendingCount: 1 });
  });

  it.each([
    ['tanpa participants', { participants: '' }],
    ['tanggal salah format', { date: '21-12-2026' }],
    ['jam selesai sebelum jam mulai', { startTime: '12:00', endTime: '10:00' }],
    ['di luar jam operasional', { startTime: '06:00', endTime: '08:00' }],
    ['tanggal sudah lewat', { date: addDaysJakarta(-1) }],
  ])('%s: 400', async (_label, over) => {
    await search(over).expect(400);
  });
});
