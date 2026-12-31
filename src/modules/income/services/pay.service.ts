// Pays that repeat, and the "did it arrive?" step for each payday.
//
//   - A pay is a schedule: name, usual amount, weekly / fortnightly / monthly, a payday to count from.
//   - On each payday (or the first time anything looks after that day) the payday becomes an Income
//     with status pending. Nothing counts as received until the person says so.
//   - The person confirms it (maybe with another amount, date or a note) or says it didn't come.
//   - Paydays still ahead are never stored: they're worked out from the schedule when needed.
//   - Changing a pay's amount only changes paydays that haven't happened yet.
import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import mongoose, { Model, Types } from 'mongoose';
import { IUser } from 'src/modules/users/user/users.interface';
import { UserIncomeAnalyticsService } from 'src/modules/user-analytics/services/user-income-analytics.service';
import { NotificationService } from 'src/modules/notification/services/notification.service';
import { Income, IncomeSource, IncomeStatus } from '../income.model';
import { Pay, PayDocument } from '../pay.model';
import { AddPayDto, ConfirmIncomeDto, EditPayDto, MissedIncomeDto } from '../pay.validation';
import { addDays, dateToDayKey, dayKeyToDate, isDayKey, nextPayday, paydaysBetween, PAY_TZ, todayKey } from '../pay-schedule';
import { DateTime } from 'luxon';
import { inTransaction } from 'src/common/utils/transaction';
import { toCents } from 'src/utils';

const cents = (amount: number) => toCents(Number(amount)); // half a cent rounds up, same as costs
const dollars = (c: number) => Number(((c ?? 0) / 100).toFixed(2));
/** Upcoming paydays the Income tab shows */
const UPCOMING_DAYS = 45;
/** "It arrived" can be up to this many days before the day it was due (paid early), not earlier */
const EARLY_ARRIVAL_DAYS = 60;
/** Pushes go out from this hour (Australian time) on the payday */
const NOTIFY_FROM_HOUR = 9;

@Injectable()
export class PayService implements OnModuleInit {
  private readonly logger = new Logger(PayService.name);

  constructor(
    @InjectModel(Pay.name) private readonly payModel: Model<Pay>,
    @InjectModel(Income.name) private readonly incomeModel: Model<Income>,
    @InjectConnection() private readonly connection: mongoose.Connection,
    private readonly incomeAnalytics: UserIncomeAnalyticsService,
    private readonly notify: NotificationService,
  ) {}

  /* ------------------------------ pays ------------------------------ */

  private view(p: any, today = todayKey()) {
    // stopping sets the last payday allowed (today), so any end date means it's stopped
    return {
      _id: p._id,
      name: p.name,
      amount: dollars(p.amountCents),
      frequency: p.frequency,
      notes: p.notes ?? null,
      stopped: !!p.endDayKey,
      stoppedOn: p.endDayKey ?? null,
      clientId: p.clientId ?? null,
      nextPayday: nextPayday(p, addDays(p.generatedThrough > today ? p.generatedThrough : today, 1)),
      createdAt: p.createdAt,
    };
  }

