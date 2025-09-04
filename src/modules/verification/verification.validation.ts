import { ApiProperty } from "@nestjs/swagger";
import { IsNotEmpty, IsString } from "class-validator";

export class resendVerificationDto {
    @ApiProperty({ example: 'fahim@gmail.com', required: true })
    @IsString({ message: 'Email must be a string' })
    @IsNotEmpty({ message: 'Email is required' })
    email: string;
}

export class verifyUserDto {
    @ApiProperty({ example: '123456', required: true })
    @IsString({ message: 'Code must be a string' })
    @IsNotEmpty({ message: 'Code is required' })
    code: string;

    @ApiProperty({ example: 'fahim@gmail.com', required: true })
    @IsString({ message: 'Email must be a string' })
    @IsNotEmpty({ message: 'Email is required' })
    email: string;
}