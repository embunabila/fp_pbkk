import { Module } from '@nestjs/common';
import { AdminController, BookingsController, CalendarController } from './bookings.controller';
import { BookingsService } from './bookings.service';

@Module({
  controllers: [BookingsController, CalendarController, AdminController],
  providers: [BookingsService],
})
export class BookingsModule {}