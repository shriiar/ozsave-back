import { ApiProperty } from '@nestjs/swagger';
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsString,
    MaxLength,
} from 'class-validator';

export class ParseReceiptDto {
    @ApiProperty({
        example: ['CORNER GROCER', '11/12/2026', 'Full Cream Milk 2L', '3.10', 'TOTAL', '3.10'],
        description: 'Text lines read from the receipt photo on the device (OCR), top to bottom',
    })
    @IsArray({ message: 'Lines must be an array' })
    @ArrayMinSize(1, { message: 'At least one line is required' })
    @ArrayMaxSize(400, { message: 'A receipt can have at most 400 lines' })
    @IsString({ each: true, message: 'Each line must be a string' })
    @MaxLength(200, { each: true, message: 'Each line must be at most 200 characters long' })
    lines: string[];
}
