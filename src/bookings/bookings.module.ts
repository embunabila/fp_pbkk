import { Module } from '@nestjs/common';
import { BookingsController, CalendarController } from './bookings.controller';
import { BookingsService } from './bookings.service';

@Module({
  controllers: [BookingsController, CalendarController],
  providers: [BookingsService],
})
export class BookingsModule {}