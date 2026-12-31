import * as moment from 'moment-timezone';
import { BillingFrequency } from './billing.interface';

/** What a bill's repeat dates are worked out from */
export interface BillScheduleLike {
    frequency: BillingFrequency | string;
    anchorDayOfMonth: number; // 1..31
    anchorMonth?: number | null; // 1..12, yearly only
    startDate: Date | string;
}

/**
 * The charge date after `current`. Monthly and yearly bills keep their day of the month: a bill on the
 * 31st is charged on the 28th/29th/30th in shorter months and back on the 31st after.
 */
export function nextBillDate(bill: BillScheduleLike, current: moment.Moment | Date, tz: string): moment.Moment {
    const cur = moment.tz(current, tz).startOf('day');
    const anchorDay = bill.anchorDayOfMonth;

    if (bill.frequency === BillingFrequency.weekly) return cur.clone().add(1, 'week');

    if (bill.frequency === BillingFrequency.yearly) {
        const anchorMonth = bill.anchorMonth ?? moment.tz(bill.startDate, tz).month() + 1;
        const temp = moment.tz({ year: cur.year() + 1, month: anchorMonth - 1, day: 1 }, tz);
        return temp.date(Math.min(anchorDay, temp.daysInMonth()));
    }

    // monthly (and the fallback)
    const next = cur.clone().add(1, 'month');
    return next.date(Math.min(anchorDay, next.daysInMonth()));
}

/**
 * The first charge date on or after `day`, stepping on from `current`. Used when a paused bill is
 * started again: the dates it was paused for are skipped, not charged.
 */
export function firstBillDateFrom(bill: BillScheduleLike, current: moment.Moment | Date, day: moment.Moment, tz: string) {
    let d = moment.tz(current, tz).startOf('day');
    const target = day.clone().startOf('day');
    for (let i = 0; i < 2000 && d.isBefore(target, 'day'); i++) d = nextBillDate(bill, d, tz);
    return d;
}
