import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class RejectBookingDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}