// analytics.interfaces.ts
import { Types } from 'mongoose';

export type IdLike = Types.ObjectId | string;

export interface IAnalyticsTotals {
  amountCents: number;
  count: number;       // number of costs on that day
}

export type IAnalyticsPaidByMap = Record<string, number>;

export interface IAnalytics {
  _id?: Types.ObjectId;
  house: Types.ObjectId;

  day: Date;

  dayKey: string; // YYYY-MM-DD format

  totals: IAnalyticsTotals;

  paidBy: IAnalyticsPaidByMap;

  createdAt?: Date;
  updatedAt?: Date;
}

/** Service input for add/remove/edit bumps */
export interface AnalyticsBumpInput {
  houseId: IdLike;
  date: Date;
  payerId: IdLike;
  amountCents: number;
}