import { ApiProperty } from "@nestjs/swagger";
import { IsOptional, IsNotEmpty, IsString, MaxLength } from "class-validator";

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
