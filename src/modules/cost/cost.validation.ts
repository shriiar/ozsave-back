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
    Matches
} from 'class-validator';
import { Type } from 'class-transformer';
import { Types } from 'mongoose';
import { CostCategory } from './cost.interface';
import { StrictBoolean } from '../../common/decorators/strict-boolean.decorator';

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
    @IsNumber({}, { message: 'File size must be a number' })
    size: number;
}

class CostItemDto {
    @ApiProperty({ example: 'Milk' })
    @IsString({ message: 'Cost name must be a string' })
    @IsNotEmpty({ message: 'Cost name is required' })
    @MinLength(3, { message: 'Cost name must be at least 3 characters long' })
    @MaxLength(20, { message: 'Cost name must be at most 20 characters long' })
    name: string;

    @ApiProperty({ example: 2.5 })
    @IsNumber({}, { message: 'Amount must be a number' })
    @Min(0.01, { message: 'Amount must be greater than 0' })
    @Max(1000000, { message: 'Amount must be at most $1,000,000' })
    @IsNotEmpty({ message: 'Amount is required' })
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
    @ArrayUnique({ message: 'Each person can be on the split only once' })
    @ArrayMinSize(1, { message: 'At least one user must be included in sharedBy' })
    @IsMongoId({ each: true, message: 'Each ID in sharedBy must be a valid Mongo ID' })
    sharedBy?: string[];

    @ApiProperty({ example: '2023-10-01T00:00:00.000Z', required: false })
    @IsOptional()
    @IsString({ message: 'Date must be a valid date string' })
    date?: string;

    @ApiProperty({ type: [FileDto], required: false })
    @IsOptional()
    @IsArray({ message: 'Files must be an array' })
    @ValidateNested({ each: true })
    @Type(() => FileDto)
    files?: FileDto[];

    @ApiProperty({ example: 'Shared kitchen essentials', required: false })
    @IsOptional()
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

    @ApiProperty({ type: [CostItemDto] })
    @IsArray({ message: 'Items must be an array' })
    @ArrayMinSize(1, { message: 'At least one item is required' })
    @ValidateNested({ each: true })
    @Type(() => CostItemDto)
    @ValidateItemLengthBasedOnCategory()
    costs: CostItemDto[];
}

export class EditCostDto {
    @ApiProperty({ example: 'Milk', required: false })
    @IsString({ message: 'Item name must be a string' })
    @MinLength(3)
    @MaxLength(30)
    @IsOptional()
    name: string;

    @ApiProperty({ example: 2.5, required: false })
    @IsNumber({}, { message: 'Amount must be a number' })
    @Min(0.01, { message: 'Amount must be greater than 0' })
    @Max(1000000, { message: 'Amount must be at most $1,000,000' })
    @IsOptional()
    amount: number;

    @IsEnum(CostCategory)
    @IsOptional()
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
    @ArrayUnique({ message: 'Each person can be on the split only once' })
    @ArrayMinSize(1, { message: 'At least one user must be included in sharedBy' })
    @IsMongoId({ each: true, message: 'Each ID in sharedBy must be a valid Mongo ID' })
    sharedBy: string[] | Types.ObjectId[];

    @ApiProperty({ example: '2023-10-01T00:00:00.000Z', required: false })
    @IsOptional()
    @IsString({ message: 'Date must be a valid date string' })
    date: string | Date;

    @ApiProperty({ example: 'Shared kitchen essentials', required: false })
    @IsOptional()
    @IsString({ message: 'Notes must be a string' })
    notes: string;
}