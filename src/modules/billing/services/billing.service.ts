import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Model, Types } from 'mongoose';
import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';
import { Cost } from 'src/modules/cost/cost.model';
import * as moment from 'moment-timezone';
import { IUser } from 'src/modules/users/user/users.interface';
import { Billing } from '../billing.model';

@Injectable()
export class BillingService {

    constructor(
        @InjectModel(Billing.name) private readonly billingModel: Model<any>,
        @InjectModel(Cost.name) private readonly costModel: Model<Cost>,
        @InjectConnection() private readonly connection: mongoose.Connection,
    ) { }

    async getBillings(
        page: number,
        limit: number,
        filter: any,
        user: IUser,
    ) {
        page = page || 1;
        limit = limit || 10;
        const skip = (page - 1) * limit;

        let {
            frequency,
            paidBy,
            isActive,
            from,
            to,
            sortBy,
            sortOrder,
        } = filter;

        // Parse date range (on startDate) similar to costs
        if (from) {
            from = moment
                .tz(from, 'YYYY-MM-DD', DEFAULT_TIMEZONE)
                .startOf('day')
                .toDate();
        }
        if (to) {
            to = moment
                .tz(to, 'YYYY-MM-DD', DEFAULT_TIMEZONE)
                .endOf('day')
                .toDate();
        }

        const today = moment.tz(DEFAULT_TIMEZONE);

        if (!from && to) from = today.startOf('day').toDate();
        if (from && !to) to = today.endOf('day').toDate();

        const searchCond: any[] = [];

        // date window on startDate
        if (from) {
            searchCond.push({ startDate: { $gte: from } });
        }
        if (to) {
            searchCond.push({ startDate: { $lte: to } });
        }

        if (frequency) {
            searchCond.push({ frequency });
        }

        if (paidBy) {
            searchCond.push({ paidBy: new Types.ObjectId(paidBy) });
        }

        if (typeof isActive === 'boolean' || isActive === 'true' || isActive === 'false') {
            const bool =
                typeof isActive === 'boolean' ? isActive : isActive === 'true';
            searchCond.push({ isActive: bool });
        }

        const matchStage = {
            $match: {
                ...(searchCond.length && { $and: searchCond }),
                house: new Types.ObjectId(user.house),
            },
        };

        const [res] = await this.billingModel.aggregate([
            matchStage,
            {
                // same userShare logic as costs, in case billing is shared
                $addFields: {
                    userShare: {
                        $cond: {
                            if: { $in: [new Types.ObjectId(user._id), '$sharedBy'] },
                            then: {
                                $round: [
                                    {
                                        $divide: [
                                            { $divide: ['$amountCents', 100] },
                                            { $size: '$sharedBy' },
                                        ],
                                    },
                                    2,
                                ],
                            },
                            else: 0,
                        },
                    },
                },
            },
            {
                $project: {
                    _id: 1,
                    name: 1,
                    startDate: 1,
                    frequency: 1,
                    isActive: 1,
                    nextRunAt: 1,
                    // expose dollars to UI
                    amount: { $round: [{ $divide: ['$amountCents', 100] }, 2] },
                    amountCents: 1,
                    userShare: 1,
                },
            },
            {
                $facet: {
                    data: [
                        { $sort: sortBy ? { [sortBy]: sortOrder } : { _id: -1 } },
                        { $skip: skip },
                        { $limit: limit },
                    ],
                    total: [{ $count: 'total' }],
                    amounts: [
                        { $sort: sortBy ? { [sortBy]: sortOrder } : { _id: -1 } },
                        { $skip: skip },
                        { $limit: limit },
                        {
                            $group: {
                                _id: null,
                                totalUserShare: { $sum: { $ifNull: ['$userShare', 0] } },
                                totalAmountCents: {
                                    $sum: { $ifNull: ['$amountCents', 0] },
                                },
                            },
                        },
                        {
                            $project: {
                                _id: 0,
                                totalUserShare: { $round: ['$totalUserShare', 2] },
                                totalAmount: {
                                    $round: [{ $divide: ['$totalAmountCents', 100] }, 2],
                                },
                            },
                        },
                    ],
                },
            },
            {
                $project: {
                    data: 1,
                    total: { $arrayElemAt: ['$total.total', 0] },
                    amounts: { $arrayElemAt: ['$amounts', 0] },
                },
            },
        ]);

        return res;
    }


    async getSingleBilling(billingId: string, user: IUser) {
        const billing = await this.billingModel
            .findOne({
                _id: new Types.ObjectId(billingId),
                house: new Types.ObjectId(user.house),
            })
            .populate('paidBy', 'name email')
            .populate('addedBy', 'name email')
            .populate('updatedBy', 'name email')
            .populate('sharedBy', 'name email');

        if (!billing) throw new Error('Billing not found');

        // user share in dollars to 2dp (same logic as cost)
        const included = billing.sharedBy.some(u =>
            new Types.ObjectId(u._id).toString() ===
            new Types.ObjectId(user._id).toString()
        );

        const amountDollars = +(billing.amountCents / 100).toFixed(2);

        const userShare = included
            ? +((billing.amountCents / 100) / billing.sharedBy.length).toFixed(2)
            : 0;

        return {
            ...billing.toObject(),
            amount: amountDollars, // expose dollars
            userShare,
        };
    }
}