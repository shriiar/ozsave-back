// src/modules/test-login/test-login.module.ts
//
// TEST ONLY. Email and password sign-in for dummy accounts, so the app can be tried on a simulator
// without Apple or Google. It never exists on the real server:
//  - AppModule only loads this module when testLoginEnabled() is true, which needs TEST_LOGIN=true
//    AND the ozsave-test database (set by `yarn start:test`). Render sets neither.
//  - The route checks the same thing again on every request.
//  - Test passwords live in their own `testlogins` collection in the test database, never on users.
// Seed the dummy accounts with: node test/seed-test-accounts.mjs
import { Body, Controller, HttpCode, Injectable, Module, NotFoundException, Post, UnauthorizedException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ApiExcludeController } from '@nestjs/swagger';
import mongoose, { Model } from 'mongoose';
import { scryptSync, timingSafeEqual } from 'crypto';
import { IsString, MaxLength } from 'class-validator';
import { ThrottleLogin } from 'src/common/throttle/throttle';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { AuthModule } from '../auth/auth.module';
import { AuthService } from '../auth/services/auth.service';
import { User, UserSchema } from '../users/user/users.model';
import { MongooseModule } from '@nestjs/mongoose';

export const TEST_DATABASE = 'ozsave-test';

export function testLoginEnabled() {
    return process.env.TEST_LOGIN === 'true' && process.env.DATABASE_NAME === TEST_DATABASE && process.env.NODE_ENV !== 'production';
}

class TestLoginDto {
    @IsString() @MaxLength(200) email: string;
    @IsString() @MaxLength(200) password: string;
}

@Injectable()
class TestLoginService {
    constructor(
        @InjectModel(User.name) private readonly userModel: Model<User>,
        @InjectConnection() private readonly connection: mongoose.Connection,
        private readonly authService: AuthService,
    ) { }

    async login(rawEmail: string, password: string) {
        // belt and braces: refuse unless this really is the test database
        if (!testLoginEnabled() || this.connection.db?.databaseName !== TEST_DATABASE) throw new NotFoundException();

        const email = String(rawEmail).trim().toLowerCase();
        const fail = () => new UnauthorizedException('Wrong test email or password.');
        const cred = await this.connection.collection('testlogins').findOne({ email });
        if (!cred?.salt || !cred?.hash) throw fail();
        const given = scryptSync(String(password), cred.salt, 64);
        const stored = Buffer.from(cred.hash, 'hex');
        if (stored.length !== given.length || !timingSafeEqual(stored, given)) throw fail();

        const user = await this.userModel.findOne({ email });
        if (!user) throw fail();
        return { accessToken: this.authService.generateAccessToken(user) };
    }
}

@ApiExcludeController()
@Controller('auth')
class TestLoginController {
    constructor(private readonly service: TestLoginService) { }

    @Post('test-login')
    @HttpCode(200)
    @ThrottleLogin()
    @ResponseMessage('Signed in to a test account')
    async testLogin(@Body() body: TestLoginDto) {
        return this.service.login(body.email, body.password);
    }
}

@Module({
    imports: [AuthModule, MongooseModule.forFeature([{ name: User.name, schema: UserSchema }])],
    controllers: [TestLoginController],
    providers: [TestLoginService],
})
export class TestLoginModule { }
