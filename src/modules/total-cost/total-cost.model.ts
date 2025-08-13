import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import mongoose from "mongoose";

@Schema({ timestamps: false, _id: false })
export class TotalCostItem {
    @Prop({
        type: mongoose.Schema.Types.ObjectId,
        ref: 'ItemCost',
        required: true
    })
    itemId: mongoose.Types.ObjectId;

    @Prop({
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    })
    sharedBy: mongoose.Types.ObjectId;
}
export const TotalCostItemSchema = SchemaFactory.createForClass(TotalCostItem);

@Schema({ timestamps: true, autoIndex: true })
export class TotalCost {

    _id: string | mongoose.Types.ObjectId;

    @Prop({ required: true })
    name: string;

    @Prop({ required: true })
    price: number;

    @Prop({ required: true, default: 1 })
    quantity: number;

    @Prop({ required: true })
    totalPrice: number;

    @Prop({
        required: true,
        default: false
    })
    categorized: boolean;

    @Prop({
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    })
    paidBy: mongoose.Types.ObjectId;

    @Prop({
        type: [TotalCostItemSchema],
        required: true
    })
    items: TotalCostItem[];

    @Prop({
        type: mongoose.Schema.Types.ObjectId,
        ref: 'HouseCost',
        required: false,
        default: null,
    })
    houseCost: mongoose.Types.ObjectId;

    @Prop({
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    })
    user: mongoose.Types.ObjectId;

    @Prop({
        type: mongoose.Schema.Types.ObjectId,
        ref: 'House',
        required: true,
    })
    house: mongoose.Types.ObjectId;
}

export const TotalCostSchema = SchemaFactory.createForClass(TotalCost);