import { IsDateString, IsOptional, Matches } from 'class-validator';
import { DATE_RE } from '../../bookings/dto/create-booking.dto';

// GET /rooms/:id/blocks?from=&to= (from defaults to today)
export class BlockQueryDto {
  @IsOptional()
  @Matches(DATE_RE, { message: 'from harus berformat yyyy-MM-dd' })
  @IsDateString({ strict: true })
  from?: string;

  @IsOptional()
  @Matches(DATE_RE, { message: 'to harus berformat yyyy-MM-dd' })
  @IsDateString({ strict: true })
  to?: string;
}
