import { Request, Response } from "express";
import { getSellerPlanAccess } from "../../../services/sellerSubscriptionService";
import Seller from "../../../models/Seller";
import { offloadInlineImages, InlineImageUploadError } from "../../../services/inlineImageService";
import { asyncHandler } from "../../../utils/asyncHandler";
import { resolveAllCategoryNamesForHeader } from "../../../utils/categoryHierarchy";
import { notifyContentUpdated } from "../../../socket/socketService";
import { escapeRegex } from "../../../utils/escapeRegex";

/**
 * Get all sellers (Admin only)
 */
export const getAllSellers = asyncHandler(
  async (req: Request, res: Response) => {
    const { status, search } = req.query;

    // Build query
    const query: any = {};
    if (status) {
      query.status = status;
    }
    if (search) {
      query.$or = [
        { sellerName: { $regex: escapeRegex(search), $options: "i" } },
        { storeName: { $regex: escapeRegex(search), $options: "i" } },
        { email: { $regex: escapeRegex(search), $options: "i" } },
        { mobile: { $regex: escapeRegex(search), $options: "i" } },
      ];
    }

    const sellers = await Seller.find(query)
      .select("-password") // Exclude password
      .sort({ createdAt: -1 }); // Sort by newest first

    return res.status(200).json({
      success: true,
      message: "Sellers fetched successfully",
      data: sellers,
    });
  }
);

/**
 * Get seller by ID
 */
export const getSellerById = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;

    const seller = await Seller.findById(id).select("-password");

    if (!seller) {
      return res.status(404).json({
        success: false,
        message: "Seller not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Seller fetched successfully",
      data: seller,
    });
  }
);

/**
 * Update seller status (Approve/Reject)
 */
export const updateSellerStatus = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;
    const { status } = req.body;

    if (!status || !["Approved", "Pending", "Rejected"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Valid status is required (Approved, Pending, or Rejected)",
      });
    }

    // Store-wide plan rule: a seller can't go live (be approved) without an active plan
    if (status === "Approved") {
      const access = await getSellerPlanAccess(id, { fresh: true });
      if (access.locked) {
        return res.status(400).json({
          success: false,
          message:
            "This seller has no active subscription plan. Ask them to pay for their plan, or activate one for them (Seller Subscriptions → Activate plan), before approving.",
        });
      }
    }

    const seller = await Seller.findByIdAndUpdate(
      id,
      { status },
      { new: true, runValidators: true }
    ).select("-password");

    if (!seller) {
      return res.status(404).json({
        success: false,
        message: "Seller not found",
      });
    }

    notifyContentUpdated('home');
    notifyContentUpdated('products');

    return res.status(200).json({
      success: true,
      message: `Seller status updated to ${status}`,
      data: seller,
    });
  }
);

/**
 * Update seller details
 */
