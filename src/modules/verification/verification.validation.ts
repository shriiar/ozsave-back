import { ApiProperty } from "@nestjs/swagger";
import { IsEmail, IsNotEmpty, IsString, IsStrongPassword, Length } from "class-validator";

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

export class forgotPasswordDto {
    @ApiProperty({ example: 'fahim@gmail.com', required: true })
    @IsEmail({}, { message: 'Enter a valid email address' })
    email: string;
}

export class checkResetCodeDto {
    @ApiProperty({ example: 'fahim@gmail.com', required: true })
    @IsEmail({}, { message: 'Enter a valid email address' })
    email: string;

    @ApiProperty({ example: '123456', required: true })
    @IsString({ message: 'Code must be a string' })
    @Length(6, 6, { message: 'The code has 6 digits' })
    code: string;
}

export class resetPasswordDto extends checkResetCodeDto {
    @ApiProperty({ example: 'Aa123456', required: true })
    @IsStrongPassword({
        minLength: 6,
        minLowercase: 1,
        minUppercase: 1,
        minNumbers: 1,
        minSymbols: 0
    }, { message: 'Use 6 or more characters with upper and lower case letters and a number' })
    password: string;
}
