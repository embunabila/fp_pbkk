import { IsDateString, IsIn, IsOptional, IsString, Matches } from 'class-validator';
import { PaginationDto } from '../../common/pagination.dto';
import { DATE_RE } from './create-booking.dto';

export const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;

// GET /bookings/me?status=&page=&limit=
export class MyBookingsQueryDto extends PaginationDto {
  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];
}

// GET /calendar?date=&building=
export class CalendarQueryDto {
  @Matches(DATE_RE, { message: 'date harus berformat yyyy-MM-dd' })
  @IsDateString({ strict: true })
  date: string;

  @IsOptional()
  @IsString()
  building?: string;
}