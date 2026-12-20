import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { toDbDate } from '../common/time';
import { PrismaService } from '../prisma/prisma.service';

// Works with the normal client or inside a transaction.
export type Db = Prisma.TransactionClient | PrismaService;

export type Availability =
  | { free: true }
  | { free: false; reason: 'BOOKED' }
  | { free: false; reason: 'BLOCKED'; blockReason: string };

// Single place that answers "is room X free on date Y from start to end?".
@Injectable()
export class AvailabilityService {
  // Overlap rule (same for bookings and blocks): new.start < old.end AND new.end > old.start.
  async isFree(
    db: Db,
    roomId: string,
    date: string,
    start: string,
    end: string,
    excludeBookingId?: string,
  ): Promise<Availability> {
    const day = toDbDate(date);

    const booked = await db.booking.findFirst({
      where: {
        roomId,
        date: day,
        status: 'APPROVED',
        startTime: { lt: end },
        endTime: { gt: start },
        ...(excludeBookingId ? { id: { not: excludeBookingId } } : {}),
      },
      select: { id: true },
    });
    if (booked) return { free: false, reason: 'BOOKED' };

    // A block covers every day from dateFrom to dateTo, with the same hours each day.
    const block = await db.roomBlock.findFirst({
      where: {
        roomId,
        dateFrom: { lte: day },
        dateTo: { gte: day },
        startTime: { lt: end },
        endTime: { gt: start },
      },
      select: { reason: true },
    });
    if (block) return { free: false, reason: 'BLOCKED', blockReason: block.reason };

    return { free: true };
  }
}
