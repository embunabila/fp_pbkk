import { INestApplication } from '@nestjs/common';
import * as http from 'http';
import type { AddressInfo } from 'net';
import type { Subscription } from 'rxjs';
import request from 'supertest';
import { addDaysJakarta } from '../src/common/time';
import { type ChangeEvent, EventsService } from '../src/events/events.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { cleanUploads, createTestApp, createUser, loginAs, pdfBuffer, resetDb } from './utils';

// Live updates: every change emits one event after it is saved, and GET /events streams them (SSE).
describe('Update real-time / Server-Sent Events (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let events: EventsService;
  let subscription: Subscription;
  let received: ChangeEvent[] = [];
  let adminToken: string;
  let budiToken: string;
  let roomId: string;
  const tomorrow = addDaysJakarta(1);

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    events = app.get(EventsService);
    subscription = events.changes$.subscribe((e) => received.push(e));
  });

  beforeEach(async () => {
    await resetDb(prisma);
    await createUser(prisma, { email: 'admin@test.id', role: 'ADMIN' });
    await createUser(prisma, { email: 'budi@test.id', name: 'Budi Rahasia' });
    adminToken = (await loginAs(app, 'admin@test.id')).accessToken;
    budiToken = (await loginAs(app, 'budi@test.id')).accessToken;
    roomId = (await prisma.room.create({ data: { name: 'Aula Tesla', building: 'Gedung B', capacity: 40 } })).id;
    received = [];
  });

  afterAll(async () => {
    subscription.unsubscribe();
    await resetDb(prisma);
    await cleanUploads();
    await app.close();
  });

  const server = () => app.getHttpServer();
  const asAdmin = (req: request.Test) => req.set('Authorization', `Bearer ${adminToken}`);

  const submit = async () => {
    const fields = {
      roomId, activity: 'Rapat Kerja Rahasia', organization: 'HMTC', participants: '10',
      date: tomorrow, startTime: '10:00', endTime: '12:00',
    };
    let req = request(server()).post('/bookings').set('Authorization', `Bearer ${budiToken}`);
    for (const [key, value] of Object.entries(fields)) req = req.field(key, value);
    const res = await req.attach('letter', pdfBuffer, { filename: 'surat.pdf', contentType: 'application/pdf' }).expect(201);
    return res.body.id as string;
  };

  describe('setiap perubahan mengirim satu event, setelah tersimpan', () => {
    it('pengajuan baru: submitted, belum mengubah jadwal publik', async () => {
      await submit();
      expect(received).toEqual([{ action: 'submitted', roomId, date: tomorrow, schedule: false }]);
    });

    it('approve: approved, jadwal publik berubah', async () => {
      const id = await submit();
      received = [];
      await asAdmin(request(server()).patch(`/bookings/${id}/approve`)).expect(200);
      expect(received).toEqual([{ action: 'approved', roomId, date: tomorrow, schedule: true }]);
    });

    it('reject: rejected, jadwal publik tidak berubah', async () => {
      const id = await submit();
      received = [];
      await asAdmin(request(server()).patch(`/bookings/${id}/reject`)).send({ reason: 'Surat kurang' }).expect(200);
      expect(received).toEqual([{ action: 'rejected', roomId, date: tomorrow, schedule: false }]);
    });

    it('batal: jadwal publik berubah hanya kalau booking-nya sudah disetujui', async () => {
      const pending = await submit();
      received = [];
      await request(server())
        .patch(`/bookings/${pending}/cancel`)
        .set('Authorization', `Bearer ${budiToken}`)
        .send({ reason: 'Diundur' })
        .expect(200);
      expect(received).toEqual([{ action: 'cancelled', roomId, date: tomorrow, schedule: false }]);

      const approved = await submit();
      await asAdmin(request(server()).patch(`/bookings/${approved}/approve`)).expect(200);
      received = [];
      await request(server())
        .patch(`/bookings/${approved}/cancel`)
        .set('Authorization', `Bearer ${budiToken}`)
        .send({ reason: 'Diundur' })
        .expect(200);
      expect(received).toEqual([{ action: 'cancelled', roomId, date: tomorrow, schedule: true }]);
    });

    it('blokir dan hapus blokir: membawa rentang tanggal', async () => {
      const dayAfter = addDaysJakarta(2);
      const res = await asAdmin(request(server()).post(`/rooms/${roomId}/blocks`))
        .send({ dateFrom: tomorrow, dateTo: dayAfter, allDay: true, reason: 'Renovasi' })
        .expect(201);
      await asAdmin(request(server()).delete(`/room-blocks/${res.body.block.id}`)).expect(200);

      expect(received).toEqual([
        { action: 'blocked', roomId, date: tomorrow, dateTo: dayAfter, schedule: true },
        { action: 'unblocked', roomId, date: tomorrow, dateTo: dayAfter, schedule: true },
      ]);
    });

    it('nonaktifkan, aktifkan, dan ubah ruangan: room-updated', async () => {
      await asAdmin(request(server()).post(`/rooms/${roomId}/deactivate`)).send({ reason: 'Renovasi' }).expect(200);
      await asAdmin(request(server()).post(`/rooms/${roomId}/activate`)).expect(200);
      await asAdmin(request(server()).patch(`/rooms/${roomId}`)).field('capacity', '50').expect(200);

      expect(received).toEqual(Array(3).fill({ action: 'room-updated', roomId, schedule: true }));
    });

    it('request yang gagal tidak mengirim event', async () => {
      await request(server()).post('/bookings').set('Authorization', `Bearer ${budiToken}`).field('roomId', roomId).expect(400);
      await asAdmin(request(server()).post(`/rooms/${roomId}/blocks`)).send({ reason: '' }).expect(400);
      expect(received).toEqual([]);
    });

    it('event tidak membawa data pribadi atau isi pengajuan', async () => {
      const id = await submit();
      await asAdmin(request(server()).patch(`/bookings/${id}/approve`)).expect(200);

      const text = JSON.stringify(received);
      expect(text).not.toContain('budi@test.id');
      expect(text).not.toContain('Budi Rahasia');
      expect(text).not.toContain('Rapat Kerja Rahasia');
    });
  });

  it('GET /events: text/event-stream, event "change" sampai ke browser', async () => {
    await app.listen(0);
    const { port } = app.getHttpServer().address() as AddressInfo;

    let req!: http.ClientRequest;
    const firstChange = new Promise<{ contentType?: string; body: string }>((resolve, reject) => {
      req = http.get(`http://127.0.0.1:${port}/events`, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          body += chunk;
          if (body.includes('\n\n') && body.includes('event: change')) {
            resolve({ contentType: res.headers['content-type'], body });
          }
        });
      });
      req.on('error', reject);
    });

    // Give the connection a moment to subscribe, then publish one change.
    await new Promise((r) => setTimeout(r, 200));
    events.emit({ action: 'approved', roomId, date: tomorrow, schedule: true });

    const { contentType, body } = await firstChange;
    req.destroy();

    expect(contentType).toContain('text/event-stream');
    const dataLine = body.split('\n').find((line) => line.startsWith('data: '))!;
    expect(JSON.parse(dataLine.slice('data: '.length))).toEqual({ action: 'approved', roomId, date: tomorrow, schedule: true });
  });
});
