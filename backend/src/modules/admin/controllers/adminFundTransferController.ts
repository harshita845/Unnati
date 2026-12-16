import { Request, Response } from "express";
import mongoose from "mongoose";
import { asyncHandler } from "../../../utils/asyncHandler";
import Delivery from "../../../models/Delivery";
import DeliveryFundTransfer from "../../../models/DeliveryFundTransfer";

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * GET /admin/delivery/fund-transfers
 * ?deliveryBoy=&method=&type=&from=YYYY-MM-DD&to=YYYY-MM-DD&search=&page=&limit=
 */
export const getFundTransfers = asyncHandler(async (req: Request, res: Response) => {
  const { deliveryBoy, method, type, from, to, search } = req.query as Record<string, string>;
  const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
  const limit = Math.min(500, Math.max(1, parseInt(String(req.query.limit || "10"), 10) || 10));

  const filter: any = {};
  if (deliveryBoy && mongoose.isValidObjectId(deliveryBoy)) filter.deliveryBoy = deliveryBoy;
  if (method === "Cash" || method === "Online") filter.method = method;
  if (type === "Credit" || type === "Debit") filter.type = type;
  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = new Date(`${from}T00:00:00`);
    if (to) filter.date.$lte = new Date(`${to}T23:59:59.999`);
  }
  if (search && search.trim()) {
    const rx = new RegExp(escapeRegex(search.trim()), "i");
    const riders = await Delivery.find({ $or: [{ name: rx }, { mobile: rx }] }).select("_id").lean();
    filter.$or = [{ deliveryBoy: { $in: riders.map((r) => r._id) } }, { message: rx }];
  }

  const [rows, total] = await Promise.all([
    DeliveryFundTransfer.find(filter)
      .sort({ date: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("deliveryBoy", "name mobile")
      .lean(),
    DeliveryFundTransfer.countDocuments(filter),
  ]);

  return res.status(200).json({
    success: true,
    data: rows,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
});

/**
 * POST /admin/delivery/fund-transfers { deliveryBoy, amount, type: Credit|Debit, method, message, date }
 * Credit adds to the rider's earnings balance; Debit takes it off (never below 0).
 */
export const createFundTransfer = asyncHandler(async (req: Request, res: Response) => {
  const { deliveryBoy, message, date } = req.body || {};
  const amount = Math.round(Number(req.body?.amount) * 100) / 100;
  const type = req.body?.type === "Debit" ? "Debit" : req.body?.type === "Credit" ? "Credit" : null;
  const method = req.body?.method === "Cash" ? "Cash" : "Online";

  if (!deliveryBoy || !mongoose.isValidObjectId(deliveryBoy)) {
    return res.status(400).json({ success: false, message: "Please select a delivery boy" });
  }
  if (!type) return res.status(400).json({ success: false, message: "Type must be Credit or Debit" });
  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ success: false, message: "Amount must be greater than 0" });
  }
  const when = date ? new Date(date) : new Date();
  if (isNaN(when.getTime())) return res.status(400).json({ success: false, message: "Invalid date" });

  // One atomic step, so two quick submits can't take the balance below 0
  const cond: any = { _id: deliveryBoy };
  if (type === "Debit") cond.balance = { $gte: amount };
  const updated: any = await Delivery.findOneAndUpdate(
    cond,
    { $inc: { balance: type === "Credit" ? amount : -amount } },
    { new: true }
  ).select("name mobile balance");

  if (!updated) {
    const exists: any = await Delivery.findById(deliveryBoy).select("balance").lean();
    if (!exists) return res.status(404).json({ success: false, message: "Delivery boy not found" });
    return res.status(400).json({
      success: false,
      message: `Insufficient balance. Current balance is ₹${Number(exists.balance || 0).toFixed(2)}`,
    });
  }

  const closingBalance = Math.round(Number(updated.balance) * 100) / 100;
  const openingBalance = Math.round((type === "Credit" ? closingBalance - amount : closingBalance + amount) * 100) / 100;

  const transfer = await DeliveryFundTransfer.create({
    deliveryBoy,
    amount,
    type,
    method,
    openingBalance,
    closingBalance,
    message: typeof message === "string" ? message.trim().slice(0, 500) : undefined,
    date: when,
    createdBy: mongoose.isValidObjectId(req.user?.userId) ? req.user?.userId : undefined,
  });

  const data = await DeliveryFundTransfer.findById(transfer._id).populate("deliveryBoy", "name mobile").lean();
  return res.status(201).json({ success: true, message: "Fund transfer saved", data });
});
