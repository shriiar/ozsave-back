import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvVariables } from 'src/common/config/envConsts';
import { revokeAppleSignIn } from 'src/modules/auth/services/apple-revoke';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { User } from '../users.model';
import mongoose, { Model, Types } from 'mongoose';
import { isIn } from 'class-validator';
import { IFullUser, IUser } from '../users.interface';
import { House } from 'src/modules/house/house.model';
import { Balance } from 'src/modules/balance/balance.model';
import { Billing } from 'src/modules/billing/billing.model';
import { exitChecklist, ExitLoanNews, ExitStep, prepareMemberExit } from 'src/modules/house/services/house-exit.helper';
import { NotificationService } from 'src/modules/notification/services/notification.service';
import { COLLECTIONS, REFERENCE } from 'src/common/config/consts';
import { inTransaction } from 'src/common/utils/transaction';

@Injectable()
export class UsersService {

	constructor(
		@InjectModel(User.name) private readonly userModel: Model<User>,
		@InjectModel(House.name) private readonly houseModel: Model<House>,
		@InjectModel(Balance.name) private readonly balanceModel: Model<Balance>,
		@InjectModel(Billing.name) private readonly billingModel: Model<Billing>,
		@InjectConnection() private readonly connection: mongoose.Connection,
		private readonly config: ConfigService,
		private readonly notify: NotificationService,
	) { }

	private readonly logger = new Logger(UsersService.name);

	// get current user profile
// users.service.ts
async getProfile(user: IFullUser) {
	const populatedUser: any = await this.userModel
	  .findById(user._id)
	  .select("-__v -password +appleId") // old accounts may still hold a password hash from before sign-in moved to Google and Apple
	  .populate({
		path: "house",
		populate: {
		  path: "members",
		  select: "name email", // add whatever else you need
		},
	  })
	  .lean();
  
	return populatedUser;
  }

	/**
	 * Everything that has to happen before this person can leave their house, all at once, so the app
	 * can show one checklist instead of refusing one reason at a time. Each step says whether it's done.
	 *  - settle: owes or is owed money (one line per person)
	 *  - bills:  running bills someone else pays that are split with only them
	 *  - admin:  they're the admin and others are in the house, so they hand it over first
	 * `aloneAdmin` means leaving deletes the house (nobody to hand it to).
	 */
	async leaveCheck(user: IUser) {
		const me = await this.userModel.findById(user._id).select({ house: 1 }).lean();
		if (!me?.house) return { inHouse: false, canLeave: true, aloneAdmin: false, houseName: null, steps: [], billsGoing: [], toLoans: [], loansSplit: [] };

		const house = await this.houseModel.findById(me.house).select({ name: 1, admin: 1, members: 1 }).lean();
		if (!house) return { inHouse: false, canLeave: true, aloneAdmin: false, houseName: null, steps: [], billsGoing: [], toLoans: [], loansSplit: [] };

		const myId = new Types.ObjectId(String(user._id));
		const isAdmin = !!house.admin && myId.equals(house.admin);
		const others = (house.members ?? []).filter((m) => !myId.equals(m));
		const aloneAdmin = isAdmin && others.length === 0;

		const steps: ExitStep[] = [];
		let billsGoing: string[] = [];
		// What's still owed that becomes loans ("You owe Ben $100"), and who their loans split with
		let toLoans: string[] = [];
		let loansSplit: string[] = [];

		// Alone in the house there's nobody to settle with or hand bills to; leaving deletes the house
		if (!aloneAdmin) {
			const list = await exitChecklist({
				balanceModel: this.balanceModel,
				billingModel: this.billingModel,
				houseId: house._id,
				memberId: myId,
				name: null,
			});
			steps.push(...list.steps);
			billsGoing = list.billsGoing;
			toLoans = list.toLoans;
			loansSplit = list.loansSplit;
		}
		if (isAdmin && others.length) {
			steps.push({ key: 'admin', done: false, title: 'Make someone else the admin', items: [] });
		}

		return {
			inHouse: true,
			houseName: house.name,
			aloneAdmin,
			canLeave: steps.every((st) => st.done),
			steps,
			billsGoing,
			toLoans,
			loansSplit,
		};
	}

