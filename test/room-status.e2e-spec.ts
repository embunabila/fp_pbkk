import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDaysJakarta, toDbDate } from '../src/common/time';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, createUser, FakeClock, resetDb } from './utils';

// "Now" is frozen with FakeClock: tomorrow (real date) at 10:00 unless a test changes it.
describe('Status ruangan sekarang dan jadwal (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userId: string;
  const today = addDaysJakarta(1);
  const clock = new FakeClock(today, '10:00');

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp(clock));
  });

  beforeEach(async () => {
    await resetDb(prisma);
    clock.date = today;
    clock.time = '10:00';
    userId = (
      await createUser(prisma, { email: 'budi@test.id', name: 'Budi Rahasia', phone: '081234567890' })
    ).id;
  });

  afterAll(async () => {
    await resetDb(prisma);
    await app.close();
  });

  const room = (name: string, building = 'Gedung A', isActive = true) =>
    prisma.room.create({ data: { name, building, capacity: 30, facilities: ['AC'], isActive } });

  const booking = (
    roomId: string,
    startTime: string,
    endTime: string,
    status: 'PENDING' | 'APPROVED' = 'APPROVED',
    date = today,
  ) =>
    prisma.booking.create({
      data: {
        userId, roomId, activity: 'Rapat', organization: 'HMTC', participants: 10,
        date: toDbDate(date), startTime, endTime, letterPath: 'x.pdf', status,
      },
    });

  const block = (roomId: string, dateFrom: string, dateTo: string, startTime: string, endTime: string) =>
    prisma.roomBlock.create({
      data: {
        roomId, dateFrom: toDbDate(dateFrom), dateTo: toDbDate(dateTo),
        startTime, endTime, reason: 'Renovasi', createdById: userId,
      },
    });

  const statusNow = async (query = '') => {
    const res = await request(app.getHttpServer()).get(`/rooms/status-now${query}`).expect(200);
    return res.body as { name: string; status: Record<string, string> }[];
  };
  const statusOf = async (name: string) => (await statusNow()).find((r) => r.name === name)!.status;

  describe('GET /rooms/status-now', () => {
    it('kosong: sampai booking berikutnya, atau sampai 21:00', async () => {
      const r = await room('Ada Jadwal Siang');
      await room('Kosong Seharian');
      await booking(r.id, '13:00', '15:00');

      expect(await statusOf('Ada Jadwal Siang')).toEqual({ state: 'FREE', until: '13:00' });
      expect(await statusOf('Kosong Seharian')).toEqual({ state: 'FREE', until: '21:00' });
    });

    it('dipakai: label kegiatan, dan booking yang bersambung dihitung sampai yang terakhir', async () => {
      const r = await room('Ruang Rapat');
      await booking(r.id, '09:00', '11:00');
      await booking(r.id, '11:00', '12:00');

      expect(await statusOf('Ruang Rapat')).toEqual({ state: 'IN_USE', until: '12:00', label: 'Rapat · HMTC' });
    });

    it('booking yang baru selesai tepat sekarang tidak dihitung dipakai', async () => {
      const r = await room('Ruang Rapat');
      await booking(r.id, '08:00', '10:00');
      expect(await statusOf('Ruang Rapat')).toEqual({ state: 'FREE', until: '21:00' });
    });

    it('diblokir: alasan blokir dan sampai kapan', async () => {
      const r = await room('Aula');
      await block(r.id, today, addDaysJakarta(3), '08:00', '12:00');

      expect(await statusOf('Aula')).toEqual({ state: 'BLOCKED', until: '12:00', label: 'Renovasi' });
    });

    it('PENDING tidak membuat ruangan dipakai', async () => {
      const r = await room('Ruang Rapat');
      await booking(r.id, '09:00', '11:00', 'PENDING');
      expect(await statusOf('Ruang Rapat')).toEqual({ state: 'FREE', until: '21:00' });
    });

    it('di luar jam 07:00–21:00: tutup', async () => {
      await room('Ruang Rapat');
      clock.time = '21:30';
      expect(await statusOf('Ruang Rapat')).toEqual({ state: 'CLOSED' });
      clock.time = '06:59';
      expect(await statusOf('Ruang Rapat')).toEqual({ state: 'CLOSED' });
    });

    it('ruangan nonaktif tidak muncul, filter gedung', async () => {
      await room('Di A', 'Gedung A');
      await room('Di B', 'Gedung B');
      await room('Nonaktif', 'Gedung A', false);

      expect((await statusNow()).map((r) => r.name)).toEqual(['Di A', 'Di B']);
      expect((await statusNow('?building=gedung b')).map((r) => r.name)).toEqual(['Di B']);
    });
  });

  describe('GET /rooms/:id/schedule', () => {
    const schedule = (id: string, query = '') => request(app.getHttpServer()).get(`/rooms/${id}/schedule${query}`);

    it('7 hari mulai hari ini: booking APPROVED dan blokir, tanpa PENDING', async () => {
      const r = await room('Ruang Rapat');
      await booking(r.id, '13:00', '15:00');
      await booking(r.id, '08:00', '09:00', 'PENDING');
      await booking(r.id, '10:00', '12:00', 'APPROVED', addDaysJakarta(2));
      await block(r.id, addDaysJakarta(3), addDaysJakarta(4), '07:00', '21:00');

      const res = await schedule(r.id).expect(200);

      expect(res.body.room).toMatchObject({ name: 'Ruang Rapat', capacity: 30 });
      expect(res.body.status).toEqual({ state: 'FREE', until: '13:00' });
      expect(res.body.schedule).toHaveLength(7);
      expect(res.body.schedule[0]).toEqual({
        date: today,
        items: [{ kind: 'BOOKED', startTime: '13:00', endTime: '15:00', label: 'Rapat · HMTC' }],
      });
      expect(res.body.schedule[1].items).toEqual([
        { kind: 'BOOKED', startTime: '10:00', endTime: '12:00', label: 'Rapat · HMTC' },
      ]);
      expect(res.body.schedule[2].items[0]).toMatchObject({ kind: 'BLOCKED', label: 'Renovasi' });
      expect(res.body.schedule[3].items[0]).toMatchObject({ kind: 'BLOCKED', label: 'Renovasi' });
      expect(res.body.schedule[4].items).toEqual([]);
    });

    it('data pribadi peminjam tidak ikut terkirim', async () => {
      const r = await room('Ruang Rapat');
      await booking(r.id, '13:00', '15:00');

      const text = (await schedule(r.id).expect(200)).text;
      expect(text).not.toContain('budi@test.id');
      expect(text).not.toContain('081234567890');
      expect(text).not.toContain('Budi Rahasia');
    });

    it('?days=3 mengatur panjang jadwal', async () => {
      const r = await room('Ruang Rapat');
      const res = await schedule(r.id, '?days=3').expect(200);
      expect(res.body.schedule.map((d: { date: string }) => d.date)).toEqual([today, addDaysJakarta(2), addDaysJakarta(3)]);
    });

    it('ruangan nonaktif tetap bisa dilihat, statusnya INACTIVE', async () => {
      const r = await room('Lama', 'Gedung A', false);
      const res = await schedule(r.id).expect(200);
      expect(res.body.status).toEqual({ state: 'INACTIVE' });
    });

    it('days di luar 1–14 atau id bukan UUID: 400, ruangan tidak ada: 404', async () => {
      const r = await room('Ruang Rapat');
      await schedule(r.id, '?days=15').expect(400);
      await schedule(r.id, '?days=0').expect(400);
      await schedule('bukan-uuid').expect(400);
      await schedule('00000000-0000-4000-8000-000000000000').expect(404);
    });
  });
});
