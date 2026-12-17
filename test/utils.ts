import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { promises as fs } from 'fs';
import request from 'supertest';
import type { Response } from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { MailService } from '../src/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';

// Pengganti MailService di tes: tidak mengirim email,
// tapi bisa dicek apakah method-nya terpanggil.
export const mailMock = {
  safeSend: jest.fn(async (fn: () => Promise<void>) => {
    await fn();
  }),
  sendNewBooking: jest.fn(async () => undefined),
  sendApproved: jest.fn(async () => undefined),
  sendRejected: jest.fn(async () => undefined),
  sendCancelled: jest.fn(async () => undefined),
};

// Aplikasi tes dibuat dengan setup yang sama persis dengan main.ts.
export async function createTestApp() {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MailService)
    .useValue(mailMock)
    .compile();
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

export async function cleanUploads() {
  const dir = process.env.UPLOAD_DIR;
  if (dir) await fs.rm(dir, { recursive: true, force: true });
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

// File buatan untuk tes upload.
export const pngBuffer = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('gambar-tes'),
]);
export const bigPng = Buffer.concat([pngBuffer, Buffer.alloc(2 * 1024 * 1024)]);

export const pdfBuffer = Buffer.from('%PDF-1.4\n%tes\n');
export const fakePdf = Buffer.from('ini bukan pdf');
export const bigPdf = Buffer.concat([pdfBuffer, Buffer.alloc(2 * 1024 * 1024)]);