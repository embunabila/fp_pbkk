import { Transform } from 'class-transformer';
import {
  IsArray, IsBoolean, IsDateString, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateIf,
} from 'class-validator';
import { DATE_RE, TIME_RE } from '../../bookings/dto/create-booking.dto';
import { trim } from '../../common/transforms';

export class CreateRoomBlockDto {
  @Matches(DATE_RE, { message: 'dateFrom harus berformat yyyy-MM-dd' })
  @IsDateString({ strict: true })
  dateFrom: string;

  @Matches(DATE_RE, { message: 'dateTo harus berformat yyyy-MM-dd' })
  @IsDateString({ strict: true })
  dateTo: string;

  // true = the whole opening hours (07:00-21:00); startTime/endTime are then ignored.
  @IsOptional()
  @IsBoolean()
  allDay?: boolean;

  @ValidateIf((o: CreateRoomBlockDto) => !o.allDay)
  @Matches(TIME_RE, { message: 'startTime harus berformat HH:mm' })
  startTime?: string;

  @ValidateIf((o: CreateRoomBlockDto) => !o.allDay)
  @Matches(TIME_RE, { message: 'endTime harus berformat HH:mm' })
  endTime?: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reason: string;

  // Second step: the admin agreed to cancel the bookings listed in expectedIds.
  @IsOptional()
  @IsBoolean()
  confirm?: boolean;

  @ValidateIf((o: CreateRoomBlockDto) => o.confirm === true)
  @IsArray()
  @IsUUID('all', { each: true })
  expectedIds?: string[];
}
