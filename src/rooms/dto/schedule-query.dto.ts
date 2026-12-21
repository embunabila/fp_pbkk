import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

// GET /rooms/:id/schedule?days=7
export class ScheduleQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(14)
  days?: number;
}

// GET /rooms/status-now?building=
export class StatusNowQueryDto {
  @IsOptional()
  @IsString()
  building?: string;
}
