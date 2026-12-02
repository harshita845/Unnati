import api from './config';

export interface OrderItem {
    product: {
        id: string;
        name: string;
        image: string;
        price: number;
    };
    quantity: number;
    total: number;
}

export interface CreateOrderData {
    items: {
        product: {
            id: string;
            name?: string;
        };
        quantity: number;
        variant?: string;
        variantId?: string;
        isFreeGift?: boolean;
        price?: number;
        freeGiftReason?: string;
    }[];
    address: {
        addressLine?: string;
        city: string;
        state?: string;
        pincode: string;
        latitude: number;
        longitude: number;
        [key: string]: any;
    };
    paymentMethod: string;
    fees?: {
        deliveryFee: number;
        platformFee: number;
    };
    couponCode?: string;
    tipAmount?: number;
    giftPackaging?: boolean;
}

export interface OrderResponse {
    success: boolean;
    message?: string;
    data: any;
}

export interface MyOrdersParams {
    page?: number;
    limit?: number;
    status?: string;
}

/**
 * Create a new order
 */
export const createOrder = async (data: CreateOrderData): Promise<OrderResponse> => {
    const response = await api.post<OrderResponse>('/customer/orders', data);
    return response.data;
};

/**
 * Get my orders
 */
export const getMyOrders = async (params?: MyOrdersParams): Promise<any> => {
    const response = await api.get('/customer/orders', { params });
    return response.data;
};

/**
 * Get order by ID
 */
export const getOrderById = async (id: string): Promise<any> => {
    const response = await api.get(`/customer/orders/${id}`);
    return response.data;
};

/**
 * Get seller locations for an order
 */
export const getSellerLocationsForOrder = async (id: string): Promise<any> => {
    const response = await api.get(`/customer/orders/${id}/seller-locations`);
    return response.data;
};

/**
 * Refresh delivery OTP for an order
 */
export const refreshDeliveryOtp = async (id: string): Promise<OrderResponse> => {
    const response = await api.post<OrderResponse>(`/customer/orders/${id}/refresh-otp`);
    return response.data;
};

/**
 * Cancel an order
 */
export const cancelOrder = async (id: string, reason: string): Promise<OrderResponse> => {
    const response = await api.post<OrderResponse>(`/customer/orders/${id}/cancel`, { reason });
    return response.data;
};

/**
 * Update order notes (instructions/special requests)
 */
export const updateOrderNotes = async (id: string, data: { deliveryInstructions?: string; specialRequests?: string }): Promise<OrderResponse> => {
    const response = await api.patch<OrderResponse>(`/customer/orders/${id}/notes`, data);
    return response.data;
};

/**
 * Initiate Online Order
 */
export const initiateOnlineOrder = async (data: CreateOrderData & { gateway: string }): Promise<OrderResponse> => {
    const response = await api.post<OrderResponse>('/customer/orders/initiate', data);
    return response.data;
};

/**
 * Verify Online Payment
 */
export const verifyOnlinePayment = async (data: {
    orderId: string;
    paymentId?: string;
    razorpayOrderId?: string;
    razorpaySignature?: string;
}): Promise<OrderResponse> => {
    const response = await api.post<OrderResponse>('/customer/orders/verify-payment', data);
    return response.data;
};

/**
 * Release an unpaid online order (payment popup closed) so its stock is freed
 */
export const abandonOnlinePayment = async (orderId: string): Promise<OrderResponse> => {
    const response = await api.post<OrderResponse>(`/customer/orders/${orderId}/abandon-payment`);
    return response.data;
};

/**
 * Retry / Resume payment for an existing unpaid pending order
 */
export const retryOrderPayment = async (orderId: string): Promise<{ success: boolean; message?: string; alreadyPaid?: boolean; data?: any }> => {
    const response = await api.post(`/customer/orders/${orderId}/retry-payment`);
    return response.data;
};

/**
 * Switch an unpaid pending online order to Cash on Delivery
 */
export const switchToCod = async (orderId: string): Promise<OrderResponse> => {
    const response = await api.post<OrderResponse>(`/customer/orders/${orderId}/switch-to-cod`);
    return response.data;
};

/**
 * Request Return or Replacement
 */
export const requestReturnOrReplace = async (data: {
    orderId: string;
    orderItemId: string;
    requestType: "Return" | "Replacement";
    reason: string;
    description?: string;
    images?: string[];
    quantity?: number;
}): Promise<OrderResponse> => {
    const response = await api.post<OrderResponse>('/customer/orders/return-replace', data);
    return response.data;
};

export interface CustomerReturnRequest {
    id: string;
    orderItemId: string;
    requestType: "Return" | "Replacement";
    status: "Pending" | "Approved" | "Rejected" | "Processing" | "Picked Up" | "Completed";
    productName: string;
    productImage?: string;
    quantity: number;
    reason: string;
    description?: string;
    images: string[];
    rejectionReason?: string;
    refundAmount?: number;
    /** Give this to the rider at the door; only present until the item is collected */
    pickupOtp?: string;
    riderTaskStatus: string | null;
    /** Replacement: the rider has picked up the new item from the store */
    newItemCollected?: boolean;
    rider: { name: string; phone?: string } | null;
    createdAt: string;
    processedAt?: string;
    pickupCompleted?: string;
    settledAt?: string;
}

/** The customer's return / replacement requests for one order, with live status */
export const getOrderReturnRequests = async (orderId: string): Promise<CustomerReturnRequest[]> => {
    const response = await api.get(`/customer/orders/${orderId}/returns`);
    return response.data?.data || [];
};

/** Every charge on the cart, worked out by the server (the same code that charges the order) */
export interface OrderQuote {
  items: Array<{
    productId: string;
    variantId?: string;
    name: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
    mrp: number;
    isFreeGift: boolean;
    unavailable?: string;
  }>;
  mrpTotal: number;
  subtotal: number;
  deliveryFee: number;
  platformFee: number;
  tipAmount: number;
  giftPackagingFee: number;
  firstOrderDiscount: number;
  cartRuleDiscount: number;
  couponDiscount: number;
  onlineDiscount: number;
  totalDiscount: number;
  total: number;
  couponError?: string;
  blocking: string[];
}

/**
 * What the checkout screen must show. The server prices the cart with the same code that charges
 * the order, so the amount shown is always the amount taken.
 */
export const getOrderQuote = async (data: {
  items: Array<{ product: { id: string }; variantId?: string; variation?: string; quantity: number; isFreeGift?: boolean }>;
  paymentMethod?: string;
  couponCode?: string;
  tipAmount?: number;
  giftPackaging?: boolean;
}): Promise<OrderQuote> => (await api.post('/customer/orders/quote', data)).data.data;
