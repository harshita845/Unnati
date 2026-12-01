import api from './api/config';
import { ApiResponse } from './api/admin/types';

export interface AppConfig {
    deliveryFee: number;
    freeDeliveryThreshold: number;
    platformFee: number;
    giftPackagingFee: number;
    /** Days after delivery a return or replacement may still be requested */
    returnWindowDays: number;
    taxes: {
        gst: number;
    };
    estimatedDeliveryTime: string;
    deliveryRadius?: number;
    serviceType?: string;
    appName?: string;
    contactPhone?: string;
    contactEmail?: string;
    onlinePaymentDiscount?: {
        enabled: boolean;
        percentage: number;
    };
    firstOrderOffer?: {
        enabled: boolean;
        title: string;
        subtitle: string;
        discountAmount: number;
        minOrderAmount: number;
        ctaText: string;
        updatedAt?: string;
    };
    /** Online gateways with API keys on the server (missing = assume available) */
    paymentGateways?: {
        razorpay: boolean;
        cashfree: boolean;
    };
}

// Only used when /customer/config cannot be reached. These numbers mirror the
// server's own fallbacks (see getPublicConfig), because a figure shown here that
// the server does not charge is exactly how a checkout total starts to drift.
export const defaultConfig: AppConfig = {
    deliveryFee: 40,
    freeDeliveryThreshold: 199,
    platformFee: 0,
    giftPackagingFee: 30,
    returnWindowDays: 7,
    taxes: {
        gst: 18
    },
    estimatedDeliveryTime: '12-15 mins'
};

/**
 * Get application configuration
 * Fetches from /customer/config endpoint
 */
export const getAppConfig = async (): Promise<AppConfig> => {
    try {
        const response = await api.get<ApiResponse<AppConfig>>('/customer/config');
        if (response.data.success && response.data.data) {
            return response.data.data;
        }
        return defaultConfig;
    } catch (error) {
        console.error('Failed to fetch app config:', error);
        return defaultConfig;
    }
};

// Synchronous helper is DEPRECATED but kept for backward compatibility variables
// Components should stick to async getAppConfig()
export const appConfig = defaultConfig;
