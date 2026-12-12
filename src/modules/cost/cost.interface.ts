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
    category: CostCategory;
    files?: IFile[];
    notes?: string | null;
    addedBy: Types.ObjectId;
    updatedBy: Types.ObjectId;
    house: Types.ObjectId | null;
    createdAt?: Date;
    updatedAt?: Date;
}

export enum CostCategory {
    groceries = "groceries",
    rent = "rent",
    utilities = "utilities",
    transport = "transport", // displayed as "Public Transport" on the frontend — value unchanged, label only
    private_transport = "private_transport",
    eating_out = "eating_out",
    shopping = "shopping",
    health = "health",
    entertainment = "entertainment",
    education = "education",
    subscriptions = "subscriptions",
    personal_care = "personal_care",
    insurance = "insurance",
    travel = "travel",
    other = "other"
}