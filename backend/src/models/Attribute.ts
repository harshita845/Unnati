import mongoose, { Schema, Document } from "mongoose";
import { announceDataOn } from "../socket/dataBroadcast";

export interface IAttribute extends Document {
  name: string;
  createdAt: Date;
  updatedAt: Date;
}

const AttributeSchema: Schema = new Schema(
  {
    name: { type: String, required: true, trim: true },
  },
  { timestamps: true }
);

// Changes here refresh the open apps live
announceDataOn(AttributeSchema, "catalog", { to: ["admin", "seller"] });

export default mongoose.model<IAttribute>("Attribute", AttributeSchema);
