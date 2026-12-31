import { ApiProperty } from '@nestjs/swagger';
import {
    ArrayMinSize,
    ArrayUnique,
    Max,
    IsArray,
    IsMongoId,
    IsNotEmpty,
    IsNumber,
    IsOptional,
    IsString,
    MaxLength,
    Min,
    MinLength,
    ValidateNested,
    registerDecorator,
    ValidationArguments,
    ValidationOptions,
    IsEnum,
    Matches,
    ArrayMaxSize
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { isDayInRange } from '../../common/utils/day-check';
import { Types } from 'mongoose';
import { CostCategory } from './cost.interface';
import { StrictBoolean } from '../../common/decorators/strict-boolean.decorator';
import { IfSent } from '../../common/decorators/as-sent.decorator';

/** Most costs one request can add (a long receipt is still well under this) */
export const MAX_COSTS_PER_ADD = 50;
/** Most files on one cost */
export const MAX_FILES = 10;

// Keep a text field as it was sent. The global ValidationPipe's implicit conversion turns anything into
// text first (an object becomes "[object Object]", 12345 becomes "12345"), so IsString would never fail.
const AsSent = () => Transform(({ obj, key }) => obj[key]);

// A cost's date: a real day (no 30 February) from 1 Jan 2000 to a year from today, sent as YYYY-MM-DD or
// with a time like the app sends it (2026-03-01T00:00:00.000Z)
function IsCostDate(validationOptions?: ValidationOptions) {
    return function (object: any, propertyName: string) {
        registerDecorator({
            name: 'IsCostDate',
            target: object.constructor,
            propertyName,
            options: { message: 'Pick a real date between 1 Jan 2000 and a year from today', ...validationOptions },
            validator: {
                validate(value: unknown) {
                    return isDayInRange(value);
                },
            },
        });
    };
}

class FileDto {
    @ApiProperty({ example: 'file_123' })
    @IsString({ message: 'File ID must be a string' })
    @IsNotEmpty({ message: 'File ID is required' })
    id: string;

    @ApiProperty({ example: 'receipt.jpg' })
    @IsString({ message: 'File name must be a string' })
    @IsNotEmpty({ message: 'File name is required' })
    name: string;

    @ApiProperty({ example: 'image/jpeg' })
    @IsString({ message: 'MIME type must be a string' })
    @IsNotEmpty({ message: 'MIME type is required' })
    mimeType: string;

    @ApiProperty({ example: 524288 })
    @Min(0, { message: "File size can't be below 0" })
    @IsNumber({}, { message: 'File size must be a number' })
    size: number;
}

class CostItemDto {
    // (checks run bottom to top and stop at the first problem: is it text, then is it there, then its length)
    @ApiProperty({ example: 'Milk' })
    @AsSent()
    @MaxLength(20, { message: 'Cost name must be at most 20 characters long' })
    @MinLength(3, { message: 'Cost name must be at least 3 characters long' })
    @IsNotEmpty({ message: 'Cost name is required' })
    @IsString({ message: 'Cost name must be a string' })
    name: string;

    // (bottom to top: there, a number, then its size, so "abc" says "Amount must be a number")
    @ApiProperty({ example: 2.5 })
    @Max(1000000, { message: 'Amount must be at most $1,000,000' })
    @Min(0.01, { message: 'Amount must be greater than 0' })
    @IsNotEmpty({ message: 'Amount is required' })
    @IsNumber({}, { message: 'Amount must be a number' })
    amount: number;

    @IsEnum(CostCategory)
    @ApiProperty({
        enum: CostCategory,
        example: CostCategory.groceries
    })
    category: CostCategory;

    // Leave out paidBy and sharedBy for a cost that's only yours (you paid, only you share it)
    @ApiProperty({ example: '67f8f074d8a2b96fbcf69c04', required: false, description: 'Defaults to you' })
    @IsOptional()
    @IsMongoId({ message: 'PaidBy must be a valid Mongo ID' })
    paidBy?: string;

    @ApiProperty({
        example: ['67f8f074d8a2b96fbcf69c04', '684e997c12adca8d67558b6a'],
        description: 'Users sharing this item. Defaults to just you',
        required: false,
    })
    @IsOptional()
    @IsArray({ message: 'sharedBy must be an array' })
    @ArrayUnique((id: any) => String(id).toLowerCase(), { message: 'Each person can be on the split only once' })
    @ArrayMinSize(1, { message: 'At least one user must be included in sharedBy' })
    @IsMongoId({ each: true, message: 'Each ID in sharedBy must be a valid Mongo ID' })
    sharedBy?: string[];

    @ApiProperty({ example: '2023-10-01T00:00:00.000Z', required: false })
    @IsOptional()
    @AsSent()
    @IsCostDate()
    date?: string;

    @ApiProperty({ type: [FileDto], required: false })
    @IsOptional()
    @ValidateNested({ each: true })
    @ArrayMaxSize(MAX_FILES, { message: `A cost can have up to ${MAX_FILES} files` })
    @IsArray({ message: 'Files must be an array' })
    @Type(() => FileDto)
    files?: FileDto[];

    @ApiProperty({ example: 'Shared kitchen essentials', required: false })
    @IsOptional()
    @AsSent()
    @MaxLength(500, { message: 'Notes must be at most 500 characters long' })
    @IsString({ message: 'Notes must be a string' })
    notes?: string;

    // The phone's own tag for this new cost. The phone shows a cost the moment you tap Save and sends it in
    // the background; if that send is repeated (the answer got lost, or "Try again"), a cost you already
    // added with this tag isn't added a second time.
    @ApiProperty({ example: 'c_lq2x9a_7f3k', required: false })
    @IsOptional()
    @IsString({ message: 'clientId must be a string' })
    @MaxLength(64, { message: 'clientId must be at most 64 characters' })
    @Matches(/^[A-Za-z0-9_-]+$/, { message: 'clientId can only have letters, numbers, - and _' })
    clientId?: string;
}

// Reusable custom validator
function ValidateItemLengthBasedOnCategory(validationOptions?: ValidationOptions) {
    return function (object: any, propertyName: string) {
        registerDecorator({
            name: 'ValidateItemLengthBasedOnCategory',
            target: object.constructor,
            propertyName: propertyName,
            options: validationOptions,
            validator: {
                validate(value: any[], args: ValidationArguments) {
                    if (!Array.isArray(value)) return false; // left out: "Items must be an array" says why
                    const categorized = (args.object as any).categorized;
                    if (categorized === true) {
                        return value.length >= 1;
                    } else {
                        return value.length === 1;
                    }
                },
                defaultMessage(args: ValidationArguments) {
                    const categorized = (args.object as any).categorized;
                    return categorized
                        ? 'When categorized is true, there must be at least one item.'
                        : 'When categorized is false, there must be exactly one item.';
                },
            },
        });
    };
}

export class AddCostDto {
    @ApiProperty({ example: true })
    @StrictBoolean({ message: 'Categorized must be a boolean value' })
    categorized: boolean;

    // (bottom to top: a list, of 1 to 50 costs, matching categorized; then each cost is checked)
    @ApiProperty({ type: [CostItemDto] })
    @ValidateNested({ each: true })
    @ValidateItemLengthBasedOnCategory()
    @ArrayMaxSize(MAX_COSTS_PER_ADD, { message: `You can add up to ${MAX_COSTS_PER_ADD} costs at once` })
    @ArrayMinSize(1, { message: 'At least one item is required' })
    @IsArray({ message: 'Items must be an array' })
    @Type(() => CostItemDto)
    costs: CostItemDto[];
}

export class EditCostDto {
    // Same name rules as adding a cost (and the stored cost): text, 3 to 20 characters
    @ApiProperty({ example: 'Milk', required: false })
    @IsOptional()
    @AsSent()
    @MaxLength(20, { message: 'Cost name must be at most 20 characters long' })
    @MinLength(3, { message: 'Cost name must be at least 3 characters long' })
    @IsString({ message: 'Cost name must be a string' })
    name: string;

    @ApiProperty({ example: 2.5, required: false })
    @IfSent()
    @Max(1000000, { message: 'Amount must be at most $1,000,000' })
    @Min(0.01, { message: 'Amount must be greater than 0' })
    @IsNumber({}, { message: 'Amount must be a number' })
    amount: number;

    @IsEnum(CostCategory)
    @IfSent()
    @ApiProperty({
        enum: CostCategory,
        example: CostCategory.groceries
    })
    category: CostCategory;

    @ApiProperty({ example: '67f8f074d8a2b96fbcf69c04', required: false })
    @IsOptional()
    @IsMongoId({ message: 'PaidBy must be a valid Mongo ID' })
    paidBy: string | Types.ObjectId;

    @ApiProperty({
        example: ['67f8f074d8a2b96fbcf69c04', '684e997c12adca8d67558b6a'],
        description: 'Users sharing this item',
        required: false,
    })
    @IsOptional()
    @IsArray({ message: 'sharedBy must be an array' })
    @ArrayUnique((id: any) => String(id).toLowerCase(), { message: 'Each person can be on the split only once' })
    @ArrayMinSize(1, { message: 'At least one user must be included in sharedBy' })
    @IsMongoId({ each: true, message: 'Each ID in sharedBy must be a valid Mongo ID' })
    sharedBy: string[] | Types.ObjectId[];

    @ApiProperty({ example: '2023-10-01T00:00:00.000Z', required: false })
    @IsOptional()
    @AsSent()
    @IsCostDate()
    date: string | Date;

    @ApiProperty({ example: 'Shared kitchen essentials', required: false })
    @IsOptional()
    @AsSent()
    @MaxLength(500, { message: 'Notes must be at most 500 characters long' })
    @IsString({ message: 'Notes must be a string' })
    notes: string;
}