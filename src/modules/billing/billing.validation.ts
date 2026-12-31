import { ApiProperty } from '@nestjs/swagger';
import {
    ArrayMinSize,
    ArrayUnique,
    Max,
    IsArray,
    IsEnum,
    IsMongoId,
    IsNotEmpty,
    IsNumber,
    IsOptional,
    IsString,
    MaxLength,
    Min,
    MinLength,
    ValidateNested,
    Matches,
} from 'class-validator';
import { Type } from 'class-transformer';
import { Types } from 'mongoose';
import { CostCategory } from '../cost/cost.interface';
import { StrictBoolean } from '../../common/decorators/strict-boolean.decorator';
import { AsSent, IfSent } from '../../common/decorators/as-sent.decorator';

// Keep enum consistent with your Billing schema
export enum BillingFrequency {
    weekly = 'weekly',
    monthly = 'monthly',
    yearly = 'yearly',
}

class BillingFileDto {
    @ApiProperty({ example: 'file_123' })
    @IsString({ message: 'File ID must be a string' })
    @IsNotEmpty({ message: 'File ID is required' })
    id: string;

    @ApiProperty({ example: 'receipt.jpg' })
    @AsSent()
    @IsString({ message: 'File name must be a string' })
    @IsNotEmpty({ message: 'File name is required' })
    name: string;

    @ApiProperty({ example: 'image/jpeg' })
    @IsString({ message: 'MIME type must be a string' })
    @IsNotEmpty({ message: 'MIME type is required' })
    mimeType: string;

    @ApiProperty({ example: 524288 })
    @IsNumber({}, { message: 'File size must be a number' })
    size: number;
}

/**
 * ADD BILLING
 */
export class AddBillingDto {
    @ApiProperty({ example: 'iCloud Storage' })
    @AsSent()
    @IsString({ message: 'Billing name must be a string' })
    @IsNotEmpty({ message: 'Billing name is required' })
    @MinLength(3, { message: 'Billing name must be at least 3 characters long' })
    @MaxLength(20, { message: 'Billing name must be at most 20 characters long' })
    name: string;

    @ApiProperty({ example: 2.99 })
    @Min(0.01, { message: 'Amount must be greater than 0' })
    @Max(1000000, { message: 'Amount must be at most $1,000,000' })
    @IsNotEmpty({ message: 'Amount is required' })
    @IsNumber({}, { message: 'Amount must be a number' })
    amount: number;

    @IsEnum(CostCategory)
    @ApiProperty({
        enum: CostCategory,
        example: CostCategory.groceries
    })
    category: CostCategory;

    @ApiProperty({
        example: BillingFrequency.monthly,
        enum: BillingFrequency,
    })
    @IsEnum(BillingFrequency, {
        message: 'Frequency must be one of: weekly, monthly, yearly',
    })
    frequency: BillingFrequency;

    @ApiProperty({
        example: '2025-12-01T00:00:00.000Z',
        description: 'When this billing starts (first charge date anchor)',
    })
    @IsString({ message: 'startDate must be a valid date string' })
    @IsNotEmpty({ message: 'startDate is required' })
    startDate: string;

    @ApiProperty({
        example: '2026-12-01T00:00:00.000Z',
        required: false,
        description: 'Optional end date; after this no more charges are created',
    })
    @IsOptional()
    @IsString({ message: 'endDate must be a valid date string' })
    endDate?: string;

    // Leave out paidBy and sharedBy for a bill that's only yours
    @ApiProperty({ example: '67f8f074d8a2b96fbcf69c04', required: false, description: 'Defaults to you' })
    @IsOptional()
    @IsMongoId({ message: 'PaidBy must be a valid Mongo ID' })
    paidBy?: string;

    @ApiProperty({
        example: ['67f8f074d8a2b96fbcf69c04', '684e997c12adca8d67558b6a'],
        description: 'Users sharing this billing charge. Defaults to just you',
        required: false,
    })
    @IsOptional()
    @IsArray({ message: 'sharedBy must be an array' })
    @ArrayUnique((id: any) => String(id).toLowerCase(), { message: 'Each person can be on the split only once' })
    @ArrayMinSize(1, {
        message: 'At least one user must be included in sharedBy',
    })
    @IsMongoId({
        each: true,
        message: 'Each ID in sharedBy must be a valid Mongo ID',
    })
    sharedBy?: string[];

