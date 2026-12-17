import { IsDateString, IsIn, IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';
import { DATE_RE } from './create-booking.dto';

export const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;

// GET /bookings/me
export class MyBookingsQueryDto extends PaginationDto {
  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];
}

// GET /bookings (admin)
export class AdminBookingsQueryDto extends MyBookingsQueryDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsUUID()
  roomId?: string;

  @IsOptional()
  @Matches(DATE_RE, { message: 'from harus berformat yyyy-MM-dd' })
  @IsDateString({ strict: true })
  from?: string;

  @IsOptional()
  @Matches(DATE_RE, { message: 'to harus berformat yyyy-MM-dd' })
  @IsDateString({ strict: true })
  to?: string;
}

// GET /calendar
export class CalendarQueryDto {
  @Matches(DATE_RE, { message: 'date harus berformat yyyy-MM-dd' })
  @IsDateString({ strict: true })
  date: string;

  @IsOptional()
  @IsString()
  building?: string;
}