
import mongoose, { Document, Schema } from "mongoose";
import { announceDataOn } from "../socket/dataBroadcast";

export interface IOrder extends Document {
  // Order Info
  orderNumber: string;
  orderDate: Date;

  // Customer Info
  customer: mongoose.Types.ObjectId;
  customerName: string;
  customerEmail?: string;
  customerPhone: string;

  // Delivery Info
  deliveryAddress: {
    address: string;
    city: string;
    state?: string;
    pincode: string;
    landmark?: string;
    latitude?: number;
    longitude?: number;
  };

  // Order Items
  items: mongoose.Types.ObjectId[]; // References to OrderItem

  // Pricing
  subtotal: number;
  tax: number;
  shipping: number;
  platformFee: number;
  discount: number;
  couponCode?: string;
  couponDiscount?: number;
  tipAmount?: number;
  giftPackagingFee?: number;
  total: number;

  // Payment
  paymentMethod: string;
  paymentStatus: "Pending" | "Paid" | "Failed" | "Refunded";
  paymentId?: string;
  paymentGateway?: string;
  gatewayOrderId?: string;
  paymentExpiresAt?: Date;

  // Order Status
  status:
  | "Received"
  | "Pending"
  | "Processed"
  | "Ready for pickup"
  | "Picked up"
  | "Shipped"
  | "Out for Delivery"
  | "Delivered"
  | "Cancelled"
  | "Rejected"
  | "Returned";

  // Delivery Assignment
  deliveryBoy?: mongoose.Types.ObjectId;
  deliveryBoyStatus?:
  | "Assigned"
  | "Picked Up"
  | "In Transit"
  | "Delivered"
  | "Failed";
  assignedAt?: Date;
  // Delivery partners offered this order and who declined it (persisted so restarts don't lose it)
  dispatch?: {
    notifiedDeliveryBoys: mongoose.Types.ObjectId[];
    rejectedDeliveryBoys: mongoose.Types.ObjectId[];
    notifiedAt?: Date;
    /** Every rider offered the order declined and nobody else was near: still open, waiting for a rider */
    waitingForRiderSince?: Date;
  };

  // Tracking
  trackingNumber?: string;
  estimatedDeliveryDate?: Date;
  deliveredAt?: Date;
  // When the rider confirmed (scan / code) they collected the right package at the store
  pickupVerifiedAt?: Date;
  // Per-store progress: every store in the order must accept (and pack) before a rider is sent
  sellerProgress?: Array<{
    seller: mongoose.Types.ObjectId;
    acceptedAt?: Date;
    readyAt?: Date;
    pickupCode?: string;
    pickedUpAt?: Date;
    pickedUpBy?: mongoose.Types.ObjectId;
  }>;

  // Delivery OTP
  deliveryOtp?: string;
  deliveryOtpExpiresAt?: Date;
  deliveryOtpVerified?: boolean;
  invoiceEnabled?: boolean;

  // Notes
  adminNotes?: string;
  customerNotes?: string;
  deliveryInstructions?: string;
  specialRequests?: string;

  // Cancellation/Return
  cancellationReason?: string;
  cancelledAt?: Date;
  cancelledBy?: mongoose.Types.ObjectId;

  // POS / Seller Info
  seller?: mongoose.Types.ObjectId;
  sellerName?: string;
  staffName?: string;
  /** Staff login that made this POS bill; empty when the owner / admin billed it */
  staffId?: string;

  createdAt: Date;
  updatedAt: Date;
}

