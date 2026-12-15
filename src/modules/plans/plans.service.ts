import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import mongoose, { Model } from 'mongoose';
import { todayKey } from 'src/modules/income/pay-schedule';
import { User, UserDocument } from 'src/modules/users/user/users.model';
import { AiUsage, AiUsageDocument } from './ai-usage.model';
import { AI_FEATURE, PLANS, planOf } from './plans';

const DUPLICATE_KEY = 11000;

@Injectable()
export class PlansService {

	constructor(
		@InjectModel(User.name) private readonly userModel: Model<UserDocument>,
		@InjectModel('AiUsage') private readonly aiUsageModel: Model<AiUsageDocument>,
	) { }

	private async limitsFor(userId: string) {
		const user = await this.userModel.findById(userId).select('plan').lean();
		const id = planOf((user as { plan?: string } | null)?.plan);
		return { id, ...PLANS[id] };
	}

	/** The person's plan and what's left of today's allowances */
	async myPlan(userId: string) {
		const plan = await this.limitsFor(userId);
		const used = await this.usedToday(userId, AI_FEATURE.receiptScan);
		return {
			plan: plan.id,
			name: plan.name,
			receiptScans: {
				perDay: plan.receiptScansPerDay,
				usedToday: Math.min(used, plan.receiptScansPerDay),
				leftToday: Math.max(0, plan.receiptScansPerDay - used),
			},
		};
	}

	private async usedToday(userId: string, feature: string) {
		const row = await this.aiUsageModel
			.findOne({ user: new mongoose.Types.ObjectId(userId), day: todayKey(), feature })
			.select('count')
			.lean();
		return row?.count ?? 0;
	}

	/**
	 * Takes one receipt scan from today's allowance, or refuses when none are left.
	 * Atomic: two scans at once can't both take the last one. Call refundReceiptScan
	 * if the scan then fails, so a failed scan doesn't count.
	 */
	async useReceiptScan(userId: string): Promise<void> {
		const { receiptScansPerDay: limit } = await this.limitsFor(userId);
		const filter = {
			user: new mongoose.Types.ObjectId(userId),
			day: todayKey(),
			feature: AI_FEATURE.receiptScan,
		};

		try {
			const row = await this.aiUsageModel.findOneAndUpdate(
				{ ...filter, count: { $lt: limit } },
				{ $inc: { count: 1 } },
				{ upsert: true, new: true },
			);
			if (row) return;
		} catch (err) {
			// The day's row exists and is full, so the upsert tried to make a second one
			if ((err as { code?: number })?.code !== DUPLICATE_KEY) throw err;
		}

		throw new HttpException(
			`You've used today's ${limit} receipt scans. Add the cost by hand, or scan again tomorrow.`,
			HttpStatus.TOO_MANY_REQUESTS,
		);
	}

	async refundReceiptScan(userId: string): Promise<void> {
		await this.aiUsageModel.updateOne(
			{
				user: new mongoose.Types.ObjectId(userId),
				day: todayKey(),
				feature: AI_FEATURE.receiptScan,
				count: { $gt: 0 },
			},
			{ $inc: { count: -1 } },
		);
	}
}
