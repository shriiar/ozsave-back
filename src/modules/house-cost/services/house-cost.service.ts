// import { Injectable } from '@nestjs/common';
// import * as moment from 'moment-timezone';
// import { InjectConnection, InjectModel } from '@nestjs/mongoose';
// import mongoose, { Model, Types } from 'mongoose';
// import { User } from 'src/modules/users/user/users.model';
// import { HouseCost } from '../house-cost.model';
// import { AddHouseCostDto, EditHouseCostDto } from '../house-cost.validation';
// import { IUser } from 'src/modules/users/user/users.interface';
// import { COLLECTIONS } from 'src/common/config/consts';
// import { House } from 'src/modules/house/house.model';
// import { SingleCost } from 'src/modules/single-cost/single-cost.model';
// import { Console } from 'console';
// import { IHouseCostItemDto } from '../house-cost.interface';
// import { IItemCost } from 'src/modules/item-cost/item-cost.interface';
// import { ItemCost } from 'src/modules/item-cost/item-cost.model';
// import { TotalCost } from 'src/modules/total-cost/total-cost.model';
// import { ITotalCost } from 'src/modules/total-cost/total-cost.interface';
// import { CommonService } from 'src/common/services/common.service';
// import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';
// import { share } from 'rxjs';

// @Injectable()
// export class HouseCostService {

//     constructor(
//         @InjectModel(User.name) private readonly userModel: Model<User>,
//         @InjectModel(House.name) private readonly houseModel: Model<House>,
//         @InjectModel(ItemCost.name) private readonly itemCostModel: Model<ItemCost>,
//         @InjectModel(TotalCost.name) private readonly totalCostModel: Model<TotalCost>,
//         @InjectModel(HouseCost.name) private readonly houseCostModel: Model<HouseCost>,
//         @InjectConnection() private readonly connection: mongoose.Connection,
//         private readonly commonService: CommonService,
//     ) { }

//     async getHouseCosts(page: number, limit: number, filter: any, user: IUser) {

//         console.log(user?._id)

//         page = page || 1;
//         limit = limit || 10;
//         const skip = (page - 1) * limit;

//         let { from, to, sortBy, sortOrder } = filter;

//         // If from and to are provided, parse them; otherwise default to today
//         if (from) from = moment.tz(from, 'YYYY-MM-DD', DEFAULT_TIMEZONE).startOf('day').toDate();
//         if (to) to = moment.tz(to, 'YYYY-MM-DD', DEFAULT_TIMEZONE).endOf('day').toDate();

//         const today = moment(DEFAULT_TIMEZONE);

//         if (!from && to) from = today.startOf('day').toDate();
//         if (from && !to) to = today.endOf('day').toDate();

//         const searchCond: any[] = [];

//         if (from) {
//             searchCond.push({ date: { $gte: from } });
//         }
//         if (to) {
//             searchCond.push({ date: { $lte: to } });
//         }

//         const matchStage = {
//             $match: {
//                 ...(searchCond.length && { $and: searchCond }),
//                 house: new Types.ObjectId(user.house),
//             }
//         };

//         const userId = new Types.ObjectId(user._id);

//         const lookupStage = [
//             // Lookup totalCosts
//             {
//                 $lookup: {
//                     from: COLLECTIONS.totalCosts,
//                     localField: "totalCosts",
//                     foreignField: "_id",
//                     as: "totalCosts"
//                 }
//             },

//             // Lookup itemsCost (flatten itemIds from totalCosts.items)
//             // {
//             //     $lookup: {
//             //         from: COLLECTIONS.itemCosts,
//             //         let: {
//             //             itemIds: {
//             //                 $reduce: {
//             //                     input: "$totalCosts",
//             //                     initialValue: [],
//             //                     in: {
//             //                         $concatArrays: [
//             //                             "$$value",
//             //                             {
//             //                                 $map: {
//             //                                     input: { $ifNull: ["$$this.items", []] },
//             //                                     as: "it",
//             //                                     in: "$$it.itemId"
//             //                                 }
//             //                             }
//             //                         ]
//             //                     }
//             //                 }
//             //             }
//             //         },
//             //         pipeline: [
//             //             { $match: { $expr: { $in: ["$_id", { $ifNull: ["$$itemIds", []] }] } } }
//             //         ],
//             //         as: "itemsCost"
//             //     }
//             // },

