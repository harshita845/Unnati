
import mongoose, { Document, Schema } from "mongoose";
import { announceDataOn } from "../socket/dataBroadcast";

export interface IReturn extends Document {
  order: mongoose.Types.ObjectId;
  orderItem: mongoose.Types.ObjectId;
  customer: mongoose.Types.ObjectId;

  // Return Info
  requestType: "Return" | "Replacement";
  reason: string;
  description?: string;
  status: "Pending" | "Approved" | "Rejected" | "Processing" | "Picked Up" | "Completed";

  // Items
  quantity: number;
  images?: string[]; // Images of returned items

  // Processing
  processedBy?: mongoose.Types.ObjectId;
  processedAt?: Date;
  rejectionReason?: string;

  // Pickup
  pickupScheduled?: Date;
  pickupCompleted?: Date;
  /** Customer shows this to the rider at the door; the rider enters it to confirm pickup */
  pickupOtp?: string;
  /** Store shows this to the rider when the item is handed back; the rider enters it to finish */
  handoverCode?: string;
  /** Rider currently responsible for the pickup */
  assignedRider?: mongoose.Types.ObjectId;
  /** Riders who turned this pickup down, so it isn't offered to them again */
  declinedRiders?: mongoose.Types.ObjectId[];
  handedOverAt?: Date;
  /** Replacement: the store gives this to the rider when handing over the NEW item */
  storePickupCode?: string;
  /** Replacement: a new unit was taken out of stock at approval, for this customer */
  replacementReserved?: boolean;
  /** Replacement: rider collected the new item from the store */
  newItemCollectedAt?: Date;
  /** Store's verdict on the item that came back: true = back into stock, false = damaged */
  restock?: boolean | null;
  pickupAddress?: {
    address: string;
    city: string;
    pincode: string;
  };

  // Refund
  refundAmount?: number;
  refundId?: mongoose.Types.ObjectId;

  /** When stock and money were actually settled. Guards against settling the same request twice. */
  settledAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}

const ReturnSchema = new Schema<IReturn>(
  {
    order: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: [true, "Order is required"],
    },
    orderItem: {
      type: Schema.Types.ObjectId,
      ref: "OrderItem",
      required: [true, "Order item is required"],
    },
    customer: {
      type: Schema.Types.ObjectId,
      ref: "Customer",
      required: [true, "Customer is required"],
    },

    // Return Info
    requestType: {
      type: String,
      enum: ["Return", "Replacement"],
      required: [true, "Request type is required"],
    },
    reason: {
      type: String,
      required: [true, "Return reason is required"],
      trim: true,
    },
    description: {
      type: String,
      trim: true,
    },
    status: {
      type: String,
      enum: ["Pending", "Approved", "Rejected", "Processing", "Picked Up", "Completed"],
      default: "Pending",
    },

    // Items
    quantity: {
      type: Number,
      required: [true, "Quantity is required"],
      min: [1, "Quantity must be at least 1"],
    },
    images: {
      type: [String],
      default: [],
    },

    // Processing
    processedBy: {
      type: Schema.Types.ObjectId,
      ref: "Admin",
    },
    processedAt: {
      type: Date,
    },
    rejectionReason: {
      type: String,
      trim: true,
    },

    // Pickup
    pickupScheduled: {
      type: Date,
    },
    pickupCompleted: {
      type: Date,
    },
    pickupOtp: { type: String },
    handoverCode: { type: String },
    assignedRider: { type: Schema.Types.ObjectId, ref: "Delivery" },
    declinedRiders: { type: [Schema.Types.ObjectId], ref: "Delivery", default: [] },
    handedOverAt: { type: Date },
    storePickupCode: { type: String },
    replacementReserved: { type: Boolean, default: false },
    newItemCollectedAt: { type: Date },
    restock: { type: Boolean, default: null },
    pickupAddress: {
      address: String,
      city: String,
      pincode: String,
    },

    // Refund
    refundAmount: {
      type: Number,
      min: [0, "Refund amount cannot be negative"],
    },
    refundId: {
      type: Schema.Types.ObjectId,
      ref: "Refund",
    },
    settledAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
ReturnSchema.index({ order: 1 });
ReturnSchema.index({ customer: 1 });
ReturnSchema.index({ status: 1 });

// Changes here refresh the open apps live
announceDataOn(ReturnSchema, "returns", { to: ["admin", "seller", "delivery"], customer: "customer" });

const Return = mongoose.model<IReturn>("Return", ReturnSchema);

export default Return;
