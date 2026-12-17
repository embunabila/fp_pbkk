import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, StreamableFile,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { BookingStatus } from '@prisma/client';
import { createReadStream, promises as fs } from 'fs';
import * as path from 'path';
import type { AuthUser } from '../auth/types';
import { fromDbDate, hasStarted, toDbDate } from '../common/time';
import { matches, saveFile, uploadDir } from '../common/upload';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { BOOKING_INCLUDE, type BookingWithRelations } from './booking.types';
import { CalendarQueryDto, MyBookingsQueryDto } from './dto/booking-query.dto';
import { CreateBookingDto } from './dto/create-booking.dto';

const OPEN = '07:00';
const CLOSE = '21:00';

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  // Dua booking bentrok kalau ruangan & tanggal sama dan jamnya tumpang tindih:
  //   baru.mulai < lama.selesai  DAN  baru.selesai > lama.mulai
  // Pakai < (bukan <=), jadi 10:00-12:00 dan 12:00-14:00 tidak bentrok.
  // Format HH:mm bisa dibandingkan langsung sebagai string ("09:30" < "10:00").
  async hasConflict(
    db: Prisma.TransactionClient | PrismaService,
    roomId: string,
    date: string,
    start: string,
    end: string,
    statuses: BookingStatus[] = ['APPROVED'],
    excludeId?: string,
  ) {
    const found = await db.booking.findFirst({
      where: {
        roomId,
        date: toDbDate(date),
        status: { in: statuses },
        startTime: { lt: end },
        endTime: { gt: start },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
    return !!found;
  }

  async create(user: AuthUser, dto: CreateBookingDto, file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Surat PDF wajib dilampirkan');
    if (!matches(file.buffer, 'pdf')) throw new BadRequestException('Surat harus berupa file PDF');

    const room = await this.prisma.room.findUnique({ where: { id: dto.roomId } });
    if (!room || !room.isActive) throw new NotFoundException('Ruangan tidak ditemukan atau nonaktif');

    this.validateSchedule(dto, room.capacity);

    if (await this.hasConflict(this.prisma, dto.roomId, dto.date, dto.startTime, dto.endTime)) {
      throw new ConflictException('Jadwal bentrok dengan booking yang sudah disetujui');
    }
    // PENDING lain di jam yang sama tidak memblokir, hanya memberi peringatan.
    const pendingClash = await this.hasConflict(
      this.prisma, dto.roomId, dto.date, dto.startTime, dto.endTime, ['PENDING'],
    );

    // File baru ditulis ke disk setelah semua cek lolos.
    const letterPath = await saveFile(file.buffer, uploadDir('letters'), 'pdf');

    const booking = await this.prisma.booking.create({
      data: {
        userId: user.id,
        roomId: dto.roomId,
        activity: dto.activity,
        organization: dto.organization,
        participants: dto.participants,
        date: toDbDate(dto.date),
        startTime: dto.startTime,
        endTime: dto.endTime,
        letterPath,
      },
      include: BOOKING_INCLUDE,
    });

    await this.mail.safeSend(() => this.mail.sendNewBooking(booking));

    return {
      ...this.toView(booking),
      ...(pendingClash
        ? { warning: 'Sudah ada pengajuan lain yang menunggu persetujuan di jam yang sama.' }
        : {}),
    };
  }

  async findMine(user: AuthUser, q: MyBookingsQueryDto) {
    const where: Prisma.BookingWhereInput = {
      userId: user.id,
      ...(q.status ? { status: q.status } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.booking.findMany({
        where,
        include: BOOKING_INCLUDE,
        orderBy: [{ date: 'desc' }, { startTime: 'desc' }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
      this.prisma.booking.count({ where }),
    ]);
    return { data: rows.map((b) => this.toView(b)), total, page: q.page, limit: q.limit };
  }

  async findOne(id: string, user: AuthUser) {
    const b = await this.getAccessible(id, user);
    // Tanda untuk admin: pengajuan PENDING ini sekarang bentrok dengan yang sudah APPROVED.
    const nowConflicting =
      b.status === 'PENDING' &&
      (await this.hasConflict(this.prisma, b.roomId, fromDbDate(b.date), b.startTime, b.endTime, ['APPROVED'], b.id));
    return { ...this.toView(b), nowConflicting };
  }

  async getLetter(id: string, user: AuthUser) {
    const b = await this.getAccessible(id, user);
    const fullPath = path.join(uploadDir('letters'), path.basename(b.letterPath));
    try {
      await fs.access(fullPath);
    } catch {
      throw new NotFoundException('File surat tidak ditemukan');
    }
    return new StreamableFile(createReadStream(fullPath), {
      type: 'application/pdf',
      disposition: `inline; filename="surat-${b.id}.pdf"`,
    });
  }

  // Kalender publik: hanya booking APPROVED, tanpa data pribadi peminjam.
  async calendar(q: CalendarQueryDto) {
    return this.prisma.room.findMany({
      where: {
        isActive: true,
        ...(q.building ? { building: { equals: q.building, mode: 'insensitive' } } : {}),
      },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        building: true,
        capacity: true,
        facilities: true,
        photoPath: true,
        bookings: {
          where: { date: toDbDate(q.date), status: 'APPROVED' },
          orderBy: { startTime: 'asc' },
          select: { id: true, activity: true, organization: true, startTime: true, endTime: true },
        },
      },
    });
  }

  // 404 kalau tidak ada, 403 kalau bukan pemilik dan bukan admin.
  private async getAccessible(id: string, user: AuthUser) {
    const b = await this.prisma.booking.findUnique({ where: { id }, include: BOOKING_INCLUDE });
    if (!b) throw new NotFoundException('Pengajuan tidak ditemukan');
    if (user.role !== 'ADMIN' && b.userId !== user.id) {
      throw new ForbiddenException('Ini bukan pengajuanmu');
    }
    return b;
  }

  private validateSchedule(dto: CreateBookingDto, capacity: number) {
    if (dto.endTime <= dto.startTime) {
      throw new BadRequestException('Jam selesai harus setelah jam mulai');
    }
    if (dto.startTime < OPEN || dto.endTime > CLOSE) {
      throw new BadRequestException(`Peminjaman hanya bisa antara ${OPEN} dan ${CLOSE}`);
    }
    if (hasStarted(dto.date, dto.startTime)) {
      throw new BadRequestException('Waktu mulai sudah lewat');
    }
    if (dto.participants > capacity) {
      throw new BadRequestException(`Jumlah peserta melebihi kapasitas ruangan (${capacity})`);
    }
  }

  // Tanggal dikirim sebagai 'yyyy-MM-dd'; nama file surat tidak dikirim ke client.
  private toView(b: BookingWithRelations) {
    const { letterPath: _letter, ...rest } = b;
    return { ...rest, date: fromDbDate(b.date) };
  }
}