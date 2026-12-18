import { ApiProperty } from "@nestjs/swagger";
import { IsMongoId, IsNotEmpty, IsNumber, IsOptional, IsString, Max, Min } from "class-validator";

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
}