import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsOptional, IsString, MinLength } from 'class-validator';
import { toLowerTrim, trim } from '../../common/transforms';

export class RegisterDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  name: string;

  @Transform(toLowerTrim)
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(8)
  password: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  organization: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  phone?: string;
}