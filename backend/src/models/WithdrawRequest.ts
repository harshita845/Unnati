import mongoose, { Document, Schema } from 'mongoose';
import { announceDataOn } from '../socket/dataBroadcast';

export interface IWithdrawRequest extends Document {
    /** Set for a store's withdrawal */
    sellerId?: mongoose.Types.ObjectId;
    /** Set for a delivery partner's withdrawal */
    deliveryBoyId?: mongoose.Types.ObjectId;
    requesterType: 'Seller' | 'Delivery';
    amount: number;
    status: 'Pending' | 'Approved' | 'Rejected' | 'Completed';
    paymentMethod: 'Bank Transfer' | 'UPI';
    accountDetails: string;
    remarks?: string;
    createdAt: Date;
    updatedAt: Date;
}

const WithdrawRequestSchema = new Schema<IWithdrawRequest>(
    {
        sellerId: {
            type: Schema.Types.ObjectId,
            ref: 'Seller',
            required: [function (this: any) { return this.requesterType !== 'Delivery'; }, 'Seller ID is required'],
        },
        deliveryBoyId: {
            type: Schema.Types.ObjectId,
            ref: 'Delivery',
            required: [function (this: any) { return this.requesterType === 'Delivery'; }, 'Delivery partner ID is required'],
        },
        requesterType: {
            type: String,
            enum: ['Seller', 'Delivery'],
            default: 'Seller',
        },
        amount: {
            type: Number,
            required: [true, 'Amount is required'],
            min: [1, 'Minimum withdrawal amount is 1'],
        },
        status: {
            type: String,
            enum: ['Pending', 'Approved', 'Rejected', 'Completed'],
            default: 'Pending',
        },
        paymentMethod: {
            type: String,
            enum: ['Bank Transfer', 'UPI'],
            required: [true, 'Payment method is required'],
        },
        accountDetails: {
            type: String,
            required: [true, 'Account details are required'],
            trim: true,
        },
        remarks: {
            type: String,
            trim: true,
        },
    },
    {
        timestamps: true,
    }
);

WithdrawRequestSchema.index({ sellerId: 1 });
WithdrawRequestSchema.index({ deliveryBoyId: 1 });
WithdrawRequestSchema.index({ status: 1 });

// Changes here refresh the open apps live
announceDataOn(WithdrawRequestSchema, 'wallet', { to: ['admin', 'seller', 'delivery'] });

const WithdrawRequest = mongoose.model<IWithdrawRequest>('WithdrawRequest', WithdrawRequestSchema);

export default WithdrawRequest;
