import { Module } from '@nestjs/common';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from '../users/user/users.module';
import { GoalsController } from './goals.controller';
import { GoalsService } from './services/goals.service';
import { SpendingPatternModule } from '../spending-pattern/spending-pattern.module';

@Module({
    imports: [DatabaseModule, UsersModule, SpendingPatternModule],
    controllers: [GoalsController],
    providers: [GoalsService],
})
export class GoalsModule {}
