import { ApiProperty } from "@nestjs/swagger";
import { IsEmail, IsOptional, IsLowercase, IsNotEmpty, IsString, IsStrongPassword, MaxLength, MinLength } from "class-validator";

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

export class AppleLoginDto {
    @ApiProperty({ description: 'The identity token the app got from Sign in with Apple', required: true })
    @IsString({ message: 'Apple sign-in failed. Try again.' })
    @IsNotEmpty({ message: 'Apple sign-in failed. Try again.' })
    @MaxLength(4096)
    identityToken: string;

    // Apple only shares the name on the very first sign-in, and only with the app, not in the token
    @ApiProperty({ description: 'Name Apple gave the app on first sign-in', required: false })
    @IsOptional()
    @IsString()
    @MaxLength(120)
    name?: string;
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