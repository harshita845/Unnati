import { Request, Response } from "express";
import { asyncHandler } from "../../../utils/asyncHandler";
import AppSettings from "../../../models/AppSettings";
import PaymentMethod from "../../../models/PaymentMethod";
import { getSocketIO } from "../../../socket/socketService";
import { getSmsCredentials, maskSecret, isMasked, refreshRuntimeCredentials } from "../../../services/runtimeCredentials";

/** Settings sections that hold passwords or keys: only admins may read or change them here. */
const SECRET_SECTIONS = ["mailSettings", "googleSettings", "firebaseSettings", "shiprocketSettings"];

/**
 * GET /admin/settings is open to every logged-in user (sellers need the general settings), so never
 * send the SMS/payment keys, and send the other credential sections to admins only.
 */
function withoutSecrets(settings: any, isAdmin: boolean) {
  if (!settings) return settings;
  const out = { ...settings };
  delete out.smsGateway;
  delete out.paymentGateways;
  if (!isAdmin) for (const key of SECRET_SECTIONS) delete out[key];
  return out;
}

/**
 * Get app settings
 */
export const getAppSettings = asyncHandler(
  async (req: Request, res: Response) => {
    let settings: any = await AppSettings.findOne().lean();

    // Create default settings if none exist
    if (!settings) {
      settings = await AppSettings.create({
        appName: "Unnati Stores",
        contactEmail: "contact@Unnati Stores.com",
        contactPhone: "1234567890",
      });
      // Convert to plain object if created newly (create doesn't support lean directly)
      settings = (settings as any).toObject ? (settings as any).toObject() : settings;
    }

    return res.status(200).json({
      success: true,
      message: "App settings fetched successfully",
      data: withoutSecrets(settings, req.user?.userType === "Admin"),
    });
  }
);

/**
 * Update app settings
 */
export const updateAppSettings = asyncHandler(
  async (req: Request, res: Response) => {
    const updateData = { ...(req.body || {}) };
    updateData.updatedBy = req.user?.userId;
    // SMS and payment-gateway keys are saved only through their own admin screens
    delete updateData.smsGateway;
    delete updateData.paymentGateways;
    if (req.user?.userType !== "Admin") {
      for (const key of SECRET_SECTIONS) delete updateData[key];
    }
    // Flash deal is saved from its own screen. The settings page doesn't load the banner image, so
    // writing its flashDeal object back would erase the image: update only the fields it sent.
    if (updateData.flashDeal && typeof updateData.flashDeal === "object") {
      const { image, ...rest } = updateData.flashDeal;
      for (const [key, value] of Object.entries(rest)) updateData[`flashDeal.${key}`] = value;
      if (typeof image === "string" && image && !image.startsWith("data:")) updateData["flashDeal.image"] = image;
      delete updateData.flashDeal;
    }

    let settings: any = await AppSettings.findOne();

    if (!settings) {
      settings = await AppSettings.create(updateData);
    } else {
      settings = await AppSettings.findOneAndUpdate(
        {},
        { $set: updateData },
        {
          new: true,
          runValidators: true,
        }
      ).lean();
    }

    const plain = settings?.toObject ? settings.toObject() : settings;
    const io = req.app.get("io") || getSocketIO();
    if (io) {
      // Broadcast to every connected app: never include keys or passwords
      io.emit("appSettingsUpdated", { settings: withoutSecrets(plain, false), timestamp: Date.now() });
      io.emit("contentUpdated", { type: "home", timestamp: Date.now() });
    }

    return res.status(200).json({
      success: true,
      message: "App settings updated successfully",
      data: withoutSecrets(plain, req.user?.userType === "Admin"),
    });
  }
);

/**
 * Get payment methods
 */
export const getPaymentMethods = asyncHandler(
  async (_req: Request, res: Response) => {
    const paymentMethods = await PaymentMethod.find().sort({ order: 1 });

    return res.status(200).json({
      success: true,
      message: "Payment methods fetched successfully",
      data: paymentMethods,
    });
  }
);

/**
 * Update payment methods
 */
