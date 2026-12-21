import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthUser } from '../auth/types';
import { affectedConflict, confirmedSame, notifyReleased, releaseBookings } from '../bookings/release-bookings';
import { ClockService } from '../common/clock.service';
import { EventsService } from '../events/events.service';
import { MailService } from '../mail/mail.service';
import { promises as fs } from 'fs';
import * as path from 'path';
import { nowJakarta, toDbDate } from '../common/time';
import { matches, saveFile, uploadDir } from '../common/upload';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRoomDto } from './dto/create-room.dto';
import { DeactivateRoomDto } from './dto/deactivate-room.dto';
import { RoomQueryDto } from './dto/room-query.dto';
import { UpdateRoomDto } from './dto/update-room.dto';

const unique = <T>(list: T[]) => [...new Set(list)];

@Injectable()
export class RoomsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly clock: ClockService,
    private readonly events: EventsService,
  ) {}

  // Any change to a room (data, photo, active or not) refreshes the pages that show it.
  private changed(roomId: string) {
    this.events.emit({ action: 'room-updated', roomId, schedule: true });
  }

  async findAll(q: RoomQueryDto) {
    const facilityIds = q.facility ? await this.roomIdsWithFacility(q.facility) : undefined;
    const where: Prisma.RoomWhereInput = {
      ...(q.includeInactive ? {} : { isActive: true }),
      ...(q.search ? { name: { contains: q.search, mode: 'insensitive' } } : {}),
      ...(q.building ? { building: { equals: q.building, mode: 'insensitive' } } : {}),
      ...(q.minCapacity ? { capacity: { gte: q.minCapacity } } : {}),
      ...(facilityIds ? { id: { in: facilityIds } } : {}),
    };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.room.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
      this.prisma.room.count({ where }),
    ]);
    return { data, total, page: q.page, limit: q.limit };
  }

  async findOne(id: string) {
    const room = await this.prisma.room.findUnique({ where: { id } });
    if (!room) throw new NotFoundException('Ruangan tidak ditemukan');
    return room;
  }

  async create(dto: CreateRoomDto, file?: Express.Multer.File) {
    const photoPath = await this.savePhoto(file);
    const room = await this.prisma.room.create({
      data: {
        ...dto,
        facilities: dto.facilities ?? [],
        allowedUserTypes: unique(dto.allowedUserTypes ?? []),
        photoPath,
      },
    });
    this.changed(room.id);
    return room;
  }

  async update(id: string, dto: UpdateRoomDto, file?: Express.Multer.File) {
    const room = await this.findOne(id);
    const photoPath = await this.savePhoto(file);

    const updated = await this.prisma.room.update({
      where: { id },
      data: {
        ...dto,
        ...(dto.allowedUserTypes ? { allowedUserTypes: unique(dto.allowedUserTypes) } : {}),
        ...(photoPath ? { photoPath } : {}),
      },
    });
    // Remove the old photo only after the new one is saved.
    if (photoPath && room.photoPath) await this.removePhoto(room.photoPath);
    this.changed(id);
    return updated;
  }

  // Two steps, like a room block: step 1 lists upcoming bookings (409), step 2 confirms them.
  async deactivate(id: string, dto: DeactivateRoomDto, admin: AuthUser) {
    const room = await this.findOne(id);
    if (!room.isActive) throw new BadRequestException('Ruangan sudah nonaktif');

    const now = this.clock.now();
    const result = await this.prisma.$transaction(async (tx) => {
      // Same lock as approve(), so no booking can be approved while the room is being deactivated.
      await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${id} FOR UPDATE`;

      // Bookings that have not started yet. One that is already running is left alone.
      const affected = await tx.booking.findMany({
        where: {
          roomId: id,
          status: { in: ['PENDING', 'APPROVED'] },
          OR: [
            { date: { gt: toDbDate(now.date) } },
            { date: toDbDate(now.date), startTime: { gt: now.time } },
          ],
        },
        orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
      });

      const ids = affected.map((b) => b.id);
      if (affected.length > 0 && !confirmedSame(ids, dto.confirm, dto.expectedIds)) {
        throw affectedConflict(`Ada ${affected.length} pengajuan mendatang di ruangan ini`, affected);
      }

      const updated = await tx.room.update({ where: { id }, data: { isActive: false } });
      const released = await releaseBookings(tx, affected, `Ruangan dinonaktifkan: ${dto.reason}`, admin.id);
      return { room: updated, ids, ...released };
    });

    await notifyReleased(this.prisma, this.mail, result.ids, 'DEACTIVATED');
    this.changed(id);
    return { room: result.room, cancelled: result.cancelled, rejected: result.rejected };
  }

  async activate(id: string) {
    await this.findOne(id);
    const room = await this.prisma.room.update({ where: { id }, data: { isActive: true } });
    this.changed(id);
    return room;
  }

  async remove(id: string) {
    const room = await this.findOne(id);

    const upcoming = await this.prisma.booking.count({
      where: {
        roomId: id,
        status: { in: ['PENDING', 'APPROVED'] },
        date: { gte: toDbDate(nowJakarta().date) },
      },
    });
    if (upcoming > 0) {
      throw new ConflictException('Ruangan masih punya booking mendatang. Nonaktifkan saja.');
    }

    // Past bookings are kept as history, so the room must stay.
    const history = await this.prisma.booking.count({ where: { roomId: id } });
    if (history > 0) {
      throw new ConflictException('Ruangan punya riwayat booking. Nonaktifkan saja.');
    }

    await this.prisma.room.delete({ where: { id } });
    if (room.photoPath) await this.removePhoto(room.photoPath);
    this.changed(id);
    return { message: 'Ruangan dihapus' };
  }

  // Prisma's array filter `has` is case-sensitive, so match facilities in SQL.
  // Tagged template: the value is sent as a parameter (no SQL injection).
  private async roomIdsWithFacility(facility: string) {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM rooms
      WHERE EXISTS (SELECT 1 FROM unnest(facilities) AS f WHERE lower(f) = lower(${facility.trim()}))`;
    return rows.map((r) => r.id);
  }

  private async savePhoto(file?: Express.Multer.File) {
    if (!file) return undefined;
    const isPng = matches(file.buffer, 'png');
    if (!isPng && !matches(file.buffer, 'jpg')) {
      throw new BadRequestException('Foto harus JPG atau PNG');
    }
    const name = await saveFile(file.buffer, uploadDir('rooms'), isPng ? 'png' : 'jpg');
    return `/uploads/rooms/${name}`;
  }

  private async removePhoto(photoPath: string) {
    await fs.rm(path.join(uploadDir('rooms'), path.basename(photoPath)), { force: true });
  }
}