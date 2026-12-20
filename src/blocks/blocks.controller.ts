import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import { JwtAuthGuard, RolesGuard } from '../auth/guards';
import type { AuthUser } from '../auth/types';
import { BlocksService } from './blocks.service';
import { BlockQueryDto } from './dto/block-query.dto';
import { CreateRoomBlockDto } from './dto/create-room-block.dto';

@Controller()
export class BlocksController {
  constructor(private readonly blocks: BlocksService) {}

  // 409 + `affected` when bookings would be hit and the admin has not confirmed yet.
  @Post('rooms/:id/blocks')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  create(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateRoomBlockDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.blocks.create(id, dto, user);
  }

  // Public: a block reason contains no personal data.
  @Get('rooms/:id/blocks')
  findForRoom(@Param('id', ParseUUIDPipe) id: string, @Query() q: BlockQueryDto) {
    return this.blocks.findForRoom(id, q);
  }

  @Delete('room-blocks/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.blocks.remove(id);
  }
}