//             // {
//             //     $lookup: {
//             //         from: COLLECTIONS.users,
//             //         let: {
//             //             sharedByIds: {
//             //                 $reduce: {
//             //                     input: "$totalCosts",
//             //                     initialValue: [],
//             //                     in: {
//             //                         $concatArrays: [
//             //                             "$$value",
//             //                             {
//             //                                 $map: {
//             //                                     input: { $ifNull: ["$$this.items", []] },
//             //                                     as: "it",
//             //                                     in: "$$it.sharedBy"
//             //                                 }
//             //                             }
//             //                         ]
//             //                     }
//             //                 }
//             //             }
//             //         },
//             //         pipeline: [
//             //             { $match: { $expr: { $in: ["$_id", { $ifNull: ["$$sharedByIds", []] }] } } }
//             //         ],
//             //         as: "sharedBy"
//             //     }
//             // },


//             // -------->>>>>>>>>>>>>>>>>>>>>
//             // get specific items shared by the user
//             // {
//             //     $lookup: {
//             //         from: COLLECTIONS.itemCosts,
//             //         let: {
//             //             filteredItemIds: {
//             //                 $reduce: {
//             //                     input: "$totalCosts",
//             //                     initialValue: [],
//             //                     in: {
//             //                         $concatArrays: [
//             //                             "$$value",
//             //                             {
//             //                                 $map: {
//             //                                     input: {
//             //                                         $filter: {
//             //                                             input: { $ifNull: ["$$this.items", []] },
//             //                                             as: "it",
//             //                                             cond: {
//             //                                                 $in: [
//             //                                                     new Types.ObjectId(user._id),
//             //                                                     {
//             //                                                         $cond: [
//             //                                                             { $isArray: "$$it.sharedBy" },
//             //                                                             "$$it.sharedBy",
//             //                                                             {
//             //                                                                 $cond: [
//             //                                                                     { $eq: ["$$it.sharedBy", null] },
//             //                                                                     [],
//             //                                                                     ["$$it.sharedBy"]
//             //                                                                 ]
//             //                                                             }
//             //                                                         ]
//             //                                                     }
//             //                                                 ]
//             //                                             }
//             //                                         }
//             //                                     },
//             //                                     as: "filteredItem",
//             //                                     in: "$$filteredItem.itemId"
//             //                                 }
//             //                             }
//             //                         ]
//             //                     }
//             //                 }
//             //             }
//             //         },
//             //         pipeline: [
//             //             {
//             //                 $match: {
//             //                     $expr: {
//             //                         $in: ["$_id", { $ifNull: ["$$filteredItemIds", []] }]
//             //                     }
//             //                 }
//             //             }
//             //         ],
//             //         as: "itemsCost"
//             //     }
//             // },

//             // Lookup paidBy user
//             // {
//             //     $lookup: {
//             //         from: COLLECTIONS.users,
//             //         localField: "paidBy",
//             //         foreignField: "_id",
//             //         as: "paidBy"
//             //     }
//             // },

//             // Add calculated fields
//             {
//                 $addFields: {
//                     // paidBy: { $arrayElemAt: ["$paidBy", 0] },

//                     // totalPrice: {
//                     //     $round: [
//                     //         {
//                     //             $sum: {
//                     //                 $map: {
//                     //                     input: "$itemsCost",
//                     //                     as: "item",
//                     //                     in: { $multiply: ["$$item.price", "$$item.quantity"] }
//                     //                 }
//                     //             }
//                     //         },
//                     //         2
//                     //     ]
//                     // },

//                     totalPrice: {
//                         $sum: "$totalCosts.totalPrice"
//                     },

//                     // sharedBy: {
//                     //     $map: {
//                     //         input: "$sharedBy",
//                     //         as: "user",
//                     //         in: {
//                     //             _id: "$$user._id",
//                     //             name: "$$user.name",
//                     //             email: "$$user.email"
//                     //         }
//                     //     }
//                     // },

//                     // items: {
//                     //     $map: {
//                     //         input: "$itemsCost",
//                     //         as: "item",
//                     //         in: {
//                     //             _id: "$$item._id",
//                     //             name: "$$item.name",
//                     //             price: "$$item.price",
//                     //             quantity: "$$item.quantity",
//                     //             totalPrice: "$$item.totalPrice"
//                     //         }
//                     //     }
//                     // },
//                 }
//             }
//         ];

//         const [res] = await this.houseCostModel.aggregate([
//             matchStage,
//             ...lookupStage,
//             {
//                 $project: {
//                     _id: 1,
//                     storeName: 1,
//                     date: 1,
//                     categorized: 1,
//                     notes: 1,
//                     createdAt: 1,
//                     updatedAt: 1,
//                     totalPrice: 1,
//                 }
//             },
//             {
//                 $facet: {
//                     data: [
//                         { $sort: sortBy ? { [sortBy]: sortOrder } : { _id: -1 } },
//                         { $skip: skip },
//                         { $limit: limit }
//                     ],
//                     total: [
//                         { $count: "total" }
//                     ]
//                 }
//             }
//         ]);

