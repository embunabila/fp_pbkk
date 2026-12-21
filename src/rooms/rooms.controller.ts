import {
  Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query,
  StreamableFile, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { createReadStream, promises as fs } from 'fs';
import * as path from 'path';
import { CurrentUser, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/types';
import { JwtAuthGuard, RolesGuard } from '../auth/guards';
import { AvailabilityService } from '../availability/availability.service';
import { imageUpload, uploadDir } from '../common/upload';
import { AvailableRoomsQueryDto } from './dto/available-rooms-query.dto';
import { CreateRoomDto } from './dto/create-room.dto';
import { DeactivateRoomDto } from './dto/deactivate-room.dto';
import { ScheduleQueryDto, StatusNowQueryDto } from './dto/schedule-query.dto';
import { RoomQueryDto } from './dto/room-query.dto';
import { UpdateRoomDto } from './dto/update-room.dto';
import { RoomsService } from './rooms.service';

@Controller('rooms')
export class RoomsController {
  constructor(
    private readonly rooms: RoomsService,
    private readonly availability: AvailabilityService,
  ) {}

  @Get()
  findAll(@Query() q: RoomQueryDto) {
    return this.rooms.findAll(q);
  }

  // 'available' and 'status-now' must be declared before ':id', otherwise they are parsed as an id
  // (400 from ParseUUIDPipe).
  @Get('available')
  available(@Query() q: AvailableRoomsQueryDto) {
    return this.availability.search(q);
  }

  @Get('status-now')
  statusNow(@Query() q: StatusNowQueryDto) {
    return this.availability.statusNow(q.building);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.rooms.findOne(id);
  }

  // Guard jalan sebelum interceptor: 401/403 dicek dulu, baru file diproses.
  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @UseInterceptors(FileInterceptor('photo', imageUpload))
  create(@Body() dto: CreateRoomDto, @UploadedFile() file?: Express.Multer.File) {
    return this.rooms.create(dto, file);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @UseInterceptors(FileInterceptor('photo', imageUpload))
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRoomDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.rooms.update(id, dto, file);
  }

  // Public: approved bookings (activity and organization only) and blocks for the next days.
  @Get(':id/schedule')
  schedule(@Param('id', ParseUUIDPipe) id: string, @Query() q: ScheduleQueryDto) {
    return this.availability.schedule(id, q.days ?? 7);
  }

  // An action, not a new resource: 200 instead of 201.
  @Post(':id/deactivate')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  deactivate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DeactivateRoomDto,
    @CurrentUser() admin: AuthUser,
  ) {
    return this.rooms.deactivate(id, dto, admin);
  }

  @Post(':id/activate')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  activate(@Param('id', ParseUUIDPipe) id: string) {
    return this.rooms.activate(id);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.rooms.remove(id);
  }
}

// Foto ruangan publik: GET /uploads/rooms/<uuid>.png
@Controller('uploads/rooms')
export class RoomPhotosController {
  @Get(':file')
  async getPhoto(@Param('file') file: string) {
    // Hanya nama file buatan saveFile (UUID + .png/.jpg) yang dilayani,
    // jadi ../../ atau nama file lain otomatis ditolak.
    if (!/^[0-9a-f-]{36}\.(png|jpg)$/.test(file)) {
      throw new NotFoundException('Foto tidak ditemukan');
    }
    const fullPath = path.join(uploadDir('rooms'), file);
    try {
      await fs.access(fullPath);
    } catch {
      throw new NotFoundException('Foto tidak ditemukan');
    }
    return new StreamableFile(createReadStream(fullPath), {
      type: file.endsWith('.png') ? 'image/png' : 'image/jpeg',
    });
  }
}