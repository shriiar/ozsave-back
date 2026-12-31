// src/common/utils/index.ts

/**
 * Convert a dollar amount (float) into integer cents.
 * Ensures correct rounding and avoids floating point errors.
 */
export function toCents(amount: number): number {
    if (typeof amount !== 'number' || isNaN(amount)) {
      throw new Error('Invalid amount');
    }
  
    // Half a cent rounds up: 1.005 is 101 cents, 2.675 is 268. (amount * 100 can come out a hair under,
    // e.g. 1.005 * 100 = 100.49999999999999; toPrecision(15) tidies that before rounding.)
    const cents = Math.round(Number((Math.abs(amount) * 100).toPrecision(15)));
    return amount < 0 ? -cents : cents;
  }
  
  /**
   * Convert cents back to dollars (2 decimal places).
   */
  export function fromCents(cents: number): number {
    return Number((cents / 100).toFixed(2));
  }
  
  /**
   * Ensure two dates fall on the same day (in the same timezone).
   */
  export function isSameDay(a: Date, b: Date): boolean {
    return (
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate()
    );
  }
  
  /**
   * Clamp day-of-month (e.g. requested 31 -> Feb 28)
   */
  export function clampDay(year: number, monthIndex: number, day: number): number {
    const days = new Date(year, monthIndex + 1, 0).getDate();
    return Math.min(day, days);
  }