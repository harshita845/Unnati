import mongoose, { Document, Schema } from 'mongoose';
import { announceDataOn } from '../socket/dataBroadcast';

/**
 * Money the admin adds to (Credit) or takes from (Debit) a rider's earnings balance,
 * with the balance before and after, so the Fund Transfer page shows a real ledger.
 */
export interface IDeliveryFundTransfer extends Document {
    deliveryBoy: mongoose.Types.ObjectId;
    amount: number;
    type: 'Credit' | 'Debit';
    method: 'Cash' | 'Online';
    openingBalance: number;
    closingBalance: number;
    message?: string;
    date: Date;
    createdBy?: mongoose.Types.ObjectId;
    createdAt: Date;
    updatedAt: Date;
}

const DeliveryFundTransferSchema = new Schema<IDeliveryFundTransfer>(
    {
        deliveryBoy: { type: Schema.Types.ObjectId, ref: 'Delivery', required: true, index: true },
        amount: { type: Number, required: true, min: [0.01, 'Amount must be greater than 0'] },
        type: { type: String, enum: ['Credit', 'Debit'], required: true },
        method: { type: String, enum: ['Cash', 'Online'], default: 'Online' },
        openingBalance: { type: Number, required: true },
        closingBalance: { type: Number, required: true },
        message: { type: String, trim: true, maxlength: 500 },
        date: { type: Date, default: Date.now },
        createdBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
    },
    { timestamps: true }
);

DeliveryFundTransferSchema.index({ date: -1 });

announceDataOn(DeliveryFundTransferSchema, 'wallet', { to: ['admin', 'delivery'] });

export default mongoose.model<IDeliveryFundTransfer>('DeliveryFundTransfer', DeliveryFundTransferSchema);
