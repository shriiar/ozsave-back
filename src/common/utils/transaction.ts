import mongoose, { ClientSession } from 'mongoose';

/** A clash with another transaction at the same moment: safe to run the whole thing again */
function isClash(err: any): boolean {
    if (!err) return false;
    if (typeof err.hasErrorLabel === 'function' && err.hasErrorLabel('TransientTransactionError')) return true;
    if (Array.isArray(err.errorLabels) && err.errorLabels.includes('TransientTransactionError')) return true;
    if (err.code === 112 || err.codeName === 'WriteConflict') return true; // "Write conflict … yielding is disabled"
    // the database connection dropped for a moment before the transaction committed (it was rolled back)
    if (['MongoNetworkError', 'MongoNetworkTimeoutError', 'MongoPoolClearedError', 'MongoServerSelectionError'].includes(err.name)) return true;
    return /write ?conflict/i.test(String(err.message ?? ''));
}

function hasLabel(err: any, label: string): boolean {
    if (typeof err?.hasErrorLabel === 'function') return err.hasErrorLabel(label);
    return Array.isArray(err?.errorLabels) && err.errorLabels.includes(label);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs `work` in a transaction. When it clashes with another one at the same moment (two people in a
 * house adding costs at once, or a bill being charged while someone adds a cost), MongoDB aborts one of
 * them; that one is run again from the start instead of failing with "Something went wrong".
 *
 * MongoDB's own retry misses some clashes (a write conflict that reaches us without its "try again"
 * label), so those are run again here too, a few times, after a short random wait so the two don't
 * clash again straight away.
 *
 * So `work` may run more than once: it must read and write only through `session`, start from scratch
 * each time (no state kept from an earlier attempt), and leave notifications until after it returns.
 */
export async function inTransaction<T>(
    connection: mongoose.Connection,
    work: (session: ClientSession) => Promise<T>,
): Promise<T> {
    for (let attempt = 1; ; attempt++) {
        const session = await connection.startSession();
        try {
            let result: T;
            await session.withTransaction(async () => {
                result = await work(session);
            });
            return result!;
        } catch (err) {
            // a commit whose result is unknown is never run again here (it may have gone through)
            if (attempt >= 6 || !isClash(err) || hasLabel(err, 'UnknownTransactionCommitResult')) throw err;
            await sleep(20 * attempt + Math.floor(Math.random() * 40 * attempt));
        } finally {
            await session.endSession();
        }
    }
}
