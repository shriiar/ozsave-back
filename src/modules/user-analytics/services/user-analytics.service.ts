import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Model } from 'mongoose';
import { UserAnalytics } from '../user-analytics.model';
import { Balance } from 'src/modules/balance/balance.model';

@Injectable()
export class UserAnalyticsService {

    constructor(
        @InjectModel(UserAnalytics.name) private readonly analyticsModel: Model<UserAnalytics>,
        @InjectModel(Balance.name) private readonly balanceModel: Model<Balance>,
        @InjectConnection() private readonly connection: mongoose.Connection,
    ) { }

    
}