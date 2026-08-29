import mongoose from 'mongoose';
import { IncomeSource, IncomeStatus, IncomeType } from './income.model';

export type TIncomeStatus = keyof typeof IncomeStatus; // if you prefer
export type TIncomeSource = keyof typeof IncomeSource;
export type TIncomeType = keyof typeof IncomeType;

export interface IIncomeFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
}

export interface IIncome {
  _id?: string | mongoose.Types.ObjectId;

  name: string;
  date: Date;

  amountCents: number;

  status: IncomeStatus;   // confirmed | pending | ignored
  source: IncomeSource;   // manual | import | estimate
  incomeType: IncomeType; // tfn | abn | cash

  receivedBy: mongoose.Types.ObjectId;

  job?: mongoose.Types.ObjectId | null;

  externalRef?: string | null;
  tags?: string[];

  files?: IIncomeFile[];
  notes?: string | null;

  addedBy: mongoose.Types.ObjectId;
  updatedBy: mongoose.Types.ObjectId;
  house: mongoose.Types.ObjectId;

  createdAt?: Date;
  updatedAt?: Date;
}