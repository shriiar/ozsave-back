import { ApiProperty } from "@nestjs/swagger";
import { IsMongoId, IsNotEmpty, IsNumber, IsOptional, IsString, Matches, Max, Min } from "class-validator";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class AddSettlementDto {

    @ApiProperty({ example: 2.5 })
    @IsNumber({}, { message: 'Amount must be a number' })
    @Min(0.01, { message: 'Amount must be greater than 0' })
    @Max(1000000, { message: 'Amount must be at most $1,000,000' })
    @IsNotEmpty({ message: 'Amount is required' })
    amount: number;

    @ApiProperty({ example: '67f8f074d8a2b96fbcf69c04' })
    @IsMongoId({ message: 'PayTo must be a valid Mongo ID' })
    @IsNotEmpty({ message: 'PayTo is required' })
    payTo: string;

    @ApiProperty({ example: 'Shared kitchen essentials', required: false })
    @IsOptional()
    @IsString({ message: 'Notes must be a string' })
    notes?: string;

    @ApiProperty({ example: '2026-12-30', required: false, description: 'The day it was paid (default today)' })
    @IsOptional()
    @Matches(DAY, { message: 'The date must be a day (YYYY-MM-DD)' })
    date?: string;
}

export class EditSettlementDto {

    @ApiProperty({ example: 2.5 })
    @IsNumber({}, { message: 'Amount must be a number' })
    @Min(0.01, { message: 'Amount must be greater than 0' })
    @Max(1000000, { message: 'Amount must be at most $1,000,000' })
    @IsOptional()
    amount?: number;

    @ApiProperty({ example: 'Shared kitchen essentials', required: false })
    @IsOptional()
    @IsString({ message: 'Notes must be a string' })
    notes?: string;

    @ApiProperty({ example: '2026-12-30', required: false, description: 'The day it was paid (default today)' })
    @IsOptional()
    @Matches(DAY, { message: 'The date must be a day (YYYY-MM-DD)' })
    date?: string;
}

/** The person owed records money they got ("Ben paid me $40"): counts straight away */
export class ReceivedSettlementDto {

    @ApiProperty({ example: 40 })
    @IsNumber({}, { message: 'Amount must be a number' })
    @Min(0.01, { message: 'Amount must be greater than 0' })
    @Max(1000000, { message: 'Amount must be at most $1,000,000' })
    @IsNotEmpty({ message: 'Amount is required' })
    amount: number;

    @ApiProperty({ example: '67f8f074d8a2b96fbcf69c04', description: 'Who paid you' })
    @IsMongoId({ message: 'From must be a valid Mongo ID' })
    @IsNotEmpty({ message: 'From is required' })
    from: string;

    @ApiProperty({ example: 'Cash', required: false })
    @IsOptional()
    @IsString({ message: 'Notes must be a string' })
    notes?: string;

    @ApiProperty({ example: '2026-12-30', required: false, description: 'The day you got it (default today)' })
    @IsOptional()
    @Matches(DAY, { message: 'The date must be a day (YYYY-MM-DD)' })
    date?: string;
}
