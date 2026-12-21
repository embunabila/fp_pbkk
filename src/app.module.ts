import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { AvailabilityModule } from './availability/availability.module';
import { EventsModule } from './events/events.module';
import { BlocksModule } from './blocks/blocks.module';
import { BookingsModule } from './bookings/bookings.module';
import { CommonModule } from './common/common.module';
import { MailModule } from './mail/mail.module';
import { PagesModule } from './pages/pages.module';
import { PrismaModule } from './prisma/prisma.module';
import { RoomsModule } from './rooms/rooms.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    CommonModule,
    AvailabilityModule,
    MailModule,
    AuthModule,
    RoomsModule,
    BookingsModule,
    BlocksModule,
    EventsModule,
    PagesModule,
  ],
})
export class AppModule {}