//         console.log(res);
//         return res;
//     }

//     // add house cost
//     async addHouseCost(body: AddHouseCostDto, user: IUser) {

//         const session = await this.connection.startSession();

//         try {
//             session.startTransaction();

//             // categorized if false then change quantity of item to 1, as we are expecting only 1 item
//             if (!body.categorized) {
//                 body = await this.changeQuantity(body);
//             }

//             const sharedUserIds = getUniqueUserIds(
//                 body.items.map(item => ({
//                     ...item,
//                     sharedBy: item.sharedBy.map(id => id.toString()),
//                 }))
//             );

//             const [res] = await this.houseModel.aggregate([
//                 {
//                     $match: {
//                         _id: new Types.ObjectId(user.house),
//                         members: {
//                             $all: [
//                                 new Types.ObjectId(user._id),
//                                 new Types.ObjectId(body.paidBy),
//                                 ...sharedUserIds.map(id => new Types.ObjectId(id))
//                             ]
//                         }
//                     }
//                 }
//             ]);

//             if (!res) throw new Error("Invalid request");

//             const newHouseCostId = new mongoose.Types.ObjectId();

//             const itemCostDocs: IItemCost[] = [];
//             const houseCostItems: {
//                 itemIds: Types.ObjectId[];
//                 sharedBy: Types.ObjectId[];
//             }[] = [];

//             const totalCostDocs: ITotalCost[] = [];
//             const totalCostIds: Types.ObjectId[] = [];

//             for (const item of body.items) {
//                 const { name, price, quantity, sharedBy } = item;
//                 const sharedByObjectIds = sharedBy.map(id => new Types.ObjectId(id));
//                 const itemIds: Types.ObjectId[] = [];

//                 // STEP 1: Work on TOTAL, not on PRICE
//                 const totalPriceCents = Math.round(price * quantity * 100);

//                 const basePerPerson = Math.floor(totalPriceCents / sharedBy.length);
//                 const remainder = totalPriceCents % sharedBy.length;

//                 const centsDistribution = sharedBy.map((_, index) =>
//                     index < remainder ? basePerPerson + 1 : basePerPerson
//                 );

//                 const totalCostItems: { itemId: Types.ObjectId, sharedBy: Types.ObjectId }[] = [];

//                 // TotalCost doc
//                 const totalCostId = new Types.ObjectId();
//                 totalCostIds.push(totalCostId);

//                 sharedBy.forEach((userId: string, index: number) => {
//                     const _id = new Types.ObjectId();
//                     const userTotalPrice = centsDistribution[index] / 100;
//                     const userPrice = parseFloat((userTotalPrice / quantity).toFixed(2)); // Price per unit (average)

//                     itemCostDocs.push({
//                         _id,
//                         name,
//                         price: userPrice,
//                         quantity,
//                         totalPrice: userTotalPrice,
//                         paidBy: new Types.ObjectId(body.paidBy),
//                         user: new Types.ObjectId(userId),
//                         house: new Types.ObjectId(user.house),
//                         singleCost: null,
//                         totalCost: totalCostId,
//                         houseCost: newHouseCostId,
//                     });

//                     itemIds.push(_id);

//                     totalCostItems.push({
//                         itemId: _id,
//                         sharedBy: new Types.ObjectId(userId)
//                     });
//                 });

//                 // HouseCost.items entry
//                 houseCostItems.push({
//                     itemIds,
//                     sharedBy: sharedByObjectIds,
//                 });

//                 totalCostDocs.push({
//                     _id: totalCostId,
//                     name,
//                     price,
//                     quantity,
//                     totalPrice: parseFloat((price * quantity).toFixed(2)),
//                     user: new Types.ObjectId(user._id),
//                     house: new Types.ObjectId(user.house),
//                     houseCost: newHouseCostId,
//                     items: totalCostItems,
//                     categorized: body.categorized,
//                     paidBy: new Types.ObjectId(body.paidBy),
//                 });
//             }

//             await this.itemCostModel.insertMany(itemCostDocs, { session });
//             await this.totalCostModel.insertMany(totalCostDocs, { session });

//             const newHouseCost = new this.houseCostModel({
//                 _id: newHouseCostId,
//                 storeName: body.storeName,
//                 date: new Date(),
//                 totalCosts: totalCostIds,
//                 categorized: body.categorized,
//                 paidBy: new Types.ObjectId(body.paidBy),
//                 items: houseCostItems,
//                 files: body.files || [],
//                 notes: body.notes || null,
//                 user: new Types.ObjectId(user._id),
//                 house: new mongoose.Types.ObjectId(user.house),
//             });

//             await newHouseCost.save({ session });

