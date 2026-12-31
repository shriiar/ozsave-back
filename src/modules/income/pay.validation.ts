import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { PayFrequency } from './pay.model';
import { AsSent, IfSent } from '../../common/decorators/as-sent.decorator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class AddPayDto {
  // The phone's own tag for this pay: sent again (the first answer got lost, or "Try again"),
  // the same tag from the same person sets the pay up only once (a second one would double every payday)
  @ApiProperty({ example: 'c_lq2x9a_7f3k', required: false })
  @IsOptional()
  @IsString({ message: 'clientId must be a string' })
  @MaxLength(64, { message: 'clientId must be at most 64 characters' })
  @Matches(/^[A-Za-z0-9_-]+$/, { message: 'clientId can only have letters, numbers, - and _' })
  clientId?: string;

  @ApiProperty({ example: 'Woolworths' })
  @AsSent()
  @IsString() @IsNotEmpty({ message: 'Give the pay a name' })
  @MinLength(3, { message: 'The name needs at least 3 letters' })
  @MaxLength(30, { message: 'The name can be up to 30 letters' })
  name: string;

  @ApiProperty({ example: 1800 })
  @Min(0.01, { message: 'Amount must be more than 0' })
  @Max(1000000, { message: 'Amount must be at most $1,000,000' })
  @IsNumber({}, { message: 'Amount must be a number' })
  amount: number;

  @ApiProperty({ enum: PayFrequency, example: PayFrequency.fortnightly })
  @IsEnum(PayFrequency, { message: 'How often must be weekly, fortnightly or monthly' })
  frequency: PayFrequency;

  @ApiProperty({ example: '2026-12-18', description: 'The next payday, YYYY-MM-DD' })
  @Matches(DAY, { message: 'Next payday must be a date like 2026-12-18' })
  nextPayday: string;

  @ApiProperty({ required: false })
  @IsOptional() @IsString() @MaxLength(500, { message: 'Notes can be up to 500 letters' })
  notes?: string | null;
}

export class EditPayDto {
  @ApiProperty({ required: false })
  @AsSent()
  @IsOptional() @IsString()
  @MinLength(3, { message: 'The name needs at least 3 letters' })
  @MaxLength(30, { message: 'The name can be up to 30 letters' })
  name?: string;

  @ApiProperty({ required: false, description: 'Changes the paydays still ahead only' })
  @IfSent()
  @Min(0.01, { message: 'Amount must be more than 0' })
  @Max(1000000, { message: 'Amount must be at most $1,000,000' })
  @IsNumber({}, { message: 'Amount must be a number' })
  amount?: number;

  @ApiProperty({ required: false, enum: PayFrequency })
  @IsOptional() @IsEnum(PayFrequency, { message: 'How often must be weekly, fortnightly or monthly' })
  frequency?: PayFrequency;

  @ApiProperty({ required: false, example: '2026-12-18' })
  @IsOptional() @Matches(DAY, { message: 'Next payday must be a date like 2026-12-18' })
  nextPayday?: string;

  @ApiProperty({ required: false })
  @IsOptional() @IsString() @MaxLength(500, { message: 'Notes can be up to 500 letters' })
  notes?: string | null;
}

/** "It arrived": optionally a different amount or day, and a note */
export class ConfirmIncomeDto {
  @ApiProperty({ required: false, example: 1640 })
  @IfSent()
  @Min(0.01, { message: 'Amount must be more than 0' })
  @Max(1000000, { message: 'Amount must be at most $1,000,000' })
  @IsNumber({}, { message: 'Amount must be a number' })
  amount?: number;

  @ApiProperty({ required: false, example: '2026-12-19' })
  @IsOptional() @Matches(DAY, { message: 'Date must look like 2026-12-19' })
  date?: string;

  @ApiProperty({ required: false })
  @IsOptional() @IsString() @MaxLength(500, { message: 'Notes can be up to 500 letters' })
  notes?: string | null;
}

export class MissedIncomeDto {
  @ApiProperty({ required: false })
  @IsOptional() @IsString() @MaxLength(500, { message: 'Notes can be up to 500 letters' })
  notes?: string | null;
}
