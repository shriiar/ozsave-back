import { ApiProperty } from "@nestjs/swagger";
import { IsNotEmpty, IsNumber, IsOptional, IsString, Min } from "class-validator";

export class EditSingleCostItemDto {

    @ApiProperty({ example: 'Apple' })
    @IsString({ message: 'Item name must be a string' })
    @IsOptional()
    name: string;

    @ApiProperty({ example: 2.5 })
    @IsNumber({}, { message: 'Item price must be a number' })
    @Min(0.01, { message: 'Item price must be greater than 0' })
    @IsOptional()
    price: number;

    @ApiProperty({ example: 2 })
    @IsNumber({}, { message: 'Item quantity must be a number' })
    @Min(1, { message: 'Item quantity must be at least 1' })
    @IsOptional()
    quantity: number;
}