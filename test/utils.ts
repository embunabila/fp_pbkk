import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Role, UserType } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { promises as fs } from 'fs';
import request from 'supertest';
import type { Response } from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { ClockService } from '../src/common/clock.service';
import { MailService } from '../src/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';

// Replaces MailService in tests: sends nothing, but records every call.
export const mailMock = {
  safeSend: jest.fn(async (fn: () => Promise<void>) => {
    await fn();
  }),
  sendNewBooking: jest.fn(async (_booking: unknown) => undefined),
  sendApproved: jest.fn(async (_booking: unknown) => undefined),
  sendRejected: jest.fn(async (_booking: unknown) => undefined),
  sendCancelled: jest.fn(async (_booking: unknown, _byAdmin: boolean) => undefined),
  sendRoomUnavailable: jest.fn(async (_booking: unknown, _cause: string) => undefined),
};

// A clock the test can set, so time-dependent results do not depend on when the tests run.
export class FakeClock {
  constructor(
    public date: string,
    public time: string,
  ) {}

  now() {
    return { date: this.date, time: this.time };
  }
}

// Same global setup as main.ts. Pass a FakeClock to freeze "now" (ClockService only).
export async function createTestApp(clock?: FakeClock) {
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MailService)
    .useValue(mailMock);
  if (clock) builder = builder.overrideProvider(ClockService).useValue(clock);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();
  return { app, prisma: app.get(PrismaService) };
}

// Safety net: never wipe a non-test database.
export async function resetDb(prisma: PrismaService) {
  if (!process.env.DATABASE_URL?.includes('_test')) {
    throw new Error('resetDb hanya boleh dijalankan di database tes');
  }
  await prisma.booking.deleteMany(); // booking_events are removed by cascade
  await prisma.roomBlock.deleteMany();
  await prisma.room.deleteMany();
  await prisma.user.deleteMany();
}

export async function cleanUploads() {
  const dir = process.env.UPLOAD_DIR;
  if (dir) await fs.rm(dir, { recursive: true, force: true });
}

// Unique 10-digit NRP for each user created in a test run.
let nrpCounter = 5025000000;

export async function createUser(
  prisma: PrismaService,
  opts: {
    email: string;
    password?: string;
    role?: Role;
    name?: string;
    userType?: UserType;
    idNumber?: string;
    phone?: string;
  },
) {
  return prisma.user.create({
    data: {
      name: opts.name ?? 'User Tes',
      email: opts.email,
      userType: opts.userType ?? 'MAHASISWA',
      idNumber: opts.idNumber ?? String(++nrpCounter),
      role: opts.role ?? 'PEMINJAM',
      phone: opts.phone,
      // Low cost keeps tests fast; the app itself uses 10.
      passwordHash: await bcrypt.hash(opts.password ?? 'rahasia123', 4),
    },
  });
}

export function getSetCookies(res: Response): string[] {
  const raw = res.headers['set-cookie'] as string | string[] | undefined;
  if (!raw) return [];
  return Array.isArray(raw) ? raw : [raw];
}

// Returns "refresh_token=..." for the Cookie header.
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

// Fake files for upload tests (only the magic bytes matter).
export const pngBuffer = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('gambar-tes'),
]);
export const bigPng = Buffer.concat([pngBuffer, Buffer.alloc(2 * 1024 * 1024)]);

export const pdfBuffer = Buffer.from('%PDF-1.4\n%tes\n');
export const fakePdf = Buffer.from('ini bukan pdf');
export const bigPdf = Buffer.concat([pdfBuffer, Buffer.alloc(2 * 1024 * 1024)]);