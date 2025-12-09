// src/common/utils/index.ts

/**
 * Convert a dollar amount (float) into integer cents.
 * Ensures correct rounding and avoids floating point errors.
 */
export function toCents(amount: number): number {
    if (typeof amount !== 'number' || isNaN(amount)) {
      throw new Error('Invalid amount');
    }
  
    // Round to 2 decimals first, then convert to cents.
    const rounded = Number(amount.toFixed(2));
    return Math.round(rounded * 100);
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