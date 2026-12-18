import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { StrictBoolean } from '../../common/decorators/strict-boolean.decorator';

export class PushTokenDto {
    @ApiProperty({ example: 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]', required: true })
    @IsString()
    @IsNotEmpty()
    @MaxLength(200)
    token: string;

    @ApiProperty({ example: 'ios', required: false })
    @IsOptional()
    @IsIn(['ios', 'android'])
    platform?: 'ios' | 'android';
}

export class RemovePushTokenDto {
    @ApiProperty({ example: 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]', required: true })
    @IsString()
    @IsNotEmpty()
    @MaxLength(200)
    token: string;
}

export class NotificationSettingsDto {
    @ApiProperty({ example: true, required: true })
    @StrictBoolean()
    enabled: boolean;
}
