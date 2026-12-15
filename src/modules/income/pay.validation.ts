import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';
import { PayFrequency } from './pay.model';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class AddPayDto {
  @ApiProperty({ example: 'Woolworths' })
  @IsString() @IsNotEmpty({ message: 'Give the pay a name' })
  @MinLength(3, { message: 'The name needs at least 3 letters' })
  @MaxLength(30, { message: 'The name can be up to 30 letters' })
  name: string;

  @ApiProperty({ example: 1800 })
  @IsNumber({}, { message: 'Amount must be a number' })
  @Min(0.01, { message: 'Amount must be more than 0' })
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
  @IsOptional() @IsString()
  @MinLength(3, { message: 'The name needs at least 3 letters' })
  @MaxLength(30, { message: 'The name can be up to 30 letters' })
  name?: string;

  @ApiProperty({ required: false, description: 'Changes the paydays still ahead only' })
  @IsOptional() @IsNumber({}, { message: 'Amount must be a number' }) @Min(0.01, { message: 'Amount must be more than 0' })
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
  @IsOptional() @IsNumber({}, { message: 'Amount must be a number' }) @Min(0.01, { message: 'Amount must be more than 0' })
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
