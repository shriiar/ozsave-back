import { Module } from '@nestjs/common';
import { GemeniController } from './gemeni.controller';
import { GemeniService } from './services/gemeni.service';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from '../users/user/users.module';

@Module({
  imports: [
    DatabaseModule,
    UsersModule
  ],
  controllers: [GemeniController],
  providers: [GemeniService]
})
export class GemeniModule { }
