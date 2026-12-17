import {
  Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../auth/decorators';
import { JwtAuthGuard } from '../auth/guards';
import type { AuthUser } from '../auth/types';
import { pdfUpload } from '../common/upload';
import { BookingsService } from './bookings.service';
import { CalendarQueryDto, MyBookingsQueryDto } from './dto/booking-query.dto';
import { CreateBookingDto } from './dto/create-booking.dto';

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

  // Harus ditulis sebelum ':id', supaya "me" tidak dianggap sebagai id.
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
}

@Controller('calendar')
export class CalendarController {
  constructor(private readonly bookings: BookingsService) {}

  @Get()
  get(@Query() q: CalendarQueryDto) {
    return this.bookings.calendar(q);
  }
}