export const updatePaymentMethods = asyncHandler(
  async (req: Request, res: Response) => {
    const { paymentMethods } = req.body; // Array of payment method objects

    if (!Array.isArray(paymentMethods)) {
      return res.status(400).json({
        success: false,
        message: "Payment methods array is required",
      });
    }

    // Update or create each payment method
    const updatePromises = paymentMethods.map((pm: any) =>
      PaymentMethod.findOneAndUpdate({ name: pm.name }, pm, {
        upsert: true,
        new: true,
        runValidators: true,
      })
    );

    await Promise.all(updatePromises);

    const updatedMethods = await PaymentMethod.find().sort({ order: 1 });

    return res.status(200).json({
      success: true,
      message: "Payment methods updated successfully",
      data: updatedMethods,
    });
  }
);

/**
 * Get SMS gateway settings (SMS India Hub).
 * Shows what OTPs are actually sent with: saved values, else the server .env. The API key is masked.
 */
export const getSMSGatewaySettings = asyncHandler(
  async (_req: Request, res: Response) => {
    const settings: any = await AppSettings.findOne().select("smsGateway").lean();
    const g = settings?.smsGateway || {};
    const live = getSmsCredentials();

    return res.status(200).json({
      success: true,
      message: "SMS gateway settings fetched successfully",
      data: {
        provider: "SMS India Hub",
        username: g.username || live.username,
        apiKey: maskSecret(g.apiKey || live.apiKey),
        senderId: g.senderId || live.senderId,
        dltTemplateId: g.dltTemplateId || live.dltTemplateId,
        enabled: !!g.enabled,
      },
    });
  }
);

/**
 * Update SMS gateway settings. Sending back the masked API key keeps the stored one.
 */
export const updateSMSGatewaySettings = asyncHandler(
  async (req: Request, res: Response) => {
    const body = req.body?.smsGateway || req.body || {};
    const str = (v: unknown) => String(v ?? "").trim();

    let settings: any = await AppSettings.findOne();
    if (!settings) {
      settings = new AppSettings({
        appName: "Unnati Stores",
        contactEmail: "contact@unnatistores.com",
        contactPhone: "1234567890",
      });
    }

    const current = settings.smsGateway || {};
    const next: any = {
      provider: "SMS India Hub",
      username: str(body.username),
      senderId: str(body.senderId),
      dltTemplateId: str(body.dltTemplateId),
      apiKey: isMasked(body.apiKey) ? current.apiKey || getSmsCredentials().apiKey : str(body.apiKey),
      apiSecret: current.apiSecret,
      enabled: body.enabled === true || body.status === "Active",
    };

    if (next.enabled && (!next.apiKey || !next.senderId)) {
      return res.status(400).json({
        success: false,
        message: "API Key and Sender ID are required to make the SMS gateway Active.",
      });
    }

    settings.smsGateway = next;
    settings.updatedBy = req.user?.userId as any;
    await settings.save();
    await refreshRuntimeCredentials();

    return res.status(200).json({
      success: true,
      message: "SMS gateway settings updated successfully",
      data: { ...next, apiKey: maskSecret(next.apiKey), apiSecret: undefined },
    });
  }
);

/**
 * Get Admin POS bill settings
 */
export const getAdminBillSettings = asyncHandler(
  async (_req: Request, res: Response) => {
    const settings: any = await AppSettings.findOne().select("billSettings").lean();
    return res.status(200).json({
      success: true,
      data: settings?.billSettings || null,
    });
  }
);

/**
 * Update Admin POS bill settings
 */
export const updateAdminBillSettings = asyncHandler(
  async (req: Request, res: Response) => {
    const billSettings = req.body;
    let settings = await AppSettings.findOne();

    if (!settings) {
      settings = await AppSettings.create({
        appName: "Ecommerce",
        contactEmail: "admin@ecommerce.com",
        contactPhone: "1234567890",
        billSettings,
        updatedBy: req.user?.userId as any,
      });
    } else {
      const current = settings.billSettings || {};
      settings.billSettings = {
        ...current,
        ...billSettings,
      };
      settings.updatedBy = req.user?.userId as any;
      settings.markModified("billSettings");
      await settings.save();
    }

    return res.status(200).json({
      success: true,
      message: "Admin bill settings updated successfully",
      data: settings.billSettings,
    });
  }
);