export const updateSeller = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;
    const updateData = req.body;

    // Remove password from update data if present
    delete updateData.password;
    // Managed by the subscription system only
    delete updateData.subscriptionLocked;
    delete updateData.selectedPlan;

    // Pictures sent as text go to Cloudinary; only the link is saved
    try {
      await offloadInlineImages(updateData);
    } catch (error) {
      if (error instanceof InlineImageUploadError) {
        return res.status(502).json({ success: false, message: error.message });
      }
      throw error;
    }

    if (updateData.status === "Approved") {
      const access = await getSellerPlanAccess(id, { fresh: true });
      if (access.locked) {
        return res.status(400).json({
          success: false,
          message:
            "This seller has no active subscription plan. Ask them to pay for their plan, or activate one for them (Seller Subscriptions → Activate plan), before approving.",
        });
      }
    }

    // Handle location update (convert lat/lng to GeoJSON)
    if (updateData.latitude && updateData.longitude) {
      const latitude = parseFloat(updateData.latitude);
      const longitude = parseFloat(updateData.longitude);

      if (!isNaN(latitude) && !isNaN(longitude)) {
        updateData.location = {
          type: "Point",
          coordinates: [longitude, latitude], // MongoDB GeoJSON: [longitude, latitude]
        };
      }
    }

    // Handle serviceRadiusKm update
    if (
      updateData.serviceRadiusKm !== undefined &&
      updateData.serviceRadiusKm !== null &&
      updateData.serviceRadiusKm !== ""
    ) {
      const radius =
        typeof updateData.serviceRadiusKm === "string"
          ? parseFloat(updateData.serviceRadiusKm)
          : Number(updateData.serviceRadiusKm);

      if (!isNaN(radius) && radius >= 0.1 && radius <= 100) {
        updateData.serviceRadiusKm = radius; // Ensure it's saved as a number
      } else {
        return res.status(400).json({
          success: false,
          message: "Service radius must be between 0.1 and 100 kilometers",
        });
      }
    } else if (
      updateData.serviceRadiusKm === "" ||
      updateData.serviceRadiusKm === null
    ) {
      // If empty string or null is sent, remove it from updates to keep existing value
      delete updateData.serviceRadiusKm;
    }

    if (updateData.category || updateData.selectCategory) {
      const catInput = updateData.category || updateData.selectCategory;
      const resolved = await resolveAllCategoryNamesForHeader(catInput);
      if (resolved.allCategoryNames.length > 0) {
        updateData.category = resolved.headerNames[0] || catInput;
        updateData.categories = Array.from(new Set([
          ...resolved.allCategoryNames,
          ...(Array.isArray(updateData.categories) ? updateData.categories : [])
        ]));
      }
    }

    // Phone / email are each one seller's login: refuse one another seller already uses
    if (typeof updateData.mobile === "string") updateData.mobile = updateData.mobile.trim();
    if (typeof updateData.email === "string") updateData.email = updateData.email.trim().toLowerCase();
    for (const field of ["mobile", "email"] as const) {
      if (updateData[field] && (await Seller.exists({ _id: { $ne: id }, [field]: updateData[field] }))) {
        return res.status(409).json({
          success: false,
          message: field === "mobile" ? "This phone number is already used by another seller" : "This email is already used by another seller",
        });
      }
    }

    let seller;
    try {
      seller = await Seller.findByIdAndUpdate(id, updateData, {
        new: true,
        runValidators: true,
      }).select("-password");
    } catch (error: any) {
      if (error?.name === "ValidationError") {
        const message = Object.values(error.errors || {}).map((e: any) => e.message).join(", ") || "Invalid seller details";
        return res.status(400).json({ success: false, message });
      }
      if (error?.code === 11000) {
        const field = Object.keys(error.keyValue || {})[0] || "value";
        return res.status(409).json({ success: false, message: `This ${field === "mobile" ? "phone number" : field} is already used by another seller` });
      }
      throw error;
    }

    if (!seller) {
      return res.status(404).json({
        success: false,
        message: "Seller not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Seller updated successfully",
      data: seller,
    });
  }
);

/**
 * Delete seller
 */
export const deleteSeller = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;

    const seller = await Seller.findByIdAndDelete(id);

    if (!seller) {
      return res.status(404).json({
        success: false,
        message: "Seller not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Seller deleted successfully",
    });
  }
);

/**
 * Toggle seller enabled status
 */
export const toggleSellerEnabled = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;
    const { isEnabled } = req.body;

    if (typeof isEnabled !== "boolean") {
      return res.status(400).json({
        success: false,
        message: "isEnabled must be a boolean value",
      });
    }

    const seller = await Seller.findByIdAndUpdate(
      id,
      { isEnabled },
      { new: true, runValidators: true }
    ).select("-password");

    if (!seller) {
      return res.status(404).json({
        success: false,
        message: "Seller not found",
      });
    }

    notifyContentUpdated('home');
    notifyContentUpdated('products');

    return res.status(200).json({
      success: true,
      message: `Seller ${isEnabled ? "enabled" : "disabled"} successfully`,
      data: seller,
    });
  }
);
