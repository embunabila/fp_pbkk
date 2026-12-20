import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './utils';

describe('Pages (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['/', 'Kalender ruangan'],
    ['/cari', 'Cari ruangan'],
    ['/login', 'Masuk'],
    ['/register', 'Daftar'],
    ['/pengajuan/baru', 'Ajukan peminjaman'],
    ['/riwayat', 'Riwayat pengajuan'],
    ['/admin', 'Dashboard admin'],
    ['/admin/ruangan', 'Kelola ruangan'],
  ])('GET %s: 200 HTML', async (path, text) => {
    const res = await request(app.getHttpServer()).get(path).expect(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain(text);
  });

  it('static asset: 200', async () => {
    await request(app.getHttpServer()).get('/assets/js/api.js').expect(200);
  });
});