  private async ownPay(id: string, user: IUser) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Pay not found');
    const pay = await this.payModel.findOne({ _id: new Types.ObjectId(id), user: new Types.ObjectId(user._id) });
    if (!pay) throw new NotFoundException('Pay not found');
    return pay;
  }

  private checkNextPayday(day: string) {
    const today = todayKey();
    if (!isDayKey(day)) throw new BadRequestException('Next payday must be a real date');
    if (day < today) throw new BadRequestException('Next payday can’t be in the past');
    if (day > addDays(today, 366)) throw new BadRequestException('Next payday must be within a year');
  }

  async listPays(user: IUser) {
    await this.ensureUpToDate(user._id);
    const pays = await this.payModel.find({ user: new Types.ObjectId(user._id) }).sort({ createdAt: 1 }).lean();
    const today = todayKey();
    return pays.map((p) => this.view(p, today));
  }

  async addPay(body: AddPayDto, user: IUser) {
    // Sent again (the first answer got lost, or "Try again"): this pay is already set up
    if (body.clientId) {
      const seen = await this.payModel.findOne({ user: new Types.ObjectId(user._id), clientId: body.clientId }).lean();
      if (seen) return this.view(seen);
    }
    this.checkNextPayday(body.nextPayday);
    let pay;
    try {
      pay = await this.payModel.create({
        user: new Types.ObjectId(user._id),
        name: body.name.trim(),
        amountCents: cents(body.amount),
        frequency: body.frequency,
        anchor: body.nextPayday,
        generatedThrough: addDays(body.nextPayday, -1),
        notes: body.notes?.trim() || null,
        ...(body.clientId ? { clientId: body.clientId } : {}),
      });
    } catch (err: any) {
      // The same pay arrived twice at the same moment: the other one set it up
      if (err?.code === 11000 && body.clientId) {
        const other = await this.payModel.findOne({ user: new Types.ObjectId(user._id), clientId: body.clientId }).lean();
        if (other) return this.view(other);
      }
      throw err;
    }
    // a payday of today shows up straight away
    await this.ensureUpToDate(user._id);
    return this.view((await this.payModel.findById(pay._id).lean())!);
  }

  async editPay(id: string, body: EditPayDto, user: IUser) {
    const pay = await this.ownPay(id, user);
    if (body.name != null) pay.name = body.name.trim();
    if (body.amount != null) pay.amountCents = cents(body.amount); // paydays already made keep their amount
    if (body.notes !== undefined) pay.notes = body.notes?.trim() || null;
    if (body.frequency != null || body.nextPayday != null) {
      // a new schedule counts from the next payday the person gives
      const next = body.nextPayday ?? nextPayday(pay, addDays(todayKey(), 1));
      if (!next) throw new BadRequestException('Tell us the next payday');
      this.checkNextPayday(next);
      if (body.frequency != null) pay.frequency = body.frequency;
      pay.anchor = next;
      // paydays before the new one that were never made aren't made now
      // Make paydays from the new next payday on (it can be today, even if today was already looked at).
      // The unique {pay, payday} index stops a payday being made twice.
      pay.generatedThrough = addDays(next, -1);
    }
    await pay.save();
    await this.ensureUpToDate(user._id);
    return this.view(pay.toObject());
  }

  /** No more paydays after today; everything so far stays */
  async stopPay(id: string, user: IUser) {
    const pay = await this.ownPay(id, user);
    const today = todayKey();
    pay.endDayKey = today;
    await pay.save();
    return this.view(pay.toObject(), today);
  }

  /** Start a stopped pay again from the next payday the person gives */
  async resumePay(id: string, nextPaydayKey: string, user: IUser) {
    const pay = await this.ownPay(id, user);
    this.checkNextPayday(nextPaydayKey);
    pay.endDayKey = null;
    pay.anchor = nextPaydayKey;
    // From the chosen next payday on, today included; the unique {pay, payday} index stops doubles
    pay.generatedThrough = addDays(nextPaydayKey, -1);
    await pay.save();
    await this.ensureUpToDate(user._id);
    return this.view(pay.toObject());
  }

  /** Remove the pay. Paydays already received stay as income; ones not confirmed go with it. */
  async deletePay(id: string, user: IUser) {
    const pay = await this.ownPay(id, user);
    // run again from the start if it clashes with another change at the same moment
    await inTransaction(this.connection, async (session) => {
      await this.incomeModel.deleteMany({ pay: pay._id, status: { $in: [IncomeStatus.pending, IncomeStatus.ignored] } }, { session });
      await this.incomeModel.updateMany({ pay: pay._id }, { $set: { pay: null } }, { session });
      await this.payModel.deleteOne({ _id: pay._id }, { session });
    });
    return { deleted: true, id };
  }

  /* ------------------------- paydays coming due ------------------------- */

  /** Turn every payday up to today into an income waiting to be confirmed */
  async ensureUpToDate(userId?: Types.ObjectId | string) {
    const today = todayKey();
    const filter: any = { generatedThrough: { $lt: today } };
    if (userId) filter.user = new Types.ObjectId(String(userId));
    const pays = await this.payModel.find(filter);
    for (const pay of pays) await this.generate(pay, today);
  }

  private async generate(pay: PayDocument, today: string) {
    const days = paydaysBetween(pay, addDays(pay.generatedThrough, 1), today);
    if (days.length) {
      try {
        await this.incomeModel.insertMany(
          days.map((d) => ({
            name: pay.name,
            amountCents: pay.amountCents,
            date: dayKeyToDate(d),
            source: IncomeSource.manual,
            tags: [],
            files: [],
            notes: null,
            status: IncomeStatus.pending,
            pay: pay._id,
            payday: d,
            addedBy: pay.user,
            updatedBy: pay.user,
          })),
          { ordered: false },
        );
      } catch (e: any) {
        // already made (two requests at once): fine, anything else isn't
        const dupOnly = e?.code === 11000 || (e?.writeErrors ?? []).every((w: any) => (w?.code ?? w?.err?.code) === 11000);
        if (!dupOnly) throw e;
      }
    }
    pay.generatedThrough = today;
    await pay.save();
  }

  // Every hour: make today's paydays, and from 9am ask about them once
  @Cron('5 * * * *')
  async paydayCron() {
    try {
      await this.ensureUpToDate();
      if (DateTime.now().setZone(PAY_TZ).hour < NOTIFY_FROM_HOUR) return;
      const today = todayKey();
      const due = await this.incomeModel
        .find({ status: IncomeStatus.pending, pay: { $ne: null }, payday: today, notifiedAt: null })
        .lean();
      for (const inc of due) {
        // mark first so a slow push never asks twice
        const claimed = await this.incomeModel.updateOne({ _id: inc._id, notifiedAt: null }, { $set: { notifiedAt: new Date() } });
        if (claimed.modifiedCount) this.notify.paydayDue(inc.addedBy, inc);
      }
      if (due.length) this.logger.log(`Asked about ${due.length} payday(s) for ${today}`);
    } catch (e: any) {
      this.logger.error(`payday cron failed: ${e?.message ?? e}`, e?.stack);
    }
  }

  /* ---------------------------- Income tab ---------------------------- */

  private incomeView(i: any) {
    return {
      _id: i._id,
      name: i.name,
      amount: dollars(i.amountCents),
      date: dateToDayKey(i.date),
      payday: i.payday ?? null,
      pay: i.pay ?? null,
      notes: i.notes ?? null,
      status: i.status ?? IncomeStatus.confirmed,
      // the phone's tag for one-off money it added (dated ahead): it finds it here after a lost answer
      clientId: i.clientId ?? null,
    };
  }

  /**
   * Everything the top of the Income tab needs:
   *   toConfirm: paydays (and one-off money) whose day has come, oldest first, one card each
   *   upcoming:  what's still to come in the next weeks (paydays worked out + one-off money dated ahead)
   *   pays:      the person's pays
   */
  async overview(user: IUser) {
    await this.ensureUpToDate(user._id);
    const me = new Types.ObjectId(user._id);
    const today = todayKey();
    const horizon = addDays(today, UPCOMING_DAYS);
    const [pending, pays] = await Promise.all([
      this.incomeModel.find({ addedBy: me, status: IncomeStatus.pending }).sort({ date: 1, _id: 1 }).lean(),
      this.payModel.find({ user: me }).sort({ createdAt: 1 }).lean(),
    ]);
    const toConfirm = pending.filter((i) => dateToDayKey(i.date) <= today).map((i) => this.incomeView(i));
    const upcoming = [
      ...pending
        .filter((i) => dateToDayKey(i.date) > today && dateToDayKey(i.date) <= horizon)
        .map((i) => ({ ...this.incomeView(i), projected: false })),
      ...pays.flatMap((p) =>
        paydaysBetween(p, addDays(p.generatedThrough > today ? p.generatedThrough : today, 1), horizon).map((d) => ({
          _id: null,
          name: p.name,
          amount: dollars(p.amountCents),
          date: d,
          payday: d,
          pay: p._id,
          notes: null,
          status: IncomeStatus.pending,
          projected: true,
        })),
      ),
    ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    return {
      today,
      toConfirm,
      toConfirmTotal: dollars(pending.filter((i) => dateToDayKey(i.date) <= today).reduce((s, i) => s + i.amountCents, 0)),
      upcoming,
      pays: pays.map((p) => this.view(p, today)),
    };
  }

  /* --------------------------- arrived / didn't --------------------------- */

  /** One of this person's incomes (from a payday or one-off money), whatever its status */
  private async ownIncome(id: string, user: IUser, session: mongoose.ClientSession) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Income not found');
    const inc = await this.incomeModel
      .findOne({ _id: new Types.ObjectId(id), addedBy: new Types.ObjectId(user._id) })
      .session(session);
    if (!inc) throw new NotFoundException('Income not found');
    return inc;
  }

  /** It arrived: counts as received from now on */
  async confirm(id: string, body: ConfirmIncomeDto, user: IUser) {
    if (body.date != null) {
      if (!isDayKey(body.date)) throw new BadRequestException('Date must be a real date');
      if (body.date > todayKey()) throw new BadRequestException('It can’t have arrived in the future');
    }
    // run again from the start if it clashes with another change at the same moment (a double tap)
    return inTransaction(this.connection, async (session) => {
      const inc = await this.ownIncome(id, user, session);
      // Tapped twice (or the first answer got lost): it's already marked as received
      if (inc.status === IncomeStatus.confirmed) return this.incomeView(inc.toObject());
      if (inc.status !== IncomeStatus.pending) throw new BadRequestException('This one is already sorted');
      if (body.date == null && dateToDayKey(inc.date) > todayKey()) {
        throw new BadRequestException('This isn’t due yet. Pick the day it arrived.');
      }
      // paid early is fine, but not months before it was due (a typo)
      const due = inc.payday ?? dateToDayKey(inc.date);
      if (body.date != null && body.date < addDays(due, -EARLY_ARRIVAL_DAYS)) {
        throw new BadRequestException(`The day it arrived can be up to ${EARLY_ARRIVAL_DAYS} days before it was due`);
      }
      if (body.amount != null) inc.amountCents = cents(body.amount);
      if (body.date != null) inc.date = dayKeyToDate(body.date);
      if (body.notes !== undefined) inc.notes = body.notes?.trim() || null;
      inc.status = IncomeStatus.confirmed;
      inc.source = IncomeSource.manual;
      inc.updatedBy = new Types.ObjectId(user._id);
      await inc.save({ session });
      await this.incomeAnalytics.onIncomeAdd(
        { userId: inc.addedBy, amountCents: inc.amountCents, date: inc.date, tags: inc.tags ?? [], source: inc.source },
        session,
      );
      return this.incomeView(inc.toObject());
    });
  }

  /** Didn't get paid this time: it stops counting as expected */
  async missed(id: string, body: MissedIncomeDto, user: IUser) {
    // run again from the start if it clashes with another change at the same moment (a double tap)
    return inTransaction(this.connection, async (session) => {
      const inc = await this.ownIncome(id, user, session);
      // Tapped twice (or the first answer got lost): it's already marked as not paid
      if (inc.status === IncomeStatus.ignored) return this.incomeView(inc.toObject());
      if (inc.status !== IncomeStatus.pending) throw new BadRequestException('This one is already sorted');
      if (body.notes !== undefined) inc.notes = body.notes?.trim() || null;
      inc.status = IncomeStatus.ignored;
      inc.updatedBy = new Types.ObjectId(user._id);
      await inc.save({ session });
      return this.incomeView(inc.toObject());
    });
  }

  /* ----------------------------- moving over ----------------------------- */

  // Before pays, income was typed in as "received" or "expected". Expected entries become
  // not-yet-received income: past ones wait for the person to confirm, future ones are still to come.
  // Runs at start-up and only touches entries that have never had a status.
  async onModuleInit() {
    try {
      const old = await this.incomeModel
        .find({ source: IncomeSource.estimate, status: { $exists: false } })
        .lean();
      for (const inc of old) {
        const session = await this.connection.startSession();
        try {
          session.startTransaction();
          const res = await this.incomeModel.updateOne(
            { _id: inc._id, status: { $exists: false } },
            { $set: { status: IncomeStatus.pending, source: IncomeSource.manual } },
            { session },
          );
          if (res.modifiedCount) {
            // it was counted under "expected" in the person's analytics: take it back out
            await this.incomeAnalytics.onIncomeDelete(
              {
                userId: inc.addedBy,
                amountCents: inc.amountCents,
                date: inc.date,
                tags: inc.tags ?? [],
                source: inc.source,
                incomeType: (inc as any).incomeType,
              },
              session,
            );
          }
          await session.commitTransaction();
        } catch (e) {
          await session.abortTransaction();
          throw e;
        } finally {
          session.endSession();
        }
      }
      const rest = await this.incomeModel.updateMany({ status: { $exists: false } }, { $set: { status: IncomeStatus.confirmed } });
      if (old.length || rest.modifiedCount) {
        this.logger.log(`Income moved over: ${old.length} expected → waiting, ${rest.modifiedCount} marked received`);
      }
    } catch (e: any) {
      this.logger.error(`income move-over failed: ${e?.message ?? e}`, e?.stack);
    }
  }
}
