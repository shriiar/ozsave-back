import { Types } from "mongoose";

export interface IBalance {
    _id: string | Types.ObjectId;
    from: Types.ObjectId;
    to: Types.ObjectId;  
    amountCents: number;      
    house: Types.ObjectId; 
    updatedAt?: Date;    
    createdAt?: Date; 
}