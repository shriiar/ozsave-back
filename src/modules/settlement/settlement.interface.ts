import { Types } from 'mongoose';

export interface Settlement {
    _id: string;
    house: string;
  
    fromUser: Types.ObjectId; // payer (debtor)
    toUser: Types.ObjectId;   // receiver (creditor)
  
    amountCents: number;
    date: string; // ISO
    note?: string;
  
    createdAt: string;
    updatedAt: string;
  };