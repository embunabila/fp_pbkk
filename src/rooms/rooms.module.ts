import { Module } from '@nestjs/common';
import { RoomPhotosController, RoomsController } from './rooms.controller';
import { RoomsService } from './rooms.service';

@Module({
  controllers: [RoomsController, RoomPhotosController],
  providers: [RoomsService],
})
export class RoomsModule {}