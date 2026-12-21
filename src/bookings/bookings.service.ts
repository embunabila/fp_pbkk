import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, StreamableFile,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { BookingStatus, Role, UserType } from '@prisma/client';
import { createReadStream, promises as fs } from 'fs';
import * as path from 'path';
import type { AuthUser } from '../auth/types';
import { AvailabilityService, type Availability } from '../availability/availability.service';
import { fromDbDate, hasStarted, toDbDate } from '../common/time';
import { matches, saveFile, uploadDir } from '../common/upload';
import { EventsService } from '../events/events.service';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { allowedLabel, canBook, userTypeLabel } from '../rooms/room-access';
import { BOOKING_INCLUDE, type BookingWithRelations } from './booking.types';
import { AdminBookingsQueryDto, CalendarQueryDto, MyBookingsQueryDto } from './dto/booking-query.dto';
import { CancelBookingDto } from './dto/cancel-booking.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { RejectBookingDto } from './dto/reject-booking.dto';

const OPEN = '07:00';
const CLOSE = '21:00';
const ALL_STATUSES: BookingStatus[] = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'];

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly availability: AvailabilityService,
    private readonly events: EventsService,
  ) {}

  // Overlap rule: new.start < old.end AND new.end > old.start.
  // Strict < so 10:00-12:00 and 12:00-14:00 do not clash.
  // HH:mm strings compare correctly as plain strings.
  // Used for PENDING warnings; APPROVED bookings and blocks go through AvailabilityService.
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

    // Category rule: checked against the user's category stored in the database, not the token.
    const applicant = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { role: true, userType: true },
    });
    if (!canBook(room.allowedUserTypes, applicant)) {
      throw new ForbiddenException(`Ruangan ini khusus ${allowedLabel(room.allowedUserTypes)}`);
    }

    this.validateSchedule(dto, room.capacity);

    const slot = await this.availability.isFree(this.prisma, dto.roomId, dto.date, dto.startTime, dto.endTime);
    if (!slot.free) {
      // 409 with suggestions: other free rooms (same building first) and other times in this room.
      throw new ConflictException({
        message: this.unavailable(slot, 'Jadwal bentrok dengan booking yang sudah disetujui').message,
        reason: slot.reason,
        alternatives: await this.alternatives(dto, room.building, applicant),
      });
    }
    // Overlapping PENDING requests only produce a warning.
    const pendingClash = await this.hasConflict(
      this.prisma, dto.roomId, dto.date, dto.startTime, dto.endTime, ['PENDING'],
    );

    // Write to disk only after every check has passed.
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
        // Nested write: the booking and its first history event are created in one query.
        events: { create: { type: 'SUBMITTED', actorId: user.id } },
      },
      include: BOOKING_INCLUDE,
    });

    await this.mail.safeSend(() => this.mail.sendNewBooking(booking));
    this.changed('submitted', booking);

    return {
      ...this.toView(booking),
      ...(pendingClash
        ? { warning: 'Sudah ada pengajuan lain yang menunggu persetujuan di jam yang sama.' }
        : {}),
    };
  }

  findMine(user: AuthUser, q: MyBookingsQueryDto) {
    return this.paginate({ userId: user.id, ...(q.status ? { status: q.status } : {}) }, q);
  }

  findAll(q: AdminBookingsQueryDto) {
    const where: Prisma.BookingWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.roomId ? { roomId: q.roomId } : {}),
      ...(q.search
        ? {
            OR: [
              { activity: { contains: q.search, mode: 'insensitive' } },
              { organization: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(q.from || q.to
        ? {
            date: {
              ...(q.from ? { gte: toDbDate(q.from) } : {}),
              ...(q.to ? { lte: toDbDate(q.to) } : {}),
            },
          }
        : {}),
    };
    return this.paginate(where, q);
  }

  async findOne(id: string, user: AuthUser) {
    const b = await this.getAccessible(id, user);
    const events = await this.prisma.bookingEvent.findMany({
      where: { bookingId: id },
      orderBy: { createdAt: 'asc' },
      select: { type: true, note: true, createdAt: true, actor: { select: { name: true, role: true } } },
    });
    // Lets the admin see that a PENDING request now clashes with an approved booking or a block.
    const nowConflicting =
      b.status === 'PENDING' &&
      !(await this.availability.isFree(this.prisma, b.roomId, fromDbDate(b.date), b.startTime, b.endTime, b.id)).free;
    return { ...this.toView(b), nowConflicting, events };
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

  async approve(id: string, admin: AuthUser) {
    const booking = await this.prisma.$transaction(async (tx) => {
      const current = await tx.booking.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('Pengajuan tidak ditemukan');

      // Lock the room row so concurrent approvals for this room run one at a time.
      // Tagged template => roomId is sent as a parameter (no SQL injection).
      await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${current.roomId} FOR UPDATE`;

      // Re-read after the lock: another approval may have finished meanwhile.
      const b = await tx.booking.findUniqueOrThrow({ where: { id } });
      if (b.status !== 'PENDING') {
        throw new BadRequestException('Hanya pengajuan PENDING yang bisa diproses');
      }
      const date = fromDbDate(b.date);
      if (hasStarted(date, b.startTime)) {
        throw new BadRequestException('Waktu mulai sudah lewat');
      }
      const slot = await this.availability.isFree(tx, b.roomId, date, b.startTime, b.endTime, b.id);
      if (!slot.free) throw this.unavailable(slot, 'Jadwal sudah terisi booking lain yang disetujui');

      // The room's category rule may have changed after the request was submitted.
      const room = await tx.room.findUniqueOrThrow({ where: { id: b.roomId }, select: { allowedUserTypes: true } });
      const applicant = await tx.user.findUniqueOrThrow({ where: { id: b.userId }, select: { role: true, userType: true } });
      if (!canBook(room.allowedUserTypes, applicant)) {
        throw new ConflictException(
          `Pemohon (${userTypeLabel(applicant.userType)}) tidak termasuk kategori yang diizinkan: ${allowedLabel(room.allowedUserTypes)}`,
        );
      }

      // Status and history change together, inside the same transaction.
      await tx.bookingEvent.create({ data: { bookingId: id, type: 'APPROVED', actorId: admin.id } });
      return tx.booking.update({
        where: { id },
        data: { status: 'APPROVED', reviewedById: admin.id, reviewedAt: new Date() },
        include: BOOKING_INCLUDE,
      });
    });

    // Outside the transaction: a mail failure must not roll back the approval.
    await this.mail.safeSend(() => this.mail.sendApproved(booking));
    this.changed('approved', booking);
    return this.toView(booking);
  }

  async reject(id: string, dto: RejectBookingDto, admin: AuthUser) {
    await this.findOrThrow(id);

    const booking = await this.prisma.$transaction(async (tx) => {
      // Atomic status check: fails if someone else already processed it.
      const { count } = await tx.booking.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'REJECTED', rejectReason: dto.reason, reviewedById: admin.id, reviewedAt: new Date() },
      });
      if (count === 0) throw new BadRequestException('Hanya pengajuan PENDING yang bisa diproses');

      await tx.bookingEvent.create({
        data: { bookingId: id, type: 'REJECTED', actorId: admin.id, note: dto.reason },
      });
      return tx.booking.findUniqueOrThrow({ where: { id }, include: BOOKING_INCLUDE });
    });
    await this.mail.safeSend(() => this.mail.sendRejected(booking));
    this.changed('rejected', booking);
    return this.toView(booking);
  }

  async cancel(id: string, dto: CancelBookingDto, user: AuthUser) {
    const b = await this.getAccessible(id, user);
    if (b.status !== 'PENDING' && b.status !== 'APPROVED') {
      throw new BadRequestException('Hanya pengajuan PENDING atau APPROVED yang bisa dibatalkan');
    }
    if (hasStarted(fromDbDate(b.date), b.startTime)) {
      throw new BadRequestException('Waktu mulai sudah lewat');
    }

    const booking = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.booking.updateMany({
        where: { id, status: { in: ['PENDING', 'APPROVED'] } },
        data: { status: 'CANCELLED', cancelReason: dto.reason },
      });
      if (count === 0) throw new BadRequestException('Pengajuan sudah diproses');

      await tx.bookingEvent.create({
        data: { bookingId: id, type: 'CANCELLED', actorId: user.id, note: dto.reason },
      });
      return tx.booking.findUniqueOrThrow({ where: { id }, include: BOOKING_INCLUDE });
    });
    // Notify the other party: borrower if an admin cancelled, admin otherwise.
    const byAdmin = user.role === 'ADMIN' && b.userId !== user.id;
    await this.mail.safeSend(() => this.mail.sendCancelled(booking, byAdmin));
    this.changed('cancelled', booking, b.status === 'APPROVED');
    return this.toView(booking);
  }

  // Live update for open pages (after commit). Only approved bookings are on the public schedule.
  private changed(
    action: 'submitted' | 'approved' | 'rejected' | 'cancelled',
    b: { roomId: string; date: Date },
    schedule = action === 'approved',
  ) {
    this.events.emit({ action, roomId: b.roomId, date: fromDbDate(b.date), schedule });
  }

  async stats() {
    const rows = await this.prisma.booking.groupBy({ by: ['status'], _count: { _all: true } });
    const counts = Object.fromEntries(ALL_STATUSES.map((s) => [s, 0])) as Record<BookingStatus, number>;
    for (const row of rows) counts[row.status] = row._count._all;
    return counts;
  }

  // Public calendar: APPROVED only, no borrower personal data.
  calendar(q: CalendarQueryDto) {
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
        blocks: {
          where: { dateFrom: { lte: toDbDate(q.date) }, dateTo: { gte: toDbDate(q.date) } },
          orderBy: { startTime: 'asc' },
          select: { id: true, startTime: true, endTime: true, reason: true },
        },
      },
    });
  }

  private async paginate(where: Prisma.BookingWhereInput, q: { page: number; limit: number }) {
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

  private async findOrThrow(id: string) {
    const b = await this.prisma.booking.findUnique({ where: { id } });
    if (!b) throw new NotFoundException('Pengajuan tidak ditemukan');
    return b;
  }

  // 404 if missing, 403 if neither owner nor admin.
  private async getAccessible(id: string, user: AuthUser) {
    const b = await this.prisma.booking.findUnique({ where: { id }, include: BOOKING_INCLUDE });
    if (!b) throw new NotFoundException('Pengajuan tidak ditemukan');
    if (user.role !== 'ADMIN' && b.userId !== user.id) {
      throw new ForbiddenException('Ini bukan pengajuanmu');
    }
    return b;
  }

  // Only rooms the applicant may book are suggested.
  private async alternatives(dto: CreateBookingDto, building: string, applicant: { role: Role; userType: UserType }) {
    const rooms = await this.availability.availableRooms({
      date: dto.date,
      startTime: dto.startTime,
      endTime: dto.endTime,
      participants: dto.participants,
      excludeRoomId: dto.roomId,
      preferBuilding: building,
      userType: applicant.role === 'ADMIN' ? undefined : applicant.userType,
    });
    return {
      rooms: rooms.slice(0, 3).map((r) => ({ id: r.id, name: r.name, building: r.building, capacity: r.capacity })),
      times: await this.availability.suggestTimes(dto.roomId, dto.date, dto.startTime, dto.endTime),
    };
  }

  // 409 for a taken slot; a block shows its reason so the user knows why.
  private unavailable(slot: Exclude<Availability, { free: true }>, bookedMessage: string) {
    return new ConflictException(
      slot.reason === 'BLOCKED' ? `Ruangan tidak tersedia: ${slot.blockReason}` : bookedMessage,
    );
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

  // Send date as yyyy-MM-dd and hide the stored file name.
  private toView(b: BookingWithRelations) {
    const { letterPath: _letter, ...rest } = b;
    return { ...rest, date: fromDbDate(b.date) };
  }
}