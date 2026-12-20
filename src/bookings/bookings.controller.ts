import {
  Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtAuthGuard, RolesGuard } from '../auth/guards';
import type { AuthUser } from '../auth/types';
import { pdfUpload } from '../common/upload';
import { BookingsService } from './bookings.service';
import { AdminBookingsQueryDto, CalendarQueryDto, MyBookingsQueryDto } from './dto/booking-query.dto';
import { CancelBookingDto } from './dto/cancel-booking.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { RejectBookingDto } from './dto/reject-booking.dto';

@Controller('bookings')
@UseGuards(JwtAuthGuard)
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Post()
  @UseInterceptors(FileInterceptor('letter', pdfUpload))
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateBookingDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.bookings.create(user, dto, file);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  findAll(@Query() q: AdminBookingsQueryDto) {
    return this.bookings.findAll(q);
  }

  // Must come before ':id' so "me" is not parsed as an id.
  @Get('me')
  findMine(@CurrentUser() user: AuthUser, @Query() q: MyBookingsQueryDto) {
    return this.bookings.findMine(user, q);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.bookings.findOne(id, user);
  }

  @Get(':id/letter')
  getLetter(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.bookings.getLetter(id, user);
  }

  @Patch(':id/approve')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  approve(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.bookings.approve(id, user);
  }

  @Patch(':id/reject')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectBookingDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.bookings.reject(id, dto, user);
  }

  // Owner or admin; ownership is checked in the service.
  @Patch(':id/cancel')
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelBookingDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.bookings.cancel(id, dto, user);
  }
}

@Controller('calendar')
export class CalendarController {
  constructor(private readonly bookings: BookingsService) {}

  @Get()
  get(@Query() q: CalendarQueryDto) {
    return this.bookings.calendar(q);
  }
}

@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class AdminController {
  constructor(private readonly bookings: BookingsService) {}

  @Get('stats')
  stats() {
    return this.bookings.stats();
  }
}