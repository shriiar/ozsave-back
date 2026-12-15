// Payday maths on plain 'YYYY-MM-DD' day keys (no time zones involved once you have the key).
import { DateTime } from 'luxon';

export const PAY_TZ = 'Australia/Melbourne';

export type Schedule = {
  frequency: 'weekly' | 'fortnightly' | 'monthly' | string;
  anchor: string;
  endDayKey?: string | null;
};

const MS_DAY = 86_400_000;
const toMs = (key: string) => Date.parse(`${key}T00:00:00.000Z`);
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const isDayKey = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(toMs(s)) && fromMs(toMs(s)) === s;

/** Today in Australia, as a day key */
export const todayKey = () => DateTime.now().setZone(PAY_TZ).toFormat('yyyy-LL-dd');

export const addDays = (key: string, days: number) => fromMs(toMs(key) + days * MS_DAY);

/** Stored dates are the day's UTC midnight (same as incomes typed in the app) */
export const dayKeyToDate = (key: string) => new Date(toMs(key));
export const dateToDayKey = (d: Date | string) => new Date(d).toISOString().slice(0, 10);

/** Monthly paydays keep the anchor's day, or the month's last day when it's shorter */
function monthly(anchor: string, k: number) {
  const [y, m, d] = anchor.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + k, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return fromMs(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last)));
}

/** Paydays from `from` to `to` (both included), never before the anchor or after the end */
export function paydaysBetween(s: Schedule, from: string, to: string): string[] {
  const start = from > s.anchor ? from : s.anchor;
  const end = s.endDayKey && s.endDayKey < to ? s.endDayKey : to;
  if (start > end) return [];
  const out: string[] = [];
  if (s.frequency === 'monthly') {
    const [ay, am] = s.anchor.split('-').map(Number);
    const [sy, sm] = start.split('-').map(Number);
    for (let k = Math.max(0, (sy - ay) * 12 + (sm - am) - 1); ; k++) {
      const day = monthly(s.anchor, k);
      if (day > end) break;
      if (day >= start) out.push(day);
    }
    return out;
  }
  const step = s.frequency === 'weekly' ? 7 : 14;
  const behind = Math.round((toMs(start) - toMs(s.anchor)) / MS_DAY);
  for (let day = addDays(s.anchor, Math.ceil(behind / step) * step); day <= end; day = addDays(day, step)) out.push(day);
  return out;
}

/** The first payday on or after `from` (null once stopped) */
export function nextPayday(s: Schedule, from: string): string | null {
  const horizon = addDays(from, 62);
  return paydaysBetween(s, from, horizon)[0] ?? null;
}
