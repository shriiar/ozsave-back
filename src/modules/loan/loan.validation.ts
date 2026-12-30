import { ApiProperty } from "@nestjs/swagger";
import { IsMongoId, IsNotEmpty, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from "class-validator";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class AddLoanDto {
    @ApiProperty({ example: "67f8f074d8a2b96fbcf69c04", description: "The housemate the money was lent to" })
    @IsMongoId({ message: "Borrower must be a valid Mongo ID" })
    @IsNotEmpty({ message: "Borrower is required" })
    borrower: string;

    @ApiProperty({ example: 1000 })
    @IsNumber({}, { message: "Amount must be a number" })
    @Min(0.01, { message: "Amount must be greater than 0" })
    @Max(1000000, { message: "Amount must be at most $1,000,000" })
    @IsNotEmpty({ message: "Amount is required" })
    amount: number;

    @ApiProperty({ example: "For rent", required: false })
    @IsOptional()
    @IsString({ message: "Notes must be a string" })
    @MaxLength(200, { message: "Notes must be at most 200 characters" })
    notes?: string;

    @ApiProperty({ example: "2027-03-01", required: false, description: "Pay back by (a day), or null" })
    @IsOptional()
    @ValidateIf((_o, v) => v !== null)
    @Matches(DAY, { message: "Pay back by must be a date (YYYY-MM-DD)" })
    dueDate?: string | null;

    @ApiProperty({ required: false, example: "c_lq2x9a_7f3k" })
    @IsOptional()
    @IsString({ message: "clientId must be a string" })
    @MaxLength(64, { message: "clientId must be at most 64 characters" })
    @Matches(/^[A-Za-z0-9_-]+$/, { message: "clientId can only have letters, numbers, - and _" })
    clientId?: string;
}

/** The lender changes a loan the borrower hasn't confirmed yet (it's sent to them again) */
export class EditLoanDto {
    @ApiProperty({ example: 900, required: false })
    @IsOptional()
    @IsNumber({}, { message: "Amount must be a number" })
    @Min(0.01, { message: "Amount must be greater than 0" })
    @Max(1000000, { message: "Amount must be at most $1,000,000" })
    amount?: number;

    @ApiProperty({ example: "For rent", required: false })
    @IsOptional()
    @IsString({ message: "Notes must be a string" })
    @MaxLength(200, { message: "Notes must be at most 200 characters" })
    notes?: string;

    @ApiProperty({ example: "2027-03-01", required: false })
    @IsOptional()
    @ValidateIf((_o, v) => v !== null)
    @Matches(DAY, { message: "Pay back by must be a date (YYYY-MM-DD)" })
    dueDate?: string | null;
}

/** A payback: the borrower says they paid, or the lender records that they got it */
export class PaybackDto {
    @ApiProperty({ example: 200 })
    @IsNumber({}, { message: "Amount must be a number" })
    @Min(0.01, { message: "Amount must be greater than 0" })
    @Max(1000000, { message: "Amount must be at most $1,000,000" })
    @IsNotEmpty({ message: "Amount is required" })
    amount: number;

    @ApiProperty({ example: "Cash", required: false })
    @IsOptional()
    @IsString({ message: "Notes must be a string" })
    @MaxLength(200, { message: "Notes must be at most 200 characters" })
    notes?: string;
}
