import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type UserType } from '@prisma/client';
import { ClockService } from '../common/clock.service';
import { addDays, fromDbDate, fromMin, toDbDate, toMin } from '../common/time';
import { PrismaService } from '../prisma/prisma.service';

// Works with the normal client or inside a transaction.
export type Db = Prisma.TransactionClient | PrismaService;

export type Availability =
  | { free: true }
  | { free: false; reason: 'BOOKED' }
  | { free: false; reason: 'BLOCKED'; blockReason: string };

// Times in minutes since midnight. label = "activity · organization" or the block reason.
export interface Slot {
  start: number;
  end: number;
  kind: 'BOOKED' | 'BLOCKED';
  label: string;
}

// What a room is doing right now. `until` is "HH:mm".
export type RoomStatus =
  | { state: 'FREE'; until: string }
  | { state: 'IN_USE'; until: string; label: string }
  | { state: 'BLOCKED'; until: string; label: string }
  | { state: 'CLOSED' }
  | { state: 'INACTIVE' };
export interface Gap {
  start: number;
  end: number;
}

export interface RoomSearch {
  date: string;
  startTime: string;
  endTime: string;
  participants: number;
  facilities?: string[];
  building?: string;
  excludeRoomId?: string;
  preferBuilding?: string;
  // Only rooms this category may book (rooms with no rule are open to everyone).
  userType?: UserType;
}

const OPEN_MIN = 7 * 60;
const CLOSE_MIN = 21 * 60;
const STEP = 30;

