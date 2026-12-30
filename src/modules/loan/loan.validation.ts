import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsIn, IsMongoId, IsNotEmpty, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from "class-validator";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Checks text as it was sent: the server otherwise turns an object into "[object Object]" before checking */
const AsSent = () => Transform(({ obj, key }) => obj[key]);

/** "I lent Cara $1,000" or "I borrowed $50 from Mum": a housemate (person) or a name */
export class AddLoanDto {
    @ApiProperty({ example: "lent", required: false, enum: ["lent", "borrowed"], description: "Which way the money went (default lent)" })
    @IsOptional()
    @IsIn(["lent", "borrowed"], { message: "Direction must be lent or borrowed" })
    direction?: "lent" | "borrowed";

    @ApiProperty({ example: "67f8f074d8a2b96fbcf69c04", required: false, description: "A housemate" })
    @IsOptional()
    @IsMongoId({ message: "Person must be a valid Mongo ID" })
    person?: string;

    /** App versions from before: the housemate they lent to */
    @ApiProperty({ required: false, description: "Same as person (older app versions)" })
    @IsOptional()
    @IsMongoId({ message: "Borrower must be a valid Mongo ID" })
    borrower?: string;

    @ApiProperty({ example: "Mum", required: false, description: "Someone outside the app (instead of person)" })
    @IsOptional()
    @AsSent()
    @IsString({ message: "Name must be text" })
    @MaxLength(60, { message: "Name must be at most 60 characters" })
    name?: string;

    @ApiProperty({ example: 1000 })
    @IsNumber({}, { message: "Amount must be a number" })
    @Min(0.01, { message: "Amount must be greater than 0" })
    @Max(1000000, { message: "Amount must be at most $1,000,000" })
    @IsNotEmpty({ message: "Amount is required" })
    amount: number;

    @ApiProperty({ example: "For rent", required: false })
    @IsOptional()
    @AsSent()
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

/** The person who added the loan changes it */
export class EditLoanDto {
    @ApiProperty({ example: 900, required: false })
    @IsOptional()
    @IsNumber({}, { message: "Amount must be a number" })
    @Min(0.01, { message: "Amount must be greater than 0" })
    @Max(1000000, { message: "Amount must be at most $1,000,000" })
    amount?: number;

    @ApiProperty({ example: "For rent", required: false })
    @IsOptional()
    @AsSent()
    @IsString({ message: "Notes must be a string" })
    @MaxLength(200, { message: "Notes must be at most 200 characters" })
    notes?: string;

    @ApiProperty({ example: "2027-03-01", required: false })
    @IsOptional()
    @ValidateIf((_o, v) => v !== null)
    @Matches(DAY, { message: "Pay back by must be a date (YYYY-MM-DD)" })
    dueDate?: string | null;

    @ApiProperty({ example: "Mum", required: false, description: "The other person's name (a loan with someone outside the app)" })
    @IsOptional()
    @AsSent()
    @IsString({ message: "Name must be text" })
    @MaxLength(60, { message: "Name must be at most 60 characters" })
    name?: string;
}

/** A payment: money paid back on the loan (counts at once) */
export class PaybackDto {
    @ApiProperty({ example: 200 })
    @IsNumber({}, { message: "Amount must be a number" })
    @Min(0.01, { message: "Amount must be greater than 0" })
    @Max(1000000, { message: "Amount must be at most $1,000,000" })
    @IsNotEmpty({ message: "Amount is required" })
    amount: number;

    @ApiProperty({ example: "Cash", required: false })
    @IsOptional()
    @AsSent()
    @IsString({ message: "Notes must be a string" })
    @MaxLength(200, { message: "Notes must be at most 200 characters" })
    notes?: string;

    @ApiProperty({ example: "2027-01-02", required: false, description: "The day it was paid (default today)" })
    @IsOptional()
    @Matches(DAY, { message: "The date must be a day (YYYY-MM-DD)" })
    date?: string;
}

/** Changing a payment: any of these */
export class EditPaybackDto {
    @ApiProperty({ example: 150, required: false })
    @IsOptional()
    @IsNumber({}, { message: "Amount must be a number" })
    @Min(0.01, { message: "Amount must be greater than 0" })
    @Max(1000000, { message: "Amount must be at most $1,000,000" })
    amount?: number;

    @ApiProperty({ example: "Cash", required: false })
    @IsOptional()
    @AsSent()
    @IsString({ message: "Notes must be a string" })
    @MaxLength(200, { message: "Notes must be at most 200 characters" })
    notes?: string;

    @ApiProperty({ example: "2027-01-02", required: false })
    @IsOptional()
    @Matches(DAY, { message: "The date must be a day (YYYY-MM-DD)" })
    date?: string;
}

/** "Tell Cara it's wrong": a message to the person who added the loan */
export class WrongDto {
    @ApiProperty({ example: "It was $100, not $1,000", required: false })
    @IsOptional()
    @AsSent()
    @IsString({ message: "Message must be text" })
    @MaxLength(200, { message: "Message must be at most 200 characters" })
    message?: string;
}