const OrderSchema = new Schema<IOrder>(
  {
    // Order Info
    orderNumber: {
      type: String,
      required: [true, "Order number is required"],
      unique: true,
      trim: true,
    },
    orderDate: {
      type: Date,
      default: Date.now,
    },

    // Customer Info
    customer: {
      type: Schema.Types.ObjectId,
      ref: "Customer",
      required: [true, "Customer is required"],
    },
    customerName: {
      type: String,
      required: [true, "Customer name is required"],
      trim: true,
    },
    customerEmail: {
      type: String,
      trim: true,
    },
    customerPhone: {
      type: String,
      required: [true, "Customer phone is required"],
      trim: true,
    },

    // Delivery Info
    deliveryAddress: {
      address: {
        type: String,
        required: [true, "Delivery address is required"],
        trim: true,
      },
      city: {
        type: String,
        required: [true, "City is required"],
        trim: true,
      },
      state: {
        type: String,
        trim: true,
      },
      pincode: {
        type: String,
        required: [true, "Pincode is required"],
        trim: true,
      },
      landmark: {
        type: String,
        trim: true,
      },
      latitude: {
        type: Number,
      },
      longitude: {
        type: Number,
      },
    },

    // Order Items
    items: [
      {
        type: Schema.Types.ObjectId,
        ref: "OrderItem",
      },
    ],

    // Pricing
    subtotal: {
      type: Number,
      required: [true, "Subtotal is required"],
      min: [0, "Subtotal cannot be negative"],
    },
    tax: {
      type: Number,
      default: 0,
      min: [0, "Tax cannot be negative"],
    },
    shipping: {
      type: Number,
      default: 0,
      min: [0, "Shipping cannot be negative"],
    },
    platformFee: {
      type: Number,
      default: 0,
      min: [0, "Platform fee cannot be negative"],
    },
    discount: {
      type: Number,
      default: 0,
      min: [0, "Discount cannot be negative"],
    },
    couponCode: {
      type: String,
      trim: true,
    },
    couponDiscount: {
      type: Number,
      default: 0,
      min: [0, "Coupon discount cannot be negative"],
    },
    tipAmount: {
      type: Number,
      default: 0,
      min: [0, "Tip cannot be negative"],
    },
    giftPackagingFee: {
      type: Number,
      default: 0,
      min: [0, "Gift packaging fee cannot be negative"],
    },
    total: {
      type: Number,
      required: [true, "Total is required"],
      min: [0, "Total cannot be negative"],
    },

    // Payment
    paymentMethod: {
      type: String,
      required: [true, "Payment method is required"],
      trim: true,
    },
    paymentStatus: {
      type: String,
      enum: ["Pending", "Paid", "Failed", "Refunded"],
      default: "Pending",
    },
    paymentId: {
      type: String,
      trim: true,
    },
    // Online payment gateway reference, used to verify the payment server-side
    paymentGateway: {
      type: String,
      trim: true,
    },
    gatewayOrderId: {
      type: String,
      trim: true,
    },
    // Unpaid online orders release their stock after this time
    paymentExpiresAt: {
      type: Date,
    },

    // Order Status
    status: {
      type: String,
      enum: [
        "Received",
        "Pending",
        "Processed",
        "Ready for pickup",
        "Picked up",
        "Shipped",
        "Out for Delivery",
        "Delivered",
        "Cancelled",
        "Rejected",
        "Returned",
      ],
      default: "Received",
    },

    // Delivery Assignment
    deliveryBoy: {
      type: Schema.Types.ObjectId,
      ref: "Delivery",
    },
    deliveryBoyStatus: {
      type: String,
      enum: ["Assigned", "Picked Up", "In Transit", "Delivered", "Failed"],
    },
    assignedAt: {
      type: Date,
    },
    dispatch: {
      notifiedDeliveryBoys: [{ type: Schema.Types.ObjectId, ref: "Delivery" }],
      rejectedDeliveryBoys: [{ type: Schema.Types.ObjectId, ref: "Delivery" }],
      notifiedAt: { type: Date },
      waitingForRiderSince: { type: Date },
    },

    // Tracking
    trackingNumber: {
      type: String,
      trim: true,
    },
    estimatedDeliveryDate: {
      type: Date,
    },
    deliveredAt: {
      type: Date,
    },
    pickupVerifiedAt: {
      type: Date,
    },
    // One entry per store in the order: each store accepts, packs and hands over its own part.
    // pickupCode is that store's own 6-digit handover code (different per store); the rider
    // enters it at the store, which marks only that store's part picked up.
    sellerProgress: [
      {
        _id: false,
        seller: { type: Schema.Types.ObjectId, ref: "Seller", required: true },
        acceptedAt: { type: Date },
        readyAt: { type: Date },
        pickupCode: { type: String },
        pickedUpAt: { type: Date },
        pickedUpBy: { type: Schema.Types.ObjectId, ref: "Delivery" },
      },
    ],

    // Delivery OTP
    deliveryOtp: {
      type: String,
      trim: true,
    },
    deliveryOtpExpiresAt: {
      type: Date,
    },
    deliveryOtpVerified: {
      type: Boolean,
      default: false,
    },
    invoiceEnabled: {
      type: Boolean,
      default: false,
    },

    // Notes
    adminNotes: {
      type: String,
      trim: true,
    },
    customerNotes: {
      type: String,
      trim: true,
    },
    deliveryInstructions: {
      type: String,
      trim: true,
    },
    specialRequests: {
      type: String,
      trim: true,
    },

    // Cancellation/Return
    cancellationReason: {
      type: String,
      trim: true,
    },
    cancelledAt: {
      type: Date,
    },
    cancelledBy: {
      type: Schema.Types.ObjectId,
      ref: "Admin",
    },

    // POS / Seller Info
    seller: {
      type: Schema.Types.ObjectId,
      ref: "Seller",
    },
    sellerName: {
      type: String,
      trim: true,
    },
    staffName: {
      type: String,
      trim: true,
    },
    staffId: {
      type: String,
      trim: true,
    },
  },
  {
    timestamps: true,
  }
);

// Generate order number before validation
OrderSchema.pre("validate", async function (this: IOrder, next) {
  if (!this.orderNumber) {
    const timestamp = Date.now().toString();
    const random = Math.floor(Math.random() * 1000)
      .toString()
      .padStart(3, "0");
    this.orderNumber = `ORD${timestamp}${random}`;
  }
  next();
});

// Indexes for faster queries
OrderSchema.index({ customer: 1, orderDate: -1 });
OrderSchema.index({ status: 1 });
OrderSchema.index({ orderDate: -1 });
OrderSchema.index({ deliveryBoy: 1 });
OrderSchema.index({ staffId: 1, createdAt: -1 }, { partialFilterExpression: { staffId: { $type: "string" } } });
OrderSchema.index({ status: 1, paymentStatus: 1, paymentExpiresAt: 1 });

// Changes here refresh the open apps live
announceDataOn(OrderSchema, "orders", { to: ["admin", "seller", "delivery"], customer: "customer" });

const Order = mongoose.models.Order || mongoose.model<IOrder>("Order", OrderSchema);

export default Order;
