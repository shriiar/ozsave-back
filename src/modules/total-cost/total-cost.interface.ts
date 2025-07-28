import { Types } from 'mongoose';

export interface ITotalCostItem {
  itemId: Types.ObjectId | string;
  sharedBy: Types.ObjectId | string;
}

export interface ITotalCost {
  _id: Types.ObjectId | string;
  name: string;
  price: number;
  quantity: number;
  totalPrice: number;
  categorized: boolean;
  paidBy: Types.ObjectId | string;
  items: ITotalCostItem[];
  houseCost: Types.ObjectId | string | null;
  user: Types.ObjectId | string;
  house: Types.ObjectId | string;
  createdAt?: Date;
  updatedAt?: Date;
}