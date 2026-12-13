import { Types } from 'mongoose';

type Shared = {
    house?: Types.ObjectId | null;
    addedBy?: Types.ObjectId | null;
    paidBy?: Types.ObjectId | null;
    sharedBy?: Types.ObjectId[] | null;
};

export const NOT_YOURS_TO_CHANGE = "Only the people on this, or the house admin, can change or delete it.";

/**
 * Who may edit or delete a shared cost or bill: whoever added it, paid it or
 * shares it, and the house admin. Housemates who aren't on it can still see it.
 * (Personal items are already limited to their owner by the lookup.)
 */
export function canChangeShared(doc: Shared, user: { _id?: any; role?: string }): boolean {
    if (!doc.house) return true;
    if (user.role === 'admin') return true;
    if (!user._id) return false;
    const me = String(user._id);
    return [doc.addedBy, doc.paidBy, ...(doc.sharedBy ?? [])].some((id) => id && String(id) === me);
}
