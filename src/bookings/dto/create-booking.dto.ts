import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsNotEmpty, IsString, IsUUID, Matches, MaxLength, Min } from 'class-validator';

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export class CreateBookingDto {
  @IsUUID()
  roomId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  activity: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  organization: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  participants: number;

  @Matches(DATE_RE, { message: 'date harus berformat yyyy-MM-dd' })
  @IsDateString({ strict: true })
  date: string;

  @Matches(TIME_RE, { message: 'startTime harus berformat HH:mm' })
  startTime: string;

  @Matches(TIME_RE, { message: 'endTime harus berformat HH:mm' })
  endTime: string;
}