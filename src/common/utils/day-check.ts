import * as moment from 'moment-timezone';
import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';

// A date someone sends: YYYY-MM-DD, or the same day with a time (2026-03-01T00:00:00.000Z, as the app
// sends it). The day must be a real one (no 30 February) and fall between EARLIEST_DAY and a year from today.

const DAY_OR_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

export const EARLIEST_DAY = '2000-01-01';

/** The latest day allowed: a year from today */
export function latestDay(): string {
    return moment.tz(DEFAULT_TIMEZONE).add(1, 'year').format('YYYY-MM-DD');
}

/** The YYYY-MM-DD day of a date someone sent, or null when it isn't a real day written that way */
export function realDay(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const m = DAY_OR_TIME.exec(raw);
    if (!m) return null;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const check = new Date(Date.UTC(y, mo - 1, d));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
    // the time part has to make sense too (no 25:00)
    if (!Number.isFinite(new Date(raw).getTime())) return null;
    return `${m[1]}-${m[2]}-${m[3]}`;
}

/** A real day between EARLIEST_DAY and a year from today */
export function isDayInRange(raw: unknown): boolean {
    const day = realDay(raw);
    return !!day && day >= EARLIEST_DAY && day <= latestDay();
}
