import { Module } from '@nestjs/common';
import { EmailService } from './services/email.service';
import { DatabaseModule } from 'src/common/database/database.module';
import { EmailController } from './email.controller';

@Module({
  imports: [
    DatabaseModule
  ],
  providers: [EmailService],
  controllers: [EmailController],
  exports: [EmailService],
})
export class EmailModule { }
