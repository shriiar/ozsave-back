import { Types } from 'mongoose';

export interface IFile {
    id: string;
    name: string;
    mimeType: string;
    size: number;
}

export interface ICost {
    _id: string | Types.ObjectId;
    name: string;
    date?: Date;
    paidBy: Types.ObjectId;
    sharedBy: Types.ObjectId[];
    amountCents: number;
    files?: IFile[];
    notes?: string | null;
    addedBy: Types.ObjectId;
    updatedBy: Types.ObjectId;
    house: Types.ObjectId;
    createdAt?: Date;
    updatedAt?: Date;
}