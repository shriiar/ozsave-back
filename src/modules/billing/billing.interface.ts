import { Types } from 'mongoose';
import { CostCategory } from '../cost/cost.interface';

export enum BillingFrequency {
  weekly = 'weekly',
  monthly = 'monthly',
  yearly = 'yearly',
}

export interface IBillingFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
}

export interface IBilling {
  _id?: Types.ObjectId;

  name: string;

  // stored cents
  amountCents: number;

  category: CostCategory;

  // virtual in dollars (optional when you read via toJSON/toObject)
  amount?: number;

  frequency: BillingFrequency;

  // recurrence anchor
  startDate: Date;
  anchorDayOfMonth: number;      // 1..31
  anchorMonth?: number | null;   // 1..12 for yearly, null/undefined otherwise

  nextRunAt: Date;
  lastRunAt: Date | null;
  endDate: Date | null;

  isActive: boolean;

  paidBy: Types.ObjectId;
  sharedBy: Types.ObjectId[];

  files: IBillingFile[];
  notes: string | null;

  addedBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  house: Types.ObjectId | null;

  createdAt: Date;
  updatedAt: Date;
}