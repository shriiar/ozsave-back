import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsMongoId,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { Types } from 'mongoose';
import { IncomeSource, IncomeStatus, IncomeType } from './income.model';

class FileDto {
  @ApiProperty({ example: 'file_123' })
  @IsString({ message: 'File ID must be a string' })
  @IsNotEmpty({ message: 'File ID is required' })
  id: string;

  @ApiProperty({ example: 'payslip.pdf' })
  @IsString({ message: 'File name must be a string' })
  @IsNotEmpty({ message: 'File name is required' })
  name: string;

  @ApiProperty({ example: 'application/pdf' })
  @IsString({ message: 'MIME type must be a string' })
  @IsNotEmpty({ message: 'MIME type is required' })
  mimeType: string;

  @ApiProperty({ example: 524288 })
  @IsNumber({}, { message: 'File size must be a number' })
  size: number;
}

export class AddIncomeDto {
  // The phone's own tag for this income: sent again (the first answer got lost, or "Try again"),
  // the same tag from the same person is added only once
  @ApiProperty({ example: 'c_lq2x9a_7f3k', required: false })
  @IsOptional()
  @IsString({ message: 'clientId must be a string' })
  @MaxLength(64, { message: 'clientId must be at most 64 characters' })
  @Matches(/^[A-Za-z0-9_-]+$/, { message: 'clientId can only have letters, numbers, - and _' })
  clientId?: string;

  @ApiProperty({ example: 'Woolworths Pay' })
  @IsString({ message: 'Income name must be a string' })
  @IsNotEmpty({ message: 'Income name is required' })
  @MinLength(3, { message: 'Income name must be at least 3 characters long' })
  @MaxLength(30, { message: 'Income name must be at most 30 characters long' })
  name: string;

  @ApiProperty({ example: 450.75 })
  @IsNumber({}, { message: 'Amount must be a number' })
  @Min(0.01, { message: 'Amount must be greater than 0' })
  @IsNotEmpty({ message: 'Amount is required' })
  amount: number;

  @ApiProperty({ example: '2025-12-23T00:00:00.000Z', required: false })
  @IsOptional()
  @IsString({ message: 'Date must be a valid date string' })
  date?: string;

  @ApiProperty({ required: false, enum: IncomeSource, example: IncomeSource.manual })
  @IsOptional()
  @IsEnum(IncomeSource, { message: 'source must be manual, import, or estimate' })
  source?: IncomeSource;

  @ApiProperty({ required: false, enum: IncomeType, example: IncomeType.tfn })
  @IsOptional()
  @IsEnum(IncomeType, { message: 'incomeType must be tfn, abn, or cash' })
  incomeType?: IncomeType;

  @ApiProperty({ required: false, example: ['salary', 'tfn'], type: [String] })
  @IsOptional()
  @IsArray({ message: 'tags must be an array' })
  @ArrayMaxSize(20, { message: 'tags cannot exceed 20 items' })
  @IsString({ each: true, message: 'Each tag must be a string' })
  @MaxLength(24, { each: true, message: 'Each tag must be at most 24 chars' })
  tags?: string[];

  @ApiProperty({ example: 'Weekly pay after tax', required: false })
  @IsOptional()
  @IsString({ message: 'Notes must be a string' })
  @MaxLength(500, { message: 'Notes must be at most 500 characters long' })
  notes?: string;
}

export class EditIncomeDto {
  @ApiProperty({ example: 'Ikon', required: false })
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(30)
  name?: string;

  @ApiProperty({ required: false, example: 1200 })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  amount?: number;

  @ApiProperty({ example: '2023-10-01T00:00:00.000Z', required: false })
  @IsOptional()
  @IsString({ message: 'Date must be a valid date string' })
  date?: string; // make it truly optional

  @ApiProperty({
    required: false,
    enum: IncomeStatus,
    example: IncomeStatus.confirmed,
  })
  @IsOptional()
  @IsEnum(IncomeStatus, {
    message: 'status must be one of: confirmed, pending, ignored',
  })
  status?: IncomeStatus;

  @ApiProperty({
    required: false,
    enum: IncomeSource,
    example: IncomeSource.manual,
  })
  @IsOptional()
  @IsEnum(IncomeSource, {
    message: 'source must be one of: manual, import, estimate',
  })
  source?: IncomeSource;

  @ApiProperty({
    required: false,
    enum: IncomeType,
    example: IncomeType.tfn,
  })
  @IsOptional()
  @IsEnum(IncomeType, {
    message: 'incomeType must be one of: tfn, abn, cash',
  })
  incomeType?: IncomeType;

  @ApiProperty({ required: false, example: ['salary', 'side-hustle'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  notes?: string;
}