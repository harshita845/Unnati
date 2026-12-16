import { Request, Response } from "express";
import { asyncHandler } from "../../../utils/asyncHandler";
import PaymentMethod from "../../../models/PaymentMethod";
import {
    getRazorpayCredentials,
    isMasked,
    maskSecret,
    refreshRuntimeCredentials,
    RAZORPAY_FILTER,
} from "../../../services/runtimeCredentials";

/** The two methods the admin page manages; created on first visit so they can be edited. */
async function ensureDefaultPaymentMethods() {
    if (!(await PaymentMethod.exists({ type: "COD" }))) {
        await PaymentMethod.create({
            name: "Cash On Delivery (COD)",
            type: "COD",
            description: "Pay when you receive your order",
            isActive: true,
            order: 0,
        });
    }
    if (!(await PaymentMethod.exists(RAZORPAY_FILTER))) {
        await PaymentMethod.create({
            name: "Razorpay",
            type: "Online",
            provider: "razorpay",
            description: "Pay securely with Razorpay",
            isActive: true,
            order: 1,
        });
    }
}

const isRazorpay = (pm: any) => /razorpay/i.test(`${pm?.provider || ""} ${pm?.name || ""}`);

/** Keys as the admin sees them: Key ID in full, secret masked; falls back to what the server uses now. */
function keysFor(pm: any) {
    const live = isRazorpay(pm) ? getRazorpayCredentials() : { keyId: "", keySecret: "" };
    return {
        apiKey: pm.apiKey || live.keyId || "",
        secretKey: maskSecret(pm.secretKey || live.keySecret),
    };
}

/**
 * Get all payment methods
 */
export const getPaymentMethods = asyncHandler(
    async (req: Request, res: Response) => {
        const { status } = req.query;

        const query: any = {
            // Only show COD and Razorpay payment methods
            $or: [
                { type: "COD" },
                { provider: { $regex: /razorpay/i } },
                { name: { $regex: /razorpay/i } }
            ]
        };
        if (status) {
            query.isActive = status === "Active";
        }

        await ensureDefaultPaymentMethods();
        const paymentMethods = await PaymentMethod.find(query).select("+apiKey +secretKey").sort({ order: 1 });

        // Transform to match frontend expectation
        const transformedMethods = paymentMethods.map((pm: any) => ({
            _id: pm._id,
            name: pm.name,
            description: pm.description,
            status: pm.isActive ? "Active" : "InActive",
            // For now, assume if type is Online/Card etc, it might have keys. 
            // But we added fields to model, so we can check if they exist in DB (even if hidden here)
            // Since select: false, we won't see them. 
            // But we can check type.
            hasApiKeys: ["Online", "Card", "Net Banking", "UPI", "Wallet"].includes(pm.type),
            ...(["Online", "Card", "Net Banking", "UPI", "Wallet"].includes(pm.type) ? keysFor(pm) : {}),
            provider: pm.provider,
            type: pm.type === "COD" ? "cod" : "gateway",
        }));

        return res.status(200).json({
            success: true,
            message: "Payment methods fetched successfully",
            data: transformedMethods,
        });
    }
);

/**
 * Get payment method by ID
 */
export const getPaymentMethodById = asyncHandler(
    async (req: Request, res: Response) => {
        const { id } = req.params;

        // We explicitly select keys to return them if needed for editing (though usually we mask them)
        // The frontend seems to want to edit them, so we should return them if admin requests specific ID
        const paymentMethod = await PaymentMethod.findById(id).select("+apiKey +secretKey");

        if (!paymentMethod) {
            return res.status(404).json({
                success: false,
                message: "Payment method not found",
            });
        }

        const transformedMethod = {
            _id: paymentMethod._id,
            name: paymentMethod.name,
            description: paymentMethod.description,
            status: paymentMethod.isActive ? "Active" : "InActive",
            hasApiKeys: paymentMethod.type !== "COD",
            ...keysFor(paymentMethod),
            provider: paymentMethod.provider,
            type: paymentMethod.type === "COD" ? "cod" : "gateway",
        };

        return res.status(200).json({
            success: true,
            message: "Payment method details fetched successfully",
            data: transformedMethod,
        });
    }
);

/**
 * Update payment method
 */
export const updatePaymentMethod = asyncHandler(
    async (req: Request, res: Response) => {
        const { id } = req.params;
        const { description, status, apiKey, secretKey, provider } = req.body;

        const paymentMethod = await PaymentMethod.findById(id).select("+apiKey +secretKey");

        if (!paymentMethod) {
            return res.status(404).json({
                success: false,
                message: "Payment method not found",
            });
        }

        if (description) paymentMethod.description = description;
        if (status) paymentMethod.isActive = status === "Active";
        if (typeof apiKey === "string" && apiKey.trim() && !isMasked(apiKey)) paymentMethod.apiKey = apiKey.trim();
        // The page shows the secret masked: sending that back unchanged keeps the stored secret
        if (typeof secretKey === "string" && secretKey.trim() && !isMasked(secretKey)) {
            paymentMethod.secretKey = secretKey.trim();
        } else if (isMasked(secretKey) && !paymentMethod.secretKey && isRazorpay(paymentMethod)) {
            // First save from the page: keep the key the server already uses
            paymentMethod.secretKey = getRazorpayCredentials().keySecret || undefined;
        }
        if (provider) paymentMethod.provider = provider;

        await paymentMethod.save();
        await refreshRuntimeCredentials();

        return res.status(200).json({
            success: true,
            message: "Payment method updated successfully",
            data: {
                _id: paymentMethod._id,
                name: paymentMethod.name,
                status: paymentMethod.isActive ? "Active" : "InActive"
            },
        });
    }
);

/**
 * Update payment method status
 */
export const updatePaymentMethodStatus = asyncHandler(
    async (req: Request, res: Response) => {
        const { id } = req.params;
        const { status } = req.body;

        const paymentMethod = await PaymentMethod.findByIdAndUpdate(
            id,
            { isActive: status === "Active" },
            { new: true }
        );

        if (!paymentMethod) {
            return res.status(404).json({
                success: false,
                message: "Payment method not found",
            });
        }

        return res.status(200).json({
            success: true,
            message: `Payment method ${status === "Active" ? "activated" : "deactivated"} successfully`,
            data: {
                _id: paymentMethod._id,
                status: paymentMethod.isActive ? "Active" : "InActive"
            },
        });
    }
);
