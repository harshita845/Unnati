import { Schema, model, Document, Types } from "mongoose";
import { announceDataOn } from "../socket/dataBroadcast";

export interface IRole extends Document {
    name: string;
    type: "System" | "Custom";
    permissions: string[];
    description?: string;
    /** Stores that added this role. Empty = made by the admin, so every store can use it */
    sellers: Types.ObjectId[];
    createdAt: Date;
    updatedAt: Date;
}

const roleSchema = new Schema<IRole>(
    {
        name: {
            type: String,
            required: [true, "Role name is required"],
            trim: true,
            unique: true,
        },
        type: {
            type: String,
            enum: ["System", "Custom"],
            default: "Custom",
        },
        permissions: {
            type: [String],
            default: [],
        },
        description: {
            type: String,
            trim: true,
        },
        sellers: [{ type: Schema.Types.ObjectId, ref: "Seller" }],
    },
    {
        timestamps: true,
    }
);

// Changes here refresh the open apps live
announceDataOn(roleSchema, "staff", { to: ["admin", "seller"] });

const Role = model<IRole>("Role", roleSchema);

export default Role;