    @ApiProperty({ type: [BillingFileDto], required: false })
    @IsOptional()
    @IsArray({ message: 'Files must be an array' })
    @ValidateNested({ each: true })
    @Type(() => BillingFileDto)
    files?: BillingFileDto[];

    @ApiProperty({
        example: 'Shared Netflix subscription',
        required: false,
    })
    @IsOptional()
    @MaxLength(500, { message: 'Notes must be at most 500 characters long' })
    @IsString({ message: 'Notes must be a string' })
    notes?: string;

    // The phone's own tag for this new bill. The phone shows a bill the moment you tap Save and sends it in
    // the background; if that send is repeated (the answer got lost, or "Try again"), a bill you already
    // added with this tag isn't added a second time.
    @ApiProperty({ example: 'c_lq2x9a_7f3k', required: false })
    @IsOptional()
    @IsString({ message: 'clientId must be a string' })
    @MaxLength(64, { message: 'clientId must be at most 64 characters' })
    @Matches(/^[A-Za-z0-9_-]+$/, { message: 'clientId can only have letters, numbers, - and _' })
    clientId?: string;

    @ApiProperty({
        example: true,
        required: false,
        description: 'Set false to create it as paused. Defaults to true.',
    })
    @StrictBoolean({ optional: true, message: 'isActive must be a boolean value' })
    isActive?: boolean;
}

/**
 * EDIT BILLING
 * All fields optional – only send what you want to change.
 */
export class EditBillingDto {
    @ApiProperty({ example: 'Netflix 4K', required: false })
    @AsSent()
    @IsOptional()
    @IsString({ message: 'Billing name must be a string' })
    @MinLength(3, { message: 'Billing name must be at least 3 characters long' })
    @MaxLength(20, { message: 'Billing name must be at most 20 characters long' })
    name?: string;

    @ApiProperty({ example: 19.99, required: false })
    @IfSent()
    @Min(0.01, { message: 'Amount must be greater than 0' })
    @Max(1000000, { message: 'Amount must be at most $1,000,000' })
    @IsNumber({}, { message: 'Amount must be a number' })
    amount?: number;

    @IsEnum(CostCategory)
    @IfSent()
    @ApiProperty({
        enum: CostCategory,
        example: CostCategory.groceries
    })
    category?: CostCategory;

    @ApiProperty({
        example: '2025-12-31',
        required: false,
        description: 'Optional end date in YYYY-MM-DD (or ISO) format',
    })
    @IsOptional()
    @IsString({ message: 'endDate must be a valid date string' })
    endDate?: string | null;

    @ApiProperty({
        example: true,
        required: false,
        description: 'Set to false to pause the subscription',
    })
    @StrictBoolean({ optional: true, message: 'isActive must be a boolean value' })
    isActive?: boolean;

    @ApiProperty({
        example: '67f8f074d8a2b96fbcf69c04',
        required: false,
    })
    @IsOptional()
    @IsMongoId({ message: 'paidBy must be a valid Mongo ID' })
    paidBy?: string | Types.ObjectId;

    @ApiProperty({
        example: ['67f8f074d8a2b96fbcf69c04', '684e997c12adca8d67558b6a'],
        required: false,
        description: 'Users sharing this billing going forward',
    })
    @IsOptional()
    @IsArray({ message: 'sharedBy must be an array' })
    @ArrayUnique((id: any) => String(id).toLowerCase(), { message: 'Each person can be on the split only once' })
    @ArrayMinSize(1, { message: 'At least one user must be included in sharedBy' })
    @IsMongoId({
        each: true,
        message: 'Each ID in sharedBy must be a valid Mongo ID',
    })
    sharedBy?: (string | Types.ObjectId)[];

    @ApiProperty({
        example: '2026-08-15T00:00:00.000Z',
        required: false,
        description: 'Override the next billing run date. Must be tomorrow or a future date.',
    })
    @IsOptional()
    @IsString({ message: 'nextRunAt must be a valid date string' })
    nextRunAt?: string;

    @ApiProperty({
        example: 'Shared internet for flat',
        required: false,
    })
    @IsOptional()
    @MaxLength(500, { message: 'Notes must be at most 500 characters long' })
    @IsString({ message: 'Notes must be a string' })
    notes?: string;
}