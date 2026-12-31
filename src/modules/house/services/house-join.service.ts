// House codes and join requests: anyone not in a house sends a code, a house admin approves.
// The sender is never told whether the code matched a house.
import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { randomInt } from 'crypto';
import mongoose, { Model, Types } from 'mongoose';
import { User } from 'src/modules/users/user/users.model';
import { IFullUser } from 'src/modules/users/user/users.interface';
import { House } from '../house.model';
import { NotificationService } from 'src/modules/notification/services/notification.service';
import { HouseJoinRequest, JOIN_REQUEST_STATUS } from '../house-join-request.model';
import { inTransaction } from 'src/common/utils/transaction';

// no 0/O, 1/I/L, so codes read and type cleanly
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
export const REQUEST_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const SEND_LIMIT_PER_HOUR = 10;
const HOUR_MS = 60 * 60 * 1000;

export const REQUEST_SENT = "Request sent. You'll join once a house admin approves it.";

export function normalizeCode(raw: string) {
    return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function makeCode() {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    return code;
}

@Injectable()
export class HouseJoinService {
    constructor(
        private readonly notify: NotificationService,
        @InjectModel(House.name) private readonly houseModel: Model<House>,
        @InjectModel(User.name) private readonly userModel: Model<User>,
        @InjectModel(HouseJoinRequest.name) private readonly requestModel: Model<HouseJoinRequest>,
        @InjectConnection() private readonly connection: mongoose.Connection,
    ) { }

    /** Gives the house a fresh unique code (also used when a house is made). */
    async setNewCode(houseId: Types.ObjectId | string, session?: mongoose.ClientSession) {
        for (let i = 0; i < 10; i++) {
            const code = makeCode();
            try {
                await this.houseModel.updateOne({ _id: new Types.ObjectId(String(houseId)) }, { $set: { code } }, { session });
                return code;
            } catch (err: any) {
                if (err?.code !== 11000) throw err; // taken: try another
            }
        }
        throw new HttpException('Could not make a house code. Try again.', HttpStatus.INTERNAL_SERVER_ERROR);
    }

    /** The code of the caller's house; older houses get one the first time it's asked for. */
    async getCode(user: IFullUser) {
        if (!user.house) throw new BadRequestException("You're not in a house");
        const house = await this.houseModel.findById(user.house).select('code').lean();
        if (!house) throw new NotFoundException('House not found');
        const code = house.code || (await this.setNewCode(house._id));
        return { code };
    }

    async renewCode(user: IFullUser) {
        const house = await this.adminHouse(user);
        return { code: await this.setNewCode(house._id) };
    }

    /** Send (or replace) the caller's request. Same answer whether or not the code is real. */
    async sendRequest(rawCode: string, user: IFullUser) {
        if (user.house) throw new BadRequestException("You're already in a house");
        const code = normalizeCode(rawCode);
        if (code.length !== CODE_LENGTH) throw new BadRequestException('House codes have 6 letters and numbers');

        const userId = new Types.ObjectId(String(user._id));
        const now = new Date();
        const existing = await this.requestModel.findOne({ user: userId }).lean();
        const recentSends = (existing?.recentSends || []).filter(d => now.getTime() - new Date(d).getTime() < HOUR_MS);
        if (recentSends.length >= SEND_LIMIT_PER_HOUR) {
            throw new HttpException('Too many requests. Try again in a little while.', HttpStatus.TOO_MANY_REQUESTS);
        }

        const house = await this.houseModel.findOne({ code }).select('_id').lean();
        // the admin hears about it once per request, not on every resend of the same one
        const alreadyWaiting =
            !!house && !!existing && existing.status === JOIN_REQUEST_STATUS.pending &&
            String(existing.house) === String(house._id) && new Date(existing.expiresAt).getTime() > now.getTime();
        await this.requestModel.updateOne(
            { user: userId },
            {
                $set: {
                    house: house?._id ?? null,
                    status: JOIN_REQUEST_STATUS.pending,
                    sentAt: now,
                    expiresAt: new Date(now.getTime() + REQUEST_LIFETIME_MS),
                    recentSends: [...recentSends, now],
                },
            },
            { upsert: true },
        );
        if (house && !alreadyWaiting) this.notify.joinRequestReceived(house._id, user);
        return { message: REQUEST_SENT };
    }

    /** What the sender sees: none, pending, not_approved (declined, expired, or a wrong code expired), or joined. */
    async myRequest(user: IFullUser) {
        // in a house (e.g. just approved): the app re-reads the account when it sees this
        if (user.house) return { status: 'joined' };
        const req = await this.requestModel.findOne({ user: new Types.ObjectId(String(user._id)) }).lean();
        if (!req || req.status === JOIN_REQUEST_STATUS.cancelled) return { status: 'none' };
        const expired = req.expiresAt.getTime() <= Date.now();
        const status = req.status === JOIN_REQUEST_STATUS.pending && !expired ? 'pending' : 'not_approved';
        return { status, sentAt: req.sentAt };
    }

    /** Cancel a waiting request, or clear a not-approved one. */
    async cancelRequest(user: IFullUser) {
        // keep the doc's send history for the rate limit; just make it inert
        await this.requestModel.updateOne(
            { user: new Types.ObjectId(String(user._id)) },
            { $set: { house: null, status: JOIN_REQUEST_STATUS.cancelled, expiresAt: new Date(0) } },
        );
        return { status: 'none' };
    }

    /** Waiting requests for the admin's house, newest first. */
    async houseRequests(user: IFullUser) {
        const house = await this.adminHouse(user);
        const list = await this.requestModel
            .find({ house: house._id, status: JOIN_REQUEST_STATUS.pending, expiresAt: { $gt: new Date() } })
            .sort({ sentAt: -1 })
            .populate({ path: 'user', select: 'name email house' })
            .lean();
        return list
            .filter((r: any) => r.user && !r.user.house)
            .map((r: any) => ({ _id: r._id, sentAt: r.sentAt, user: { _id: r.user._id, name: r.user.name, email: r.user.email } }));
    }

    async approve(requestId: string, user: IFullUser) {
        const house = await this.adminHouse(user);
        const req = await this.findOpenRequest(requestId, house._id);

        // One transaction, run again if it clashes (a double tap on Approve, or them making their own
        // house at the same moment). A second tap after they've joined this house just says it's done.
        let alreadyIn = false;
        try {
            alreadyIn = await inTransaction(this.connection, async (session) => {
                const them = await this.userModel.findById(req.user).select({ house: 1 }).session(session).lean();
                if (them?.house && String(them.house) === String(house._id)) return true;
                const joined = await this.userModel.updateOne(
                    { _id: req.user, $or: [{ house: null }, { house: { $exists: false } }] },
                    // they join as an ordinary member: being admin somewhere else never carries over
                    { $set: { house: house._id, houseInvitations: [], role: 'user' } },
                    { session },
                );
                if (joined.modifiedCount !== 1) {
                    throw new BadRequestException('This person has already joined a house');
                }
                const added = await this.houseModel.updateOne(
                    { _id: house._id, admin: new Types.ObjectId(String(user._id)) },
                    { $addToSet: { members: req.user }, $pull: { memberInvitations: req.user } },
                    { session },
                );
                // the house was deleted (or handed over) at this same moment: they don't join
                if (!added.matchedCount) throw new BadRequestException("This house isn't there any more.");
                // old email invites to other houses no longer apply
                await this.houseModel.updateMany({ memberInvitations: req.user }, { $pull: { memberInvitations: req.user } }, { session });
                await this.requestModel.deleteOne({ _id: req._id }, { session });
                return false;
            });
        } catch (err) {
            if (err instanceof BadRequestException) await this.requestModel.deleteOne({ _id: req._id });
            throw err;
        }
        if (alreadyIn) {
            await this.requestModel.deleteOne({ _id: req._id });
            return { approved: true };
        }
        this.notify.joinApproved(req.user, house.name, user);
        return { approved: true };
    }

    async decline(requestId: string, user: IFullUser) {
        const house = await this.adminHouse(user);
        const req = await this.findOpenRequest(requestId, house._id);
        await this.requestModel.updateOne({ _id: req._id }, { $set: { status: JOIN_REQUEST_STATUS.declined } });
        return { declined: true };
    }

    /** Called when someone makes or joins a house some other way. */
    async clearRequestOf(userId: Types.ObjectId | string, session?: mongoose.ClientSession) {
        await this.requestModel.updateOne(
            { user: new Types.ObjectId(String(userId)) },
            { $set: { house: null, status: JOIN_REQUEST_STATUS.cancelled, expiresAt: new Date(0) } },
            { session },
        );
    }

    private async adminHouse(user: IFullUser) {
        if (!user.house) throw new BadRequestException("You're not in a house");
        const house = await this.houseModel.findById(user.house).select('_id admin name').lean();
        if (!house) throw new NotFoundException('House not found');
        if (String(house.admin) !== String(user._id)) throw new ForbiddenException('Only the house admin can do this');
        return house;
    }

    private async findOpenRequest(requestId: string, houseId: Types.ObjectId | string) {
        if (!Types.ObjectId.isValid(requestId)) throw new NotFoundException('Request not found');
        const req = await this.requestModel.findOne({
            _id: new Types.ObjectId(requestId),
            house: new Types.ObjectId(String(houseId)),
            status: JOIN_REQUEST_STATUS.pending,
            expiresAt: { $gt: new Date() },
        }).lean();
        if (!req) throw new NotFoundException('This request is no longer waiting');
        return req;
    }
}
