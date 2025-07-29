import { ApiProperty } from '@nestjs/swagger';
import {
    ArrayMinSize,
    IsArray,
    IsBoolean,
    IsNotEmpty,
    IsOptional,
    IsString,
    MaxLength,
    Min,
    MinLength,
    ValidateIf,
    ValidateNested,
    ValidationArguments,
    registerDecorator,
    ValidationOptions,
    IsNumber,
} from 'class-validator';
import { Type } from 'class-transformer';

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

class SingleCostItemDto {
    @ApiProperty({ example: 'Milk' })
    @IsString({ message: 'Item name must be a string' })
    @IsNotEmpty({ message: 'Item name is required' })
    name: string;

    @ApiProperty({ example: 2.5 })
    @IsNumber({}, { message: 'Item price must be a number' })
    @Min(0.01, { message: 'Item price must be greater than 0' })
    @IsNotEmpty({ message: 'Item price is required' })
    price: number;

    @ApiProperty({ example: 2 })
    @IsNumber({}, { message: 'Item quantity must be a number' })
    @Min(1, { message: 'Item quantity must be at least 1' })
    @IsNotEmpty({ message: 'Item quantity is required' })
    quantity: number;
}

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

export class AddSingleCostDto {
    @ApiProperty({ example: 'Coles' })
    @IsString({ message: 'Store name must be a string' })
    @IsNotEmpty({ message: 'Store name is required' })
    @MinLength(3, { message: 'Store name must be at least 3 characters long' })
    @MaxLength(20, { message: 'Store name must be at most 20 characters long' })
    storeName: string;

    @ApiProperty({ example: true })
    @IsBoolean({ message: 'Categorized must be a boolean value' })
    categorized: boolean;

    @ApiProperty({ type: [SingleCostItemDto] })
    @IsArray({ message: 'Items must be an array' })
    @ArrayMinSize(1, { message: 'At least one item is required' })
    @ValidateNested({ each: true })
    @Type(() => SingleCostItemDto)
    @ValidateItemLengthBasedOnCategory()
    items: SingleCostItemDto[];

    @ApiProperty({ type: [FileDto], required: false })
    @IsOptional()
    @IsArray({ message: 'Files must be an array' })
    @ValidateNested({ each: true })
    @Type(() => FileDto)
    files?: FileDto[];

    @ApiProperty({ example: 'Weekly grocery shopping', required: false })
    @IsOptional()
    @IsString({ message: 'Notes must be a string' })
    notes?: string;
}

export class EditSingleCostDto {
        @ApiProperty({ example: 'Coles' })
        @IsString({ message: 'Store name must be a string' })
        @IsOptional()
        @MinLength(3, { message: 'Store name must be at least 3 characters long' })
        @MaxLength(20, { message: 'Store name must be at most 20 characters long' })
        storeName: string;
    
        @ApiProperty({ example: 'Shared kitchen essentials', required: false })
        @IsOptional()
        @IsString({ message: 'Notes must be a string' })
        notes?: string;
}