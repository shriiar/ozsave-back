import { Module } from '@nestjs/common';
import { VerificationController } from './verification.controller';
import { VerificationService } from './services/verification.service';
import { PasswordResetService } from './services/password-reset.service';
import { UsersModule } from '../users/user/users.module';
import { DatabaseModule } from 'src/common/database/database.module';
import { AuthModule } from '../auth/auth.module';
import { EmailModule } from '../email/email.module';

@Module({
  imports: [
    DatabaseModule,
    EmailModule,
    forwardRef(() => AuthModule),
  ],
  controllers: [VerificationController],
  providers: [VerificationService, PasswordResetService],
  exports: [VerificationService]
})
export class VerificationModule { }
function forwardRef(fn: () => typeof VerificationModule) {
  return { forwardRef: fn };
}