	// leave house
	async leaveHouse(user: IUser, confirmBills = false) {
		if (!user.house) throw new Error("Invalid request");
		const me = new Types.ObjectId(String(user._id));
		const houseId = new Types.ObjectId(String(user.house));

		// Checked and done in one transaction (run again if it clashes). Whether they're the admin is read
		// here, not taken from the start of the request: if admin is being handed to them at this moment,
		// one of the two waits for the other, so a house is never left with an admin who isn't in it.
		const { news, houseName } = await inTransaction(this.connection, async (session) => {
			const house = await this.houseModel.findOne({ _id: houseId, members: me }).session(session);
			if (!house) throw new Error("Invalid request");
			if (String(house.admin) === String(me)) {
				throw new Error("You're the admin. Make someone else the admin before you leave.");
			}

			// same rules as being removed: bills sorted out first; money owed becomes loans; off running bill splits
			const news = await prepareMemberExit({
				balanceModel: this.balanceModel,
				billingModel: this.billingModel,
				houseId: houseId,
				memberId: me,
				name: null,
				session,
			});

			// out of the house, and no longer anyone's admin
			await this.userModel.updateOne({ _id: me, house: houseId }, { $set: { house: null, role: 'user' } }, { session });
			const out = await this.houseModel.updateOne(
				{ _id: houseId, admin: { $ne: me } },
				{ $pull: { members: me } },
				{ session },
			);
			if (!out.matchedCount) throw new Error("You're the admin. Make someone else the admin before you leave.");
			return { news, houseName: String(house.name ?? '') };
		});

		this.tellHousemates(news, user, houseName);
	}

	/** After leaving (or deleting the account): tell housemates whose money or loans with them became loans */
	private tellHousemates(news: ExitLoanNews, user: IUser, houseName: string) {
		if (!news.length) return;
		void this.userModel.findById(user._id).select({ name: 1 }).lean()
			.then((me) => this.notify.houseExitLoans(news, { _id: String(user._id), name: String(me?.name ?? '') } as any, houseName.trim() || 'the house', false))
			.catch((e) => this.logger.error(`leave notifications failed: ${e?.message ?? e}`));
	}

