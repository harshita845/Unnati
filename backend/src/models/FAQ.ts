import { Schema, model, Document } from "mongoose";
import { announceDataOn } from "../socket/dataBroadcast";

export interface IFAQ extends Document {
    question: string;
    answer: string;
    category?: string;
    order: number;
    status: "Active" | "Inactive";
    createdAt: Date;
    updatedAt: Date;
}

const faqSchema = new Schema<IFAQ>(
    {
        question: {
            type: String,
            required: [true, "Question is required"],
            trim: true,
        },
        answer: {
            type: String,
            required: [true, "Answer is required"],
            trim: true,
        },
        category: {
            type: String,
            trim: true,
            default: "General",
        },
        order: {
            type: Number,
            default: 0,
        },
        status: {
            type: String,
            enum: ["Active", "Inactive"],
            default: "Active",
        },
    },
    {
        timestamps: true,
        toJSON: { virtuals: true },
        toObject: { virtuals: true },
    }
);

// Index for faster queries
faqSchema.index({ status: 1, order: 1 });
faqSchema.index({ category: 1 });

// Changes here refresh the open apps live
announceDataOn(faqSchema, "pages", {
    to: ["admin", "seller", "delivery"],
    content: { types: ["settings"], fields: ["question", "answer", "category", "order", "status"] },
});

const FAQ = model<IFAQ>("FAQ", faqSchema);

export default FAQ;
