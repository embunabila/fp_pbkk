import { Transform, Type } from 'class-transformer';
import { IsArray, IsDateString, IsIn, IsInt, IsOptional, IsString, Matches, Min } from 'class-validator';
import { USER_TYPES, type UserTypeValue } from '../../auth/dto/register.dto';
import { DATE_RE, TIME_RE } from '../../bookings/dto/create-booking.dto';
import { toStringArray } from '../../common/transforms';

// GET /rooms/available?date=&startTime=&endTime=&participants=&facilities=AC,Proyektor&building=
export class AvailableRoomsQueryDto {
  @Matches(DATE_RE, { message: 'date harus berformat yyyy-MM-dd' })
  @IsDateString({ strict: true })
  date: string;

  @Matches(TIME_RE, { message: 'startTime harus berformat HH:mm' })
  startTime: string;

  @Matches(TIME_RE, { message: 'endTime harus berformat HH:mm' })
  endTime: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  participants: number;

  @IsOptional()
  @Transform(toStringArray)
  @IsArray()
  @IsString({ each: true })
  facilities?: string[];

  @IsOptional()
  @IsString()
  building?: string;

  // Sent by the search page for a signed-in borrower: hides rooms their category may not book.
  @IsOptional()
  @IsIn(USER_TYPES)
  userType?: UserTypeValue;
}
