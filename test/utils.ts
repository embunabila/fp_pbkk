import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import type { Response } from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/prisma/prisma.service';

// Aplikasi tes dibuat dengan setup yang sama persis dengan main.ts.
export async function createTestApp() {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app: INestApplication = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  return { app, prisma: app.get(PrismaService) };
}

// Pengaman: menolak menghapus data kalau bukan database tes.
export async function resetDb(prisma: PrismaService) {
  if (!process.env.DATABASE_URL?.includes('_test')) {
    throw new Error('resetDb hanya boleh dijalankan di database tes');
  }
  await prisma.booking.deleteMany();
  await prisma.room.deleteMany();
  await prisma.user.deleteMany();
}

export async function createUser(
  prisma: PrismaService,
  opts: { email: string; password?: string; role?: Role; name?: string },
) {
  return prisma.user.create({
    data: {
      name: opts.name ?? 'User Tes',
      email: opts.email,
      organization: 'HMTC',
      role: opts.role ?? 'PEMINJAM',
      // cost 4 supaya tes cepat; di aplikasi asli tetap 10
      passwordHash: await bcrypt.hash(opts.password ?? 'rahasia123', 4),
    },
  });
}

export function getSetCookies(res: Response): string[] {
  const raw = res.headers['set-cookie'] as string | string[] | undefined;
  if (!raw) return [];
  return Array.isArray(raw) ? raw : [raw];
}

// Mengembalikan "refresh_token=xxxx" untuk dipasang di header Cookie.
export function getRefreshCookie(res: Response): string {
  const cookie = getSetCookies(res).find((c) => c.startsWith('refresh_token='));
  if (!cookie) throw new Error('Cookie refresh_token tidak ditemukan');
  return cookie.split(';')[0];
}

export async function loginAs(app: INestApplication, email: string, password = 'rahasia123') {
  const res = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ email, password })
    .expect(200);
  return { accessToken: res.body.accessToken as string, cookie: getRefreshCookie(res) };
}