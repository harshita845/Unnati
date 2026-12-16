import mongoose, { Schema, Document } from "mongoose";
import { announceDataOn } from "../socket/dataBroadcast";

export interface IVariationType extends Document {
  name: string;
  createdBy: "Admin" | "Seller";
  createdAt: Date;
  updatedAt: Date;
}

const VariationTypeSchema: Schema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    createdBy: { type: String, enum: ["Admin", "Seller"], required: true },
  },
  { timestamps: true }
);

// Changes here refresh the open apps live
announceDataOn(VariationTypeSchema, "catalog", { to: ["admin", "seller"] });

export default mongoose.model<IVariationType>("VariationType", VariationTypeSchema);