// Single place that answers "is room X free on date Y from start to end?".
@Injectable()
export class AvailabilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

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

  // Busy slots (approved bookings + blocks) of many rooms on one date: 2 queries in total, not 2 per room.
  async busySlots(db: Db, roomIds: string[], date: string) {
    const day = toDbDate(date);
    const bookings = await db.booking.findMany({
      where: { roomId: { in: roomIds }, date: day, status: 'APPROVED' },
      select: { roomId: true, startTime: true, endTime: true, activity: true, organization: true },
    });
    const blocks = await db.roomBlock.findMany({
      where: { roomId: { in: roomIds }, dateFrom: { lte: day }, dateTo: { gte: day } },
      select: { roomId: true, startTime: true, endTime: true, reason: true },
    });

    const map = new Map<string, Slot[]>(roomIds.map((id) => [id, []]));
    for (const b of bookings) {
      map.get(b.roomId)?.push({
        start: toMin(b.startTime), end: toMin(b.endTime), kind: 'BOOKED', label: `${b.activity} · ${b.organization}`,
      });
    }
    for (const k of blocks) {
      map.get(k.roomId)?.push({ start: toMin(k.startTime), end: toMin(k.endTime), kind: 'BLOCKED', label: k.reason });
    }
    for (const slots of map.values()) slots.sort((a, b) => a.start - b.start);
    return map;
  }

  // Free gaps between busy slots within [open, close].
  freeGaps(slots: Slot[], open = OPEN_MIN, close = CLOSE_MIN): Gap[] {
    const gaps: Gap[] = [];
    let cursor = open;
    for (const s of [...slots].sort((a, b) => a.start - b.start)) {
      if (s.start > cursor) gaps.push({ start: cursor, end: Math.min(s.start, close) });
      cursor = Math.max(cursor, s.end);
    }
    if (cursor < close) gaps.push({ start: cursor, end: close });
    return gaps.filter((g) => g.end > g.start);
  }

  // GET /rooms/available: same schedule rules as a booking request.
  async search(q: RoomSearch) {
    this.validateSlot(q.date, q.startTime, q.endTime);
    return this.availableRooms(q);
  }

  // Active rooms that fit, have every requested facility and are free; best fit (fewest spare seats) first.
  async availableRooms(q: RoomSearch) {
    const rooms = await this.prisma.room.findMany({
      where: {
        isActive: true,
        capacity: { gte: q.participants },
        ...(q.building ? { building: { equals: q.building, mode: 'insensitive' } } : {}),
        ...(q.excludeRoomId ? { id: { not: q.excludeRoomId } } : {}),
        ...(q.userType
          ? { OR: [{ allowedUserTypes: { isEmpty: true } }, { allowedUserTypes: { has: q.userType } }] }
          : {}),
      },
      select: { id: true, name: true, building: true, capacity: true, facilities: true, allowedUserTypes: true },
    });

    // Facility names are compared without letter case.
    const wanted = (q.facilities ?? []).map((f) => f.toLowerCase());
    const candidates = rooms.filter((r) => wanted.every((w) => r.facilities.some((f) => f.toLowerCase() === w)));
    if (candidates.length === 0) return [];

    const start = toMin(q.startTime);
    const end = toMin(q.endTime);
    const busy = await this.busySlots(this.prisma, candidates.map((r) => r.id), q.date);
    const free = candidates.filter((r) => !busy.get(r.id)!.some((s) => s.start < end && s.end > start));
    if (free.length === 0) return [];

    // Pending requests in the same slot do not block, but are shown as a warning.
    const pending = await this.prisma.booking.findMany({
      where: {
        roomId: { in: free.map((r) => r.id) },
        date: toDbDate(q.date),
        status: 'PENDING',
        startTime: { lt: q.endTime },
        endTime: { gt: q.startTime },
      },
      select: { roomId: true },
    });

    const sameBuilding = (b: string) => (q.preferBuilding && b === q.preferBuilding ? 0 : 1);
    return free
      .map((r) => ({
        ...r,
        spareSeats: r.capacity - q.participants,
        pendingCount: pending.filter((p) => p.roomId === r.id).length,
      }))
      .sort(
        (a, b) =>
          sameBuilding(a.building) - sameBuilding(b.building) ||
          a.spareSeats - b.spareSeats ||
          a.name.localeCompare(b.name),
      );
  }

  // Other start times in the same room with the same duration; closest to the requested time first.
  async suggestTimes(roomId: string, date: string, startTime: string, endTime: string, limit = 3) {
    const now = this.clock.now();
    if (date < now.date) return [];

    const slots = (await this.busySlots(this.prisma, [roomId], date)).get(roomId)!;
    const wanted = toMin(startTime);
    const duration = toMin(endTime) - wanted;
    // Today: only times that have not started yet.
    const earliest = date === now.date ? Math.max(OPEN_MIN, toMin(now.time) + 1) : OPEN_MIN;

    const options: number[] = [];
    for (const g of this.freeGaps(slots)) {
      // Start on a 30-minute mark, not before the gap opens or before "now".
      for (let s = Math.ceil(Math.max(g.start, earliest) / STEP) * STEP; s + duration <= g.end; s += STEP) {
        options.push(s);
      }
    }
    return options
      .sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted) || a - b)
      .slice(0, limit)
      .map((s) => ({ startTime: fromMin(s), endTime: fromMin(s + duration) }));
  }

  // Home page: every active room with what it is doing now. 3 queries in total.
  async statusNow(building?: string) {
    const rooms = await this.prisma.room.findMany({
      where: { isActive: true, ...(building ? { building: { equals: building, mode: 'insensitive' } } : {}) },
      select: {
        id: true, name: true, building: true, capacity: true, facilities: true, photoPath: true, allowedUserTypes: true,
      },
      orderBy: [{ building: 'asc' }, { name: 'asc' }],
    });
    const now = this.clock.now();
    const busy = await this.busySlots(this.prisma, rooms.map((r) => r.id), now.date);
    return rooms.map((r) => ({ ...r, status: this.statusAt(busy.get(r.id)!, toMin(now.time)) }));
  }

  // Room detail page: room, status now and the next `days` days (approved bookings and blocks only).
  async schedule(roomId: string, days: number) {
    const room = await this.prisma.room.findUnique({
      where: { id: roomId },
      select: {
        id: true, name: true, building: true, capacity: true, facilities: true, photoPath: true,
        allowedUserTypes: true, isActive: true,
      },
    });
    if (!room) throw new NotFoundException('Ruangan tidak ditemukan');

    const now = this.clock.now();
    const last = addDays(now.date, days - 1);
    // Activity and organization only: the borrower's name, email and phone stay private.
    const bookings = await this.prisma.booking.findMany({
      where: { roomId, status: 'APPROVED', date: { gte: toDbDate(now.date), lte: toDbDate(last) } },
      select: { date: true, startTime: true, endTime: true, activity: true, organization: true },
    });
    const blocks = await this.prisma.roomBlock.findMany({
      where: { roomId, dateFrom: { lte: toDbDate(last) }, dateTo: { gte: toDbDate(now.date) } },
      select: { dateFrom: true, dateTo: true, startTime: true, endTime: true, reason: true },
    });

    const schedule = Array.from({ length: days }, (_, i) => {
      const date = addDays(now.date, i);
      const items = [
        ...bookings
          .filter((b) => fromDbDate(b.date) === date)
          .map((b) => ({ kind: 'BOOKED' as const, startTime: b.startTime, endTime: b.endTime, label: `${b.activity} · ${b.organization}` })),
        ...blocks
          .filter((k) => fromDbDate(k.dateFrom) <= date && date <= fromDbDate(k.dateTo))
          .map((k) => ({ kind: 'BLOCKED' as const, startTime: k.startTime, endTime: k.endTime, label: k.reason })),
      ].sort((a, b) => a.startTime.localeCompare(b.startTime));
      return { date, items };
    });

    const status: RoomStatus = room.isActive
      ? this.statusAt((await this.busySlots(this.prisma, [roomId], now.date)).get(roomId)!, toMin(now.time))
      : { state: 'INACTIVE' };
    return { room, status, schedule };
  }

  private statusAt(slots: Slot[], now: number): RoomStatus {
    if (now < OPEN_MIN || now >= CLOSE_MIN) return { state: 'CLOSED' };

    const current = slots.find((s) => s.start <= now && s.end > now);
    if (current) {
      // Back-to-back slots count as one, so "until" is when the room is really free again.
      let until = current.end;
      for (const s of slots) if (s.start <= until && s.end > until) until = s.end;
      const state = current.kind === 'BLOCKED' ? 'BLOCKED' : 'IN_USE';
      return { state, until: fromMin(Math.min(until, CLOSE_MIN)), label: current.label };
    }

    const next = slots.find((s) => s.start > now);
    return { state: 'FREE', until: fromMin(next ? next.start : CLOSE_MIN) };
  }

  // 400 for a slot that cannot be booked at all.
  validateSlot(date: string, startTime: string, endTime: string) {
    if (endTime <= startTime) throw new BadRequestException('Jam selesai harus setelah jam mulai');
    if (toMin(startTime) < OPEN_MIN || toMin(endTime) > CLOSE_MIN) {
      throw new BadRequestException('Peminjaman hanya bisa antara 07:00 dan 21:00');
    }
    const now = this.clock.now();
    if (date < now.date || (date === now.date && startTime <= now.time)) {
      throw new BadRequestException('Waktu mulai sudah lewat');
    }
  }
}
