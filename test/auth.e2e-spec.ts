import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, createUser, getRefreshCookie, getSetCookies, loginAs, resetDb } from './utils';

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const valid = {
    name: 'Budi',
    email: 'budi@test.id',
    password: 'rahasia123',
    userType: 'MAHASISWA',
    idNumber: '5025221001',
  };

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  beforeEach(async () => {
    await resetDb(prisma);
  });

  afterAll(async () => {
    await resetDb(prisma);
    await app.close();
  });

  describe('POST /auth/register', () => {
    it('sukses: 201, role PEMINJAM, tanpa hash di response', async () => {
      const res = await request(app.getHttpServer()).post('/auth/register').send(valid).expect(201);

      expect(res.body).toMatchObject({
        email: valid.email,
        role: 'PEMINJAM',
        userType: 'MAHASISWA',
        idNumber: '5025221001',
      });
      expect(res.body).not.toHaveProperty('passwordHash');
      expect(res.body).not.toHaveProperty('refreshTokenHash');
    });

    it('email sudah dipakai: 409', async () => {
      await request(app.getHttpServer()).post('/auth/register').send(valid).expect(201);
      await request(app.getHttpServer()).post('/auth/register').send(valid).expect(409);
    });

    it('password kurang dari 8 karakter: 400', async () => {
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ ...valid, password: 'pendek' })
        .expect(400);
    });

    it('tanpa kategori atau nomor identitas: 400', async () => {
      const { userType: _t, ...noType } = valid;
      const { idNumber: _n, ...noId } = valid;
      await request(app.getHttpServer()).post('/auth/register').send(noType).expect(400);
      await request(app.getHttpServer()).post('/auth/register').send(noId).expect(400);
    });

    it('dosen dengan NIP 18 digit dan tendik dengan NPP 9 digit: 201', async () => {
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ ...valid, email: 'dosen@test.id', userType: 'DOSEN', idNumber: '198001012010011001' })
        .expect(201);
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ ...valid, email: 'tendik@test.id', userType: 'TENDIK', idNumber: '123456789' })
        .expect(201);
    });

    it('NRP bukan 10 digit, nomor berisi huruf, kategori tidak dikenal: 400', async () => {
      const cases = [
        { userType: 'MAHASISWA', idNumber: '502522100' },
        { userType: 'MAHASISWA', idNumber: '50252210012' },
        { userType: 'DOSEN', idNumber: '1980ABC1' },
        { userType: 'DOSEN', idNumber: '1234567' },
        { userType: 'ALUMNI', idNumber: '5025221001' },
      ];
      for (const c of cases) {
        await request(app.getHttpServer())
          .post('/auth/register')
          .send({ ...valid, ...c })
          .expect(400);
      }
      expect(await prisma.user.count()).toBe(0);
    });

    it('nomor identitas sudah dipakai: 409', async () => {
      await request(app.getHttpServer()).post('/auth/register').send(valid).expect(201);
      const res = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ ...valid, email: 'lain@test.id' })
        .expect(409);
      expect(res.body.message).toBe('Nomor identitas sudah terdaftar');
    });

    it('field organization tidak lagi diterima saat register: 400', async () => {
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ ...valid, organization: 'HMTC' })
        .expect(400);
    });

    it('email tidak valid: 400', async () => {
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ ...valid, email: 'bukan-email' })
        .expect(400);
    });

    it('menyisipkan role ADMIN: 400 dan user tidak dibuat', async () => {
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ ...valid, role: 'ADMIN' })
        .expect(400);
      expect(await prisma.user.count()).toBe(0);
    });
  });

  describe('POST /auth/login', () => {
    beforeEach(async () => {
      await createUser(prisma, { email: valid.email, password: valid.password });
    });

    it('sukses: 200, accessToken di body, refresh token di cookie httpOnly', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: valid.email, password: valid.password })
        .expect(200);

      expect(res.body.accessToken).toEqual(expect.any(String));
      expect(res.body).not.toHaveProperty('refreshToken');

      const cookie = getSetCookies(res).find((c) => c.startsWith('refresh_token='));
      expect(cookie).toBeDefined();
      expect(cookie).toContain('HttpOnly');
    });

    it('password salah: 401', async () => {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: valid.email, password: 'salahsalah' })
        .expect(401);
    });

    it('email tidak terdaftar: 401', async () => {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'tidakada@test.id', password: valid.password })
        .expect(401);
    });
  });

  describe('POST /auth/refresh', () => {
    beforeEach(async () => {
      await createUser(prisma, { email: valid.email, password: valid.password });
    });

    it('dengan cookie: 200 dan accessToken baru', async () => {
      const { cookie } = await loginAs(app, valid.email);
      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', cookie)
        .expect(200);
      expect(res.body.accessToken).toEqual(expect.any(String));
    });

    it('tanpa cookie: 401', async () => {
      await request(app.getHttpServer()).post('/auth/refresh').expect(401);
    });

    it('cookie palsu: 401', async () => {
      await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', 'refresh_token=palsu')
        .expect(401);
    });

    it('refresh token lama setelah rotasi: 401', async () => {
      const { cookie: oldCookie } = await loginAs(app, valid.email);
      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', oldCookie)
        .expect(200);
      expect(getRefreshCookie(res)).not.toBe(oldCookie);

      // Token lama sudah diganti, jadi tidak boleh dipakai lagi.
      await request(app.getHttpServer()).post('/auth/refresh').set('Cookie', oldCookie).expect(401);
    });

    it('setelah logout: 401', async () => {
      const { accessToken, cookie } = await loginAs(app, valid.email);
      await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      await request(app.getHttpServer()).post('/auth/refresh').set('Cookie', cookie).expect(401);
    });
  });

  describe('GET /auth/me', () => {
    beforeEach(async () => {
      await createUser(prisma, { email: valid.email, password: valid.password });
    });

    it('dengan token: 200', async () => {
      const { accessToken } = await loginAs(app, valid.email);
      const res = await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(res.body).toMatchObject({ email: valid.email, userType: 'MAHASISWA' });
      expect(res.body).not.toHaveProperty('passwordHash');
    });

    it('tanpa token: 401', async () => {
      await request(app.getHttpServer()).get('/auth/me').expect(401);
    });

    it('token rusak: 401', async () => {
      await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', 'Bearer token-rusak')
        .expect(401);
    });
  });

  describe('POST /auth/logout', () => {
    it('tanpa token: 401', async () => {
      await request(app.getHttpServer()).post('/auth/logout').expect(401);
    });
  });
});