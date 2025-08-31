import { ApiProperty } from "@nestjs/swagger";
import { IsEmail, IsLowercase, IsNotEmpty, IsString, IsStrongPassword, MaxLength, MinLength } from "class-validator";

export class UserRegisterDto {
    @ApiProperty({ example: 'fahim@gmail.com', required: true })
    @IsEmail({}, {message: 'Invalid email address'})
	@IsLowercase({message: 'Email must be lowercase'})
    email: string;

    @ApiProperty({ example: 'Aa12345', required: true })
    @IsStrongPassword({
        minLength: 6,
        minLowercase: 1,
        minUppercase: 1,
        minNumbers: 1,
        minSymbols: 0
    }, { message: 'Password is too weak' })
    password: string;

    @ApiProperty({ example: 'Fahim', required: true })
    @IsString({ message: 'Name must be a string' })
    name: string;
}

export class UserLoginDto {
    @ApiProperty({ example: 'fahim@gmail.com', required: true })
    @IsEmail({}, {message: 'Invalid email address'})
	@IsLowercase({message: 'Email must be lowercase'})
    email: string;

    @ApiProperty({ example: 'Aa12345', required: false })
    @IsString({ message: 'Password must be a string' })
    @IsNotEmpty({ message: 'Password is required' })
    password?: string;
}