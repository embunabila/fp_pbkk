import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { RoomBlock } from '@prisma/client';
import type { AuthUser } from '../auth/types';
import { BOOKING_INCLUDE } from '../bookings/booking.types';
import { ClockService } from '../common/clock.service';
import { fromDbDate, toDbDate } from '../common/time';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { BlockQueryDto } from './dto/block-query.dto';
import { CreateRoomBlockDto } from './dto/create-room-block.dto';

const OPEN = '07:00';
const CLOSE = '21:00';
const MAX_DAYS = 31;
const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class BlocksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly clock: ClockService,
  ) {}

  async create(roomId: string, dto: CreateRoomBlockDto, admin: AuthUser) {
    const { start, end } = this.validate(dto);
    const room = await this.prisma.room.findUnique({ where: { id: roomId } });
    if (!room) throw new NotFoundException('Ruangan tidak ditemukan');

    const result = await this.prisma.$transaction(async (tx) => {
      // Same lock as approve(), so a block and an approval for this room cannot race.
      await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId} FOR UPDATE`;

      // Requests that the block would hit: same room, date in range, overlapping hours.
      const affected = await tx.booking.findMany({
        where: {
          roomId,
          status: { in: ['PENDING', 'APPROVED'] },
          date: { gte: toDbDate(dto.dateFrom), lte: toDbDate(dto.dateTo) },
          startTime: { lt: end },
          endTime: { gt: start },
        },
        orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
      });

      // Step 1 (no confirm) or a list that changed since the admin saw it: save nothing, show the list.
      if (affected.length > 0 && !this.sameIds(affected.map((b) => b.id), dto)) {
        throw new ConflictException({
          message: `Ada ${affected.length} pengajuan di rentang ini`,
          affected: affected.map((b) => ({
            id: b.id,
            activity: b.activity,
            organization: b.organization,
            date: fromDbDate(b.date),
            startTime: b.startTime,
            endTime: b.endTime,
            status: b.status,
          })),
        });
      }

      const block = await tx.roomBlock.create({
        data: {
          roomId,
          dateFrom: toDbDate(dto.dateFrom),
          dateTo: toDbDate(dto.dateTo),
          startTime: start,
          endTime: end,
          reason: dto.reason,
          createdById: admin.id,
        },
      });

      // Step 2 (confirmed): approved bookings are cancelled, pending requests rejected, with history.
      const note = `Ruangan diblokir: ${dto.reason}`;
      for (const b of affected) {
        const wasApproved = b.status === 'APPROVED';
        await tx.booking.update({
          where: { id: b.id },
          data: wasApproved
            ? { status: 'CANCELLED', cancelReason: note }
            : { status: 'REJECTED', rejectReason: note, reviewedById: admin.id, reviewedAt: new Date() },
        });
        await tx.bookingEvent.create({
          data: { bookingId: b.id, type: wasApproved ? 'CANCELLED' : 'REJECTED', actorId: admin.id, note },
        });
      }

      return {
        block,
        affectedIds: affected.map((b) => b.id),
        cancelled: affected.filter((b) => b.status === 'APPROVED').length,
        rejected: affected.filter((b) => b.status === 'PENDING').length,
      };
    });

    // Emails go out after the transaction has committed.
    if (result.affectedIds.length > 0) {
      const bookings = await this.prisma.booking.findMany({
        where: { id: { in: result.affectedIds } },
        include: BOOKING_INCLUDE,
      });
      for (const b of bookings) await this.mail.safeSend(() => this.mail.sendBlocked(b));
    }

    return { block: this.toView(result.block), cancelled: result.cancelled, rejected: result.rejected };
  }

  async findForRoom(roomId: string, q: BlockQueryDto) {
    const room = await this.prisma.room.findUnique({ where: { id: roomId } });
    if (!room) throw new NotFoundException('Ruangan tidak ditemukan');

    // Blocks that overlap [from, to]; past blocks are hidden by default.
    const blocks = await this.prisma.roomBlock.findMany({
      where: {
        roomId,
        dateTo: { gte: toDbDate(q.from ?? this.clock.now().date) },
        ...(q.to ? { dateFrom: { lte: toDbDate(q.to) } } : {}),
      },
      orderBy: [{ dateFrom: 'asc' }, { startTime: 'asc' }],
    });
    return blocks.map((b) => this.toView(b));
  }

  // Deleting a block does not restore bookings that it cancelled.
  async remove(id: string) {
    const block = await this.prisma.roomBlock.findUnique({ where: { id } });
    if (!block) throw new NotFoundException('Blokir tidak ditemukan');
    await this.prisma.roomBlock.delete({ where: { id } });
    return { message: 'Blokir dihapus' };
  }

  private validate(dto: CreateRoomBlockDto) {
    if (dto.dateTo < dto.dateFrom) {
      throw new BadRequestException('Tanggal selesai tidak boleh sebelum tanggal mulai');
    }
    if (dto.dateTo < this.clock.now().date) {
      throw new BadRequestException('Rentang blokir sudah lewat');
    }
    const days = (toDbDate(dto.dateTo).getTime() - toDbDate(dto.dateFrom).getTime()) / DAY_MS + 1;
    if (days > MAX_DAYS) {
      throw new BadRequestException(`Rentang blokir maksimal ${MAX_DAYS} hari`);
    }

    // A whole-day block is stored as the opening hours.
    const start = dto.allDay ? OPEN : dto.startTime!;
    const end = dto.allDay ? CLOSE : dto.endTime!;
    if (start < OPEN || end > CLOSE) {
      throw new BadRequestException(`Jam blokir harus di antara ${OPEN} dan ${CLOSE}`);
    }
    if (end <= start) {
      throw new BadRequestException('Jam selesai harus setelah jam mulai');
    }
    return { start, end };
  }

  // True only if the admin confirmed exactly the bookings that are affected now.
  private sameIds(ids: string[], dto: CreateRoomBlockDto) {
    if (dto.confirm !== true || !dto.expectedIds) return false;
    const expected = new Set(dto.expectedIds);
    return expected.size === ids.length && ids.every((id) => expected.has(id));
  }

  private toView(b: RoomBlock) {
    return {
      id: b.id,
      roomId: b.roomId,
      dateFrom: fromDbDate(b.dateFrom),
      dateTo: fromDbDate(b.dateTo),
      startTime: b.startTime,
      endTime: b.endTime,
      reason: b.reason,
    };
  }
}
