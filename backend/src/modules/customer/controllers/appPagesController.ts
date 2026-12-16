import { Request, Response } from "express";
import { asyncHandler } from "../../../utils/asyncHandler";
import FAQ from "../../../models/FAQ";
import Policy from "../../../models/Policy";
import Product from "../../../models/Product";
import Seller from "../../../models/Seller";
import Customer from "../../../models/Customer";

/** Public: the FAQs the admin marked Active */
export const getPublicFAQs = asyncHandler(async (_req: Request, res: Response) => {
  const faqs = await FAQ.find({ status: "Active" })
    .select("question answer category")
    .sort({ order: 1, createdAt: 1 })
    .lean();
  return res.status(200).json({ success: true, data: faqs });
});

/** Public: the policy the admin saved for an app (customer or delivery); null until one is saved */
export const getPublicPolicy = asyncHandler(async (req: Request, res: Response) => {
  const type = req.params.type === "delivery" ? "delivery" : "customer";
  const policy = await Policy.findOne({ type, isActive: true })
    .select("title content updatedAt")
    .sort({ updatedAt: -1 })
    .lean();
  return res.status(200).json({ success: true, data: policy });
});

/** Public: real counts for the About Us page (live products, approved sellers, active customers) */
export const getPublicStats = asyncHandler(async (_req: Request, res: Response) => {
  const [products, sellers, customers] = await Promise.all([
    Product.countDocuments({ status: "Active", publish: true }),
    Seller.countDocuments({ status: "Approved" }),
    Customer.countDocuments({ status: "Active" }),
  ]);
  return res.status(200).json({ success: true, data: { products, sellers, customers } });
});
