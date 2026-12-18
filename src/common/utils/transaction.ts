import mongoose, { ClientSession } from 'mongoose';

/**
 * Runs `work` in a transaction. When it clashes with another one at the same moment (two people in a
 * house adding costs at once, or a bill being charged while someone adds a cost), MongoDB aborts one of
 * them; that one is run again from the start instead of failing with "Something went wrong".
 *
 * So `work` may run more than once: it must read and write only through `session`, start from scratch
 * each time (no state kept from an earlier attempt), and leave notifications until after it returns.
 */
export async function inTransaction<T>(
    connection: mongoose.Connection,
    work: (session: ClientSession) => Promise<T>,
): Promise<T> {
    const session = await connection.startSession();
    try {
        let result: T;
        await session.withTransaction(async () => {
            result = await work(session);
        });
        return result!;
    } finally {
        await session.endSession();
    }
}
