import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsString } from 'class-validator';
import { toLowerTrim } from '../../common/transforms';

export class LoginDto {
  @Transform(toLowerTrim)
  @IsEmail()
  email: string;

  @IsString()
  @IsNotEmpty()
  password: string;
}