/** Page size from a query param: 10 by default, never below 1 or above 100. */
export function pageLimit(raw: unknown, fallback = 10): number {
    const n = Math.floor(Number(raw));
    if (!Number.isFinite(n) || n <= 0) return fallback;
    return Math.min(n, 100);
}
