import { Transform } from 'class-transformer';
import {
  IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, MinLength, ValidateBy, ValidationArguments,
} from 'class-validator';
import { toLowerTrim, trim } from '../../common/transforms';

export const USER_TYPES = ['MAHASISWA', 'DOSEN', 'TENDIK'] as const;
export type UserTypeValue = (typeof USER_TYPES)[number];

// NRP: exactly 10 digits. NIP/NPP: 8-20 digits (non-civil-servant staff use a different format than the 18-digit NIP).
const ID_PATTERNS: Record<UserTypeValue, RegExp> = {
  MAHASISWA: /^\d{10}$/,
  DOSEN: /^\d{8,20}$/,
  TENDIK: /^\d{8,20}$/,
};

// The valid format of idNumber depends on userType, so it is checked against the whole object.
function IsIdNumberForUserType() {
  return ValidateBy({
    name: 'isIdNumberForUserType',
    validator: {
      validate: (value: unknown, args?: ValidationArguments) => {
        const pattern = ID_PATTERNS[(args?.object as RegisterDto).userType];
        return typeof value === 'string' && !!pattern && pattern.test(value);
      },
      defaultMessage: (args?: ValidationArguments) =>
        (args?.object as RegisterDto).userType === 'MAHASISWA'
          ? 'NRP harus 10 digit angka'
          : 'NIP/NPP harus 8 sampai 20 digit angka',
    },
  });
}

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

  @IsIn(USER_TYPES, { message: 'userType harus MAHASISWA, DOSEN, atau TENDIK' })
  userType: UserTypeValue;

  @Transform(trim)
  @IsIdNumberForUserType()
  idNumber: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  phone?: string;
}
