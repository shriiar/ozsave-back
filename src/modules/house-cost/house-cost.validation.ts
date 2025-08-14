// import { ApiProperty } from '@nestjs/swagger';
// import {
//     ArrayMinSize,
//     IsArray,
//     IsBoolean,
//     IsMongoId,
//     IsNotEmpty,
//     IsNumber,
//     IsOptional,
//     IsString,
//     MaxLength,
//     Min,
//     MinLength,
//     ValidateNested,
//     registerDecorator,
//     ValidationArguments,
//     ValidationOptions
// } from 'class-validator';
// import { Type } from 'class-transformer';

// class FileDto {
//     @ApiProperty({ example: 'file_123' })
//     @IsString({ message: 'File ID must be a string' })
//     @IsNotEmpty({ message: 'File ID is required' })
//     id: string;

//     @ApiProperty({ example: 'receipt.jpg' })
//     @IsString({ message: 'File name must be a string' })
//     @IsNotEmpty({ message: 'File name is required' })
//     name: string;

//     @ApiProperty({ example: 'image/jpeg' })
//     @IsString({ message: 'MIME type must be a string' })
//     @IsNotEmpty({ message: 'MIME type is required' })
//     mimeType: string;

//     @ApiProperty({ example: 524288 })
//     @IsNumber({}, { message: 'File size must be a number' })
//     size: number;
// }

// class HouseCostItemDto {
//     @ApiProperty({ example: 'Milk' })
//     @IsString({ message: 'Item name must be a string' })
//     @IsNotEmpty({ message: 'Item name is required' })
//     name: string;

//     @ApiProperty({ example: 2.5 })
//     @IsNumber({}, { message: 'Item price must be a number' })
//     @Min(0.01, { message: 'Item price must be greater than 0' })
//     @IsNotEmpty({ message: 'Item price is required' })
//     price: number;

//     @ApiProperty({ example: 2 })
//     @IsNumber({}, { message: 'Item quantity must be a number' })
//     @Min(1, { message: 'Item quantity must be at least 1' })
//     @IsNotEmpty({ message: 'Item quantity is required' })
//     quantity: number;

//     @ApiProperty({
//         example: ['67f8f074d8a2b96fbcf69c04', '684e997c12adca8d67558b6a'],
//         description: 'Users sharing this item',
//     })
//     @IsArray({ message: 'sharedBy must be an array' })
//     @ArrayMinSize(1, { message: 'At least one user must be included in sharedBy' })
//     @IsMongoId({ each: true, message: 'Each ID in sharedBy must be a valid Mongo ID' })
//     sharedBy: string[];
// }

// // Reusable custom validator
// function ValidateItemLengthBasedOnCategory(validationOptions?: ValidationOptions) {
//     return function (object: any, propertyName: string) {
//         registerDecorator({
//             name: 'ValidateItemLengthBasedOnCategory',
//             target: object.constructor,
//             propertyName: propertyName,
//             options: validationOptions,
//             validator: {
//                 validate(value: any[], args: ValidationArguments) {
//                     const categorized = (args.object as any).categorized;
//                     if (categorized === true) {
//                         return value.length >= 1;
//                     } else {
//                         return value.length === 1;
//                     }
//                 },
//                 defaultMessage(args: ValidationArguments) {
//                     const categorized = (args.object as any).categorized;
//                     return categorized
//                         ? 'When categorized is true, there must be at least one item.'
//                         : 'When categorized is false, there must be exactly one item.';
//                 },
//             },
//         });
//     };
// }

// export class AddHouseCostDto {
//     @ApiProperty({ example: 'Coles' })
//     @IsString({ message: 'Store name must be a string' })
//     @IsNotEmpty({ message: 'Store name is required' })
//     @MinLength(3, { message: 'Store name must be at least 3 characters long' })
//     @MaxLength(20, { message: 'Store name must be at most 20 characters long' })
//     storeName: string;

//     @ApiProperty({ example: true })
//     @IsBoolean({ message: 'Categorized must be a boolean value' })
//     categorized: boolean;

//     @ApiProperty({example: '67f8f074d8a2b96fbcf69c04'})
//     @IsMongoId({ message: 'PaidBy must be a valid Mongo ID' })
//     @IsNotEmpty({ message: 'PaidBy is required' })
//     paidBy: string;

//     @ApiProperty({ type: [HouseCostItemDto] })
//     @IsArray({ message: 'Items must be an array' })
//     @ArrayMinSize(1, { message: 'At least one item is required' })
//     @ValidateNested({ each: true })
//     @Type(() => HouseCostItemDto)
//     @ValidateItemLengthBasedOnCategory()
//     items: HouseCostItemDto[];

//     @ApiProperty({ type: [FileDto], required: false })
//     @IsOptional()
//     @IsArray({ message: 'Files must be an array' })
//     @ValidateNested({ each: true })
//     @Type(() => FileDto)
//     files?: FileDto[];

//     @ApiProperty({ example: 'Shared kitchen essentials', required: false })
//     @IsOptional()
//     @IsString({ message: 'Notes must be a string' })
//     notes?: string;
// }

// export class EditHouseCostDto {
//     @ApiProperty({ example: 'Coles' })
//     @IsString({ message: 'Store name must be a string' })
//     @IsOptional()
//     @MinLength(3, { message: 'Store name must be at least 3 characters long' })
//     @MaxLength(20, { message: 'Store name must be at most 20 characters long' })
//     storeName: string;

//     @ApiProperty({example: '67f8f074d8a2b96fbcf69c04'})
//     @IsMongoId({ message: 'PaidBy must be a valid Mongo ID' })
//     @IsOptional()
//     paidBy: string;

//     @ApiProperty({ example: 'Shared kitchen essentials', required: false })
//     @IsOptional()
//     @IsString({ message: 'Notes must be a string' })
//     notes?: string;
// }
