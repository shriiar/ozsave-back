import { Types } from "mongoose";

export interface IItemCost {
    _id?: string | Types.ObjectId;
    name: string;
    price: number;
    quantity: number;
    totalPrice: number;
    paidBy: Types.ObjectId | string;
    singleCost?: Types.ObjectId | null;
    totalCost?: Types.ObjectId | null;
    houseCost?: Types.ObjectId | null;
    user: Types.ObjectId;
    house: Types.ObjectId;
}