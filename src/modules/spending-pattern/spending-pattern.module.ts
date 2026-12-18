import { Module } from '@nestjs/common';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from '../users/user/users.module';
import { SpendingPatternController } from './spending-pattern.controller';
import { SpendingPatternService } from './services/spending-pattern.service';

@Module({
    imports: [DatabaseModule, UsersModule],
    controllers: [SpendingPatternController],
    providers: [SpendingPatternService],
    exports: [SpendingPatternService],
})
export class SpendingPatternModule {}
