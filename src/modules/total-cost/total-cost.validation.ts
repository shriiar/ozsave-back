import { ApiProperty } from "@nestjs/swagger";
import { ArrayMinSize, IsArray, IsMongoId, IsNotEmpty, IsNumber, IsString, Min } from "class-validator";

// edit house cost iems
export class EditTotalCostDto {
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

    @ApiProperty({
        example: ['67f8f074d8a2b96fbcf69c04', '684e997c12adca8d67558b6a'],
        description: 'Users sharing this item',
    })
    @IsArray({ message: 'sharedBy must be an array' })
    @ArrayMinSize(1, { message: 'At least one user must be included in sharedBy' })
    @IsMongoId({ each: true, message: 'Each ID in sharedBy must be a valid Mongo ID' })
    sharedBy: string[];
}