	/**
	 * Deletes this person's account, as the App Store requires.
	 *
	 * In a house, the same rules as leaving apply first (settled up, bills sorted, admin handed over); if
	 * they're the only member, the house and everything in it goes. Then everything that's only theirs is
	 * removed: incomes, their own costs and bills, their stats and join request. The account itself is
	 * kept as a name only (email, Apple and Google ids, photo, phones and settings are wiped, and every
	 * session ends), so costs and bills they shared with a house still say who paid.
	 *
	 * `appleAuthorizationCode` comes from a fresh Sign in with Apple in the app; with it, Apple sign-in is
	 * revoked too.
	 */
	async deleteAccount(user: IUser, appleAuthorizationCode?: string) {
		const myId = new Types.ObjectId(String(user._id));
		const me = await this.userModel.findById(myId).select('+appleId house deletedAt name').lean();
		if (!me) throw new NotFoundException('Account not found');
		// Tapped twice (or the first answer got lost): it's already gone
		if (me.deletedAt) return { deleted: true };

		let deleteHouseId: Types.ObjectId | null = null;
		let leaveHouseId: Types.ObjectId | null = null;
		let exitNews: ExitLoanNews = [];
		if (me.house) {
			const check = await this.leaveCheck({ ...user, _id: String(myId) } as IUser);
			if (check.inHouse && !check.canLeave) {
				throw new ConflictException(
					`Before you can delete your account, sort out ${check.houseName ?? 'your house'}: ` +
					check.steps.filter((st) => !st.done).map((st) => st.title).join('; ') + '.',
				);
			}
			if (check.inHouse) {
				if (check.aloneAdmin) deleteHouseId = new Types.ObjectId(String(me.house));
				else leaveHouseId = new Types.ObjectId(String(me.house));
			}
		}

		const model = (name: string) => this.connection.models[name];
		// run again from the start if it clashes with another change at the same moment (a double tap)
		const deletedNow = await inTransaction(this.connection, async (session) => {
			exitNews = [];
			// Claim the account first: a second delete running at the same moment clashes here and, run
			// again, finds it already gone and does nothing (so nothing is done twice)
			const claimed = await this.userModel.updateOne(
				{ _id: myId, deletedAt: null },
				{ $set: { deletedAt: new Date() } },
				{ session, strict: false },
			);
			if (!claimed.modifiedCount) return false;

			if (deleteHouseId) {
				// Alone in the house: it goes, with everything filed under it (as when the admin leaves alone)
				const houseModels = Object.values(this.connection.models).filter(
					(m) => m.modelName !== User.name && m.modelName !== House.name && m.schema.path('house'),
				);
				for (const m of houseModels) await m.deleteMany({ house: deleteHouseId }, { session });
				await this.userModel.updateMany({ houseInvitations: deleteHouseId }, { $pull: { houseInvitations: deleteHouseId } }, { session });
				await this.houseModel.deleteOne({ _id: deleteHouseId }, { session });
			}
			if (leaveHouseId) {
				// Same as leaving: money owed becomes loans, off running bill splits, bills they pay that others
				// share go with them (and are deleted just below with their other own bills)
				exitNews = await prepareMemberExit({
					balanceModel: this.balanceModel,
					billingModel: this.billingModel,
					houseId: leaveHouseId,
					memberId: myId,
					name: null,
					session,
				});
				await this.houseModel.updateOne({ _id: leaveHouseId }, { $pull: { members: myId } }, { session });
			}

			// What's only theirs
			await model('Income')?.deleteMany({ addedBy: myId }, { session });
			await model('Pay')?.deleteMany({ user: myId }, { session });
			await model('Goal')?.deleteMany({ user: myId }, { session });
			await model('Cost')?.deleteMany({ house: null, paidBy: myId }, { session });
			await this.billingModel.deleteMany({ house: null, paidBy: myId }, { session });
			await model('UserAnalytics')?.deleteMany({ user: myId }, { session });
			await model('HouseJoinRequest')?.deleteMany({ user: myId }, { session });
			// Loans: one with someone outside the app was only theirs, so it goes. One with another person in the
			// app stays for that person, with this person's name only (and it becomes theirs to change).
			const loans = model('Loan');
			if (loans) {
				const myName = String(me.name ?? '').trim() || 'Someone';
				await loans.deleteMany({ otherName: { $nin: [null, ''] }, $or: [{ lender: myId }, { borrower: myId }] }, { session });
				await loans.updateMany(
					{ lender: myId, borrower: { $ne: null } },
					[{ $set: { lender: null, otherName: myName, owner: '$borrower', clientId: '$$REMOVE' } }],
					{ session },
				);
				await loans.updateMany(
					{ borrower: myId, lender: { $ne: null } },
					[{ $set: { borrower: null, otherName: myName, owner: '$lender', clientId: '$$REMOVE' } }],
					{ session },
				);
			}
			// Scan counts from the old daily limit (no model any more; the rows expire on their own within 90 days)
			await this.connection.collection('aiusages').deleteMany({ user: myId }, { session });
			// Spending pattern: their answers about past weeks and which costs were one-offs
			await this.connection.collection('spending_pattern_notes').deleteMany({ user: myId }, { session });

			// The account: a name only, signed out everywhere, never found again by email, Apple or Google
			await this.userModel.updateOne(
				{ _id: myId },
				{
					$set: {
						email: `deleted-${String(myId)}@deleted.invalid`,
						house: null,
						role: 'user',
						imageUrl: null,
						houseInvitations: [],
						pushTokens: [],
						notificationsEnabled: false,
						settings: {},
						deletedAt: new Date(),
					},
					$unset: { googleId: 1, appleId: 1, timezone: 1, password: 1 },
					$inc: { tokenVersion: 1 },
				},
				{ session, strict: false },
			);
			return true;
		});
		if (!deletedNow) return { deleted: true };

		// Housemates whose money or loans with them became their own loans hear about it, as when someone leaves
		if (leaveHouseId && exitNews.length) {
			const house = await this.houseModel.findById(leaveHouseId).select({ name: 1 }).lean().catch(() => null);
			this.notify.houseExitLoans(exitNews, { _id: String(myId), name: String(me.name ?? '') } as any, String(house?.name ?? '').trim() || 'the house', false);
		}

		// Apple sign-in: best effort once the account is gone (a failure here shouldn't keep the data)
		if (me.appleId && appleAuthorizationCode) {
			const bundleIds = String(this.config.get(EnvVariables.APPLE_BUNDLE_IDS) ?? '').split(',').map((x) => x.trim()).filter(Boolean);
			const result = await revokeAppleSignIn(appleAuthorizationCode, {
				teamId: this.config.get(EnvVariables.APPLE_TEAM_ID),
				keyId: this.config.get(EnvVariables.APPLE_KEY_ID),
				privateKey: this.config.get(EnvVariables.APPLE_PRIVATE_KEY),
				clientId: bundleIds[0] ?? 'com.shriiar.ozsave',
			});
			if (result !== 'revoked') this.logger.warn(`Apple sign-in revoke for a deleted account: ${result}`);
		}
		return { deleted: true };
	}

	// common user functions
	async findFullUserById(id: string): Promise<User | undefined> {
		return this.userModel.findById(id).select('-__v -password');
	}
}
