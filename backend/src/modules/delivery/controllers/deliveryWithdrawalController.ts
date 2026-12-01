import { Request, Response } from "express";
import mongoose from "mongoose";
import { asyncHandler } from "../../../utils/asyncHandler";
import Delivery from "../../../models/Delivery";
import WithdrawRequest from "../../../models/WithdrawRequest";
import { sendBroadcastNotification } from "../../../services/notificationService";

/** Smallest amount a delivery partner can withdraw in one request. */
const MIN_WITHDRAWAL = 100;

/**
 * GET /delivery/withdrawals — the rider's withdrawable balance and their recent requests.
 */
export const getMyWithdrawals = asyncHandler(async (req: Request, res: Response) => {
    const deliveryId = req.user?.userId;
    const rider: any = await Delivery.findById(deliveryId).select("balance bankName accountNumber ifscCode accountName").lean();
    if (!rider) return res.status(404).json({ success: false, message: "Delivery partner not found" });

    const requests = await WithdrawRequest.find({ deliveryBoyId: deliveryId })
        .sort({ createdAt: -1 })
        .limit(20)
        .lean();

    return res.status(200).json({
        success: true,
        data: {
            availableBalance: Math.max(0, Number(rider.balance) || 0),
            minWithdrawal: MIN_WITHDRAWAL,
            savedAccount: {
                bankName: rider.bankName || "",
                accountNumber: rider.accountNumber || "",
                ifsc: rider.ifscCode || "",
                accountName: rider.accountName || "",
            },
            requests,
        },
    });
});

/**
 * POST /delivery/withdrawals — ask the admin to pay out part of the earnings balance.
 * The amount is held (taken off the balance) straight away so it can't be requested twice;
 * if the admin rejects the request it goes back to the balance.
 */
export const createWithdrawal = asyncHandler(async (req: Request, res: Response) => {
    const deliveryId = req.user?.userId;
    const amount = Math.round(Number(req.body?.amount) * 100) / 100;
    const paymentMethod = req.body?.paymentMethod === "UPI" ? "UPI" : "Bank Transfer";
    const accountDetails = String(req.body?.accountDetails || "").trim();
    const remarks = String(req.body?.remarks || "").trim() || undefined;

    if (!Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ success: false, message: "Enter a valid amount" });
    }
    if (amount < MIN_WITHDRAWAL) {
        return res.status(400).json({ success: false, message: `The minimum withdrawal is ₹${MIN_WITHDRAWAL}` });
    }
    if (!accountDetails) {
        return res.status(400).json({
            success: false,
            message: paymentMethod === "UPI" ? "Enter your UPI ID" : "Enter your bank account details",
        });
    }

    // Take the amount off the balance only if it's there — one atomic step, so two quick taps
    // (or two devices) can never withdraw more than was earned
    const rider: any = await Delivery.findOneAndUpdate(
        { _id: deliveryId, balance: { $gte: amount } },
        { $inc: { balance: -amount } },
        { new: true }
    ).select("name mobile balance");
    if (!rider) {
        const exists: any = await Delivery.findById(deliveryId).select("balance").lean();
        if (!exists) return res.status(404).json({ success: false, message: "Delivery partner not found" });
        return res.status(400).json({
            success: false,
            message: `Not enough balance. You can withdraw up to ₹${Math.max(0, Number(exists.balance) || 0)}.`,
        });
    }

    let request;
    try {
        request = await WithdrawRequest.create({
            requesterType: "Delivery",
            deliveryBoyId: new mongoose.Types.ObjectId(String(deliveryId)),
            amount,
            paymentMethod,
            accountDetails,
            remarks,
            status: "Pending",
        });
    } catch (error) {
        // Couldn't record the request: give the money back
        await Delivery.updateOne({ _id: deliveryId }, { $inc: { balance: amount } });
        throw error;
    }

    sendBroadcastNotification(
        "Admin",
        "New delivery partner withdrawal",
        `${rider.name || "A delivery partner"} requested a withdrawal of ₹${amount} by ${paymentMethod}.`,
        { type: "Payment", link: "/admin/wallet", actionLabel: "Review", priority: "High" }
    ).catch((err) => console.error("Withdrawal: admin notification failed", err));

    return res.status(201).json({
        success: true,
        message: "Withdrawal request sent. The admin will review it.",
        data: { request, availableBalance: Math.max(0, Number(rider.balance) || 0) },
    });
});
