import { Transform } from 'class-transformer';
import { IsArray, IsBoolean, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import { trim } from '../../common/transforms';

// POST /rooms/:id/deactivate. Same two-step confirmation as a room block.
export class DeactivateRoomDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Alasan wajib diisi' })
  @MaxLength(200)
  reason: string;

  // true = the admin agreed to release the bookings listed in step 1
  @IsOptional()
  @IsBoolean()
  confirm?: boolean;

  @ValidateIf((o: DeactivateRoomDto) => o.confirm === true)
  @IsArray()
  @IsUUID('all', { each: true })
  expectedIds?: string[];
}
