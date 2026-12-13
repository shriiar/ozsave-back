import { ApiProperty } from "@nestjs/swagger";
import { IsEmail, IsLowercase, IsNotEmpty, IsString, IsStrongPassword, MaxLength, MinLength } from "class-validator";

export class UserSignUpDto {
    @ApiProperty({ example: 'fahimshriiar@gmail.com', required: true })
    @IsEmail({}, {message: 'Invalid email address'})
	@IsLowercase({message: 'Email must be lowercase'})
    email: string;

    @ApiProperty({ example: 'Aa123456', required: true })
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

export class GoogleLoginDto {
    @ApiProperty({ description: 'The ID token the app got from Google sign-in', required: true })
    @IsString({ message: 'Google sign-in failed. Try again.' })
    @IsNotEmpty({ message: 'Google sign-in failed. Try again.' })
    @MaxLength(4096)
    idToken: string;
}

export class UserLoginDto {
    @ApiProperty({ example: 'fahimshriiar@gmail.com', required: true })
    @IsEmail({}, {message: 'Invalid email address'})
	@IsLowercase({message: 'Email must be lowercase'})
    email: string;

    @ApiProperty({ example: 'Aa123456', required: false })
    @IsString({ message: 'Password must be a string' })
    @IsNotEmpty({ message: 'Password is required' })
    password?: string;
}