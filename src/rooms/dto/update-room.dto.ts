import { Transform, Type } from 'class-transformer';
import { IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Min } from 'class-validator';
import { USER_TYPES, type UserTypeValue } from '../../auth/dto/register.dto';
import { toStringArray } from '../../common/transforms';

export class UpdateRoomDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  building?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  capacity?: number;

  @IsOptional()
  @Transform(toStringArray)
  @IsArray()
  @IsString({ each: true })
  facilities?: string[];

  // Categories that may book the room. Empty list = everyone. Multipart sends "DOSEN,TENDIK" or "".
  @IsOptional()
  @Transform(toStringArray)
  @IsArray()
  @IsIn(USER_TYPES, { each: true, message: 'allowedUserTypes hanya boleh MAHASISWA, DOSEN, atau TENDIK' })
  allowedUserTypes?: UserTypeValue[];

  // isActive is not here on purpose: deactivating goes through POST /rooms/:id/deactivate,
  // so it cannot skip the confirmation step.
}