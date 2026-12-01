import { Request, Response } from "express";
import { asyncHandler } from "../../../utils/asyncHandler";
import AppSettings from "../../../models/AppSettings";
import { getGiftPackagingFee, getPlatformFee } from "../../../services/orderPricingService";
import { getAvailableGateways } from "../../../services/paymentGatewayService";

/**
 * Get public application configuration
 * Returns only safe, public-facing settings
 */
export const getPublicConfig = asyncHandler(
  async (_req: Request, res: Response) => {
    // Set headers to prevent caching
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");

    // defaults
    const defaultConfig = {
      deliveryFee: 40,
      freeDeliveryThreshold: 199,
      platformFee: 0,
      giftPackagingFee: 30,
      returnWindowDays: 7,
      taxes: { gst: 18 },
      estimatedDeliveryTime: "12-15 mins",
      deliveryRadius: 10,
      serviceType: "Delivery",
      appName: "Unnati Stores",
      // Online gateways with API keys on this server; the checkout hides the others
      paymentGateways: getAvailableGateways(),
    };

    try {
      const settings = await AppSettings.findOne();

      if (!settings) {
        return res.status(200).json({
          success: true,
          data: defaultConfig
        });
      }

      // Map settings to public config structure
      // Ensure we handle potential missing fields in database by falling back to defaults or 0
      const publicConfig = {
        deliveryFee: settings.deliveryCharges ?? defaultConfig.deliveryFee,
        freeDeliveryThreshold: settings.freeDeliveryThreshold ?? defaultConfig.freeDeliveryThreshold,
        deliveryRadius: settings.deliveryRadius ?? defaultConfig.deliveryRadius,
        serviceType: settings.serviceType ?? defaultConfig.serviceType,
        platformFee: getPlatformFee(settings),
        giftPackagingFee: getGiftPackagingFee(settings),
        returnWindowDays: Number.isFinite(Number(settings.returnWindowDays)) && Number(settings.returnWindowDays) >= 0
          ? Number(settings.returnWindowDays)
          : defaultConfig.returnWindowDays,
        taxes: {
          gst: settings.gstEnabled ? (settings.gstRate ?? 18) : 0
        },
        estimatedDeliveryTime: defaultConfig.estimatedDeliveryTime,
        appName: settings.appName ?? defaultConfig.appName,
        appLogo: settings.appLogo,
        appFavicon: settings.appFavicon,
        address: settings.address,
        socialMediaLinks: settings.socialMediaLinks,
        contactPhone: settings.contactPhone,
        contactEmail: settings.contactEmail,
        onlinePaymentDiscount: settings.onlinePaymentDiscount || { enabled: false, percentage: 0 },
        invoiceSettings: settings.invoiceSettings || {
            notes: { text: "Thank you for your business", enabled: true },
            terms: { text: "Goods once sold will not be taken back.", enabled: true },
            gst: { text: "", enabled: false },
            fssai: { text: "", enabled: false }
        },
        firstOrderOffer: settings.firstOrderOffer || { enabled: false },
        paymentGateways: defaultConfig.paymentGateways,
      };

      return res.status(200).json({
        success: true,
        message: "Config retrieved successfully",
        data: publicConfig,
      });
    } catch (error) {
      console.error("Error fetching public config:", error);
      return res.status(200).json({
        success: true,
        data: defaultConfig
      });
    }
  }
);
