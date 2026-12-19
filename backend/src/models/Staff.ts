import mongoose, { Document, Schema } from "mongoose";
import { announceDataOn } from "../socket/dataBroadcast";

export type StaffModule = "admin" | "seller";

export interface IStaff extends Document {
  name: string;
  phone: string;
  role: string;
  commission: number;
  permissions: string[];
  module: StaffModule;
  /** Store that added this staff member (empty for admin staff) */
  seller?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const StaffSchema = new Schema<IStaff>(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
    },
    phone: {
      type: String,
      required: [true, "Phone number is required"],
      trim: true,
      validate: {
        validator: (v: string) => /^[0-9]{10}$/.test(v),
        message: "Phone number must be exactly 10 digits",
      },
    },
    role: {
      type: String,
      required: [true, "Role is required"],
      trim: true,
    },
    commission: {
      type: Number,
      default: 0,
      min: [0, "Commission cannot be negative"],
    },
    permissions: {
      type: [String],
      default: ["pos", "orders", "customers"],
    },
    module: {
      type: String,
      enum: ["admin", "seller"],
      required: true,
      default: "admin",
    },
    seller: {
      type: Schema.Types.ObjectId,
      ref: "Seller",
    },
  },
  {
    timestamps: true,
  }
);

// Changes here refresh the open apps live
announceDataOn(StaffSchema, "staff", { to: ["admin", "seller"] });

const Staff = mongoose.model<IStaff>("Staff", StaffSchema);

export default Staff;


