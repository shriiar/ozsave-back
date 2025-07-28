import mongoose, { Types } from 'mongoose';

export interface IFile {
    id: string;
    name: string;
    mimeType: string;
    size: number;
}

export interface IHouseCostItemDto {
    name: string;
    price: number;
    quantity: number;
    totalCost?: number;
    sharedBy: string[]; 
}

export interface IHouseCost {
    _id?: string | Types.ObjectId;
    storeName: string;
    date?: Date;
    categorized: boolean;
    paidBy: Types.ObjectId | string;
    items: mongoose.Types.ObjectId[];
    user: string | Types.ObjectId;
    house: string | Types.ObjectId;
    files?: File[];
    notes?: string | null;
    createdAt?: Date;
    updatedAt?: Date;
}