//             await session.commitTransaction();
//         } catch (error) {
//             await session.abortTransaction();
//             throw error;
//         } finally {
//             session.endSession();
//         }
//     }

//     async editHouseCost(costId: string, body: EditHouseCostDto, user: IUser) {

//         // Start a session
//         const session = await this.connection.startSession();
//         try {
//             // start transaction
//             session.startTransaction();


//             const [res] = await this.houseModel.aggregate([
//                 {
//                     $match: {
//                         _id: new Types.ObjectId(user.house),
//                         members: {
//                             $all: [
//                                 new Types.ObjectId(user._id),
//                                 new Types.ObjectId(body.paidBy)
//                             ]
//                         }
//                     }
//                 },
//                 {
//                     $lookup: {
//                         from: COLLECTIONS.houseCosts,
//                         localField: "_id",
//                         foreignField: "house",
//                         as: "houseCost"
//                     }
//                 },
//                 {
//                     $unwind: {
//                         path: "$houseCost",
//                         preserveNullAndEmptyArrays: true
//                     }
//                 },
//                 {
//                     $match: {
//                         "houseCost._id": new Types.ObjectId(costId)
//                     }
//                 },
//                 {
//                     $project: {
//                         _id: 1,
//                         storeName: "$houseCost.storeName",
//                         paidBy: "$houseCost.paidBy",
//                         notes: "$houseCost.notes",
//                     }
//                 }
//             ]);
//             if (!res) throw new Error("Invalid request");

//             const updateDto: any = this.commonService.buildUpdateFields<EditHouseCostDto>(body, res);
//             if (!updateDto) throw new Error("No fields to update");

//             // Update the house cost
//             await this.houseCostModel.updateOne(
//                 {
//                     _id: new Types.ObjectId(costId),
//                     house: new Types.ObjectId(user.house)
//                 },
//                 {
//                     $set: {
//                         ...updateDto,
//                         updatedAt: new Date(),
//                     }
//                 },
//                 { session }
//             );

//             // if paidBy is changed, update all item costs and total costs
//             if (updateDto.paidBy) {
//                 await this.itemCostModel.updateMany(
//                     { houseCost: new Types.ObjectId(costId) },
//                     {
//                         $set: {
//                             paidBy: new Types.ObjectId(updateDto.paidBy),
//                             updatedAt: new Date()
//                         }
//                     },
//                     { session }
//                 );

//                 await this.totalCostModel.updateMany(
//                     { houseCost: new Types.ObjectId(costId) },
//                     {
//                         $set: {
//                             paidBy: new Types.ObjectId(updateDto.paidBy),
//                             updatedAt: new Date()
//                         }
//                     },
//                     { session }
//                 );
//             }

//             // Commit the transaction
//             await session.commitTransaction();
//             session.endSession();
//         }
//         catch (error) {
//             // Rollback the transaction in case of an error
//             await session.abortTransaction();
//             session.endSession();
//             throw error;
//         }
//     }

//     // delete house cost
//     // Only admin can delete house cost
//     async deleteHouseCost(costId: string, user: IUser) {

//         const session = await this.connection.startSession();
//         try {
//             session.startTransaction();

//             const res = await this.houseCostModel.findOne({
//                 _id: new Types.ObjectId(costId),
//                 house: new Types.ObjectId(user.house),
//             }).session(session);

//             if (!res) {
//                 throw new Error("Invalid request");
//             }

//             // Delete the house cost
//             await this.houseCostModel.deleteOne({ _id: res._id }).session(session);

//             // delete all total costs associated with this house cost
//             await this.totalCostModel.deleteMany({ houseCost: res._id }).session(session);

//             // delete all item costs associated with this house cost
//             await this.itemCostModel.deleteMany({ houseCost: res._id }).session(session);

//             // Commit the transaction
//             await session.commitTransaction();
//         }
//         catch (error) {
//             await session.abortTransaction();
//             throw error;
//         }
//         finally {
//             session.endSession();
//         }
//     }

//     // change quantity of item in single cost if categorized is false
//     changeQuantity(body: AddHouseCostDto): Promise<AddHouseCostDto> {
//         return Promise.resolve({
//             ...body,
//             items: body.items.map(item => ({
//                 ...item,
//                 name: "Uncategorized Item",
//                 quantity: 1,
//             })),
//         });
//     }
// }

// // common function

// // get unique user ids
// export const getUniqueUserIds = (...itemGroups: IHouseCostItemDto[][]): string[] => {
//     const uniqueUserIds = new Set<string>();

//     itemGroups.flat().forEach(item => {
//         item.sharedBy.forEach(userId => uniqueUserIds.add(userId.toString()));
//     });

//     return Array.from(uniqueUserIds);
// };

