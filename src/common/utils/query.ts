import { Types } from 'mongoose';

// Checks for values that come straight from a request's query string or path. A bad value is turned down
// with a plain 400 (a plain `throw new Error` is how services do that) instead of crashing with a 500.

/**
 * An id from the query string (e.g. ?paidBy=...): null when left out, otherwise it must be one id written
 * as text. Anything else (?paidBy=xyz, ?paidBy[$ne]=x, the same param twice) is turned down.
 */
export function queryObjectId(raw: unknown): Types.ObjectId | null {
    if (raw === undefined || raw === null || raw === '') return null;
    if (typeof raw !== 'string' || !/^[a-f0-9]{24}$/i.test(raw)) throw new Error('Invalid request');
    return new Types.ObjectId(raw);
}

/** A plain text filter from the query string (e.g. ?category=groceries): undefined when left out; text only. */
export function queryText(raw: unknown): string | undefined {
    if (raw === undefined || raw === null || raw === '') return undefined;
    if (typeof raw !== 'string') throw new Error('Invalid request');
    return raw;
}

/** Page number for page mode: 1 when left out or not a whole number above 0, never past page 100,000. */
export function pageNumber(raw: unknown): number {
    const n = Math.floor(Number(raw));
    if (!Number.isFinite(n) || n < 1) return 1;
    return Math.min(n, 100_000);
}

/**
 * Sorting for page mode: only the fields in `allowed` (what the person can sort by -> the stored field),
 * newest/biggest first unless sortOrder is 1. Nothing chosen (or a field we don't know): newest added first.
 */
export function pageSort(sortBy: unknown, sortOrder: unknown, allowed: Record<string, string>): Record<string, 1 | -1> {
    const order: 1 | -1 = Number(sortOrder) === 1 ? 1 : -1;
    const field = typeof sortBy === 'string' && Object.prototype.hasOwnProperty.call(allowed, sortBy) ? allowed[sortBy] : null;
    return field ? { [field]: order, _id: order } : { _id: -1 };
}
