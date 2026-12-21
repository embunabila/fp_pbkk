import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { RoomBlock } from '@prisma/client';
import type { AuthUser } from '../auth/types';
import { affectedConflict, confirmedSame, notifyReleased, releaseBookings } from '../bookings/release-bookings';
import { ClockService } from '../common/clock.service';
import { fromDbDate, toDbDate } from '../common/time';
import { EventsService } from '../events/events.service';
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
    private readonly events: EventsService,
  ) {}

  async create(roomId: string, dto: CreateRoomBlockDto, admin: AuthUser) {
    const { start, end } = this.validate(dto);
    const room = await this.prisma.room.findUnique({ where: { id: roomId } });
    if (!room) throw new NotFoundException('Ruangan tidak ditemukan');

    const result = await this.prisma.$transaction(async (tx) => {
      // Same lock as approve(), so a block and an approval for this room cannot race.
      await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId} FOR UPDATE`;

      // Requests that the block would hit: same room, date in range, overlapping hours,
      // and not started yet. A block may start in the past (e.g. a renovation already going on),
      // but a booking that already took place must never be cancelled. Same rule as deactivate.
      const now = this.clock.now();
      const affected = await tx.booking.findMany({
        where: {
          roomId,
          status: { in: ['PENDING', 'APPROVED'] },
          date: { gte: toDbDate(dto.dateFrom), lte: toDbDate(dto.dateTo) },
          startTime: { lt: end },
          endTime: { gt: start },
          OR: [
            { date: { gt: toDbDate(now.date) } },
            { date: toDbDate(now.date), startTime: { gt: now.time } },
          ],
        },
        orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
      });

      // Step 1 (no confirm) or a list that changed since the admin saw it: save nothing, show the list.
      const ids = affected.map((b) => b.id);
      if (affected.length > 0 && !confirmedSame(ids, dto.confirm, dto.expectedIds)) {
        throw affectedConflict(`Ada ${affected.length} pengajuan di rentang ini`, affected);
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

      // Step 2 (confirmed): release the affected bookings in the same transaction.
      const released = await releaseBookings(tx, affected, `Ruangan diblokir: ${dto.reason}`, admin.id);
      return { block, ids, ...released };
    });

    await notifyReleased(this.prisma, this.mail, result.ids, 'BLOCKED');
    this.events.emit({ action: 'blocked', roomId, date: dto.dateFrom, dateTo: dto.dateTo, schedule: true });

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
    this.events.emit({
      action: 'unblocked', roomId: block.roomId, date: fromDbDate(block.dateFrom), dateTo: fromDbDate(block.dateTo), schedule: true,
    });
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
