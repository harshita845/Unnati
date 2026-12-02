import api from '../config';

const handleApiError = (error: any) => {
    if (error.response && error.response.data && error.response.data.message) {
        throw new Error(error.response.data.message);
    }
    throw new Error(error.message || 'An unexpected error occurred');
};

const BASE_URL = '/delivery';

export interface DeliveryDashboardStats {
    dailyCollection: number; // Cash to be deposited
    cashBalance: number; // Total cash holding
    pendingOrders: number;
    allOrders: number;
    returnOrders: number;
    returnItems: number;
    todayEarning: number;
    totalEarning: number;
    pendingOrdersList: any[]; // Define stricter type if needed
}

// --- Dashboard ---
export const getDashboardStats = async (): Promise<DeliveryDashboardStats> => {
    try {
        const response = await api.get(`${BASE_URL}/dashboard/stats`);
        return response.data.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

// --- Orders ---


export const updateSettings = async (settings: { notifications?: boolean; location?: boolean; sound?: boolean }) => {
    const response = await api.put('/delivery/settings', settings);
    return response.data;
};



export const getAllOrdersHistory = async (page = 1, limit = 20) => {
    const response = await api.get(`/delivery/orders/history?page=${page}&limit=${limit}`);
    return response.data.data;
};

export const getTodayOrders = async () => {
    const response = await api.get('/delivery/orders/today');
    return response.data.data;
};

export const getReturnOrders = async () => {
    const response = await api.get('/delivery/orders/returns');
    return response.data.data;
};

export const getPendingOrders = async () => {
    const response = await api.get('/delivery/orders/pending');
    return response.data.data;
};

export const getOrderDetails = async (id: string) => {
    try {
        const response = await api.get(`${BASE_URL}/orders/${id}`);
        return response.data.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

export const updateOrderStatus = async (id: string, status: string, extra?: { pickupCode?: string }) => {
    try {
        const response = await api.put(`${BASE_URL}/orders/${id}/status`, { status, ...(extra || {}) });
        return response.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

/** Take an offered order (HTTP: works with or without the live socket). */
export const acceptOfferedOrder = async (id: string) => {
    try {
        const response = await api.post(`${BASE_URL}/orders/${id}/accept`);
        return response.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

/**
 * At a store: verify that store's own pickup code. Only that store's items are marked
 * collected; the order becomes "Picked up" after the last store.
 */
export const verifyStorePickup = async (id: string, pickupCode: string) => {
    try {
        const response = await api.post(`${BASE_URL}/orders/${id}/pickup`, { pickupCode });
        return response.data as { success: boolean; message: string; data: any };
    } catch (error) {
        throw handleApiError(error);
    }
};

export const getSellerLocationsForOrder = async (id: string) => {
    try {
        const response = await api.get(`${BASE_URL}/orders/${id}/seller-locations`);
        return response.data.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

export const sendDeliveryOtp = async (id: string) => {
    try {
        const response = await api.post(`${BASE_URL}/orders/${id}/send-delivery-otp`);
        return response.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

export const verifyDeliveryOtp = async (id: string, otp: string, cashCollected?: boolean, paymentMode?: 'Cash' | 'UPI') => {
    try {
        const response = await api.post(`${BASE_URL}/orders/${id}/verify-delivery-otp`, { otp, cashCollected, paymentMode });
        return response.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

// --- Tracking ---
export const updateGeneralLocation = async (latitude: number, longitude: number) => {
    try {
        const response = await api.post(`${BASE_URL}/location/general`, { latitude, longitude });
        return response.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

export const getSellersInRadius = async (latitude: number, longitude: number) => {
    try {
        const response = await api.get(`${BASE_URL}/location/sellers-in-radius`, {
            params: { latitude, longitude }
        });
        return response.data.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

export const updateDeliveryLocation = async (orderId: string, latitude: number, longitude: number) => {
    try {
        const response = await api.post('/delivery/location', { orderId, latitude, longitude });
        return response.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

/** Orders this rider is currently delivering (live GPS is sent for each). */
export const getActiveDeliveries = async (): Promise<Array<{ _id: string; orderNumber?: string; status: string }>> => {
    try {
        const response = await api.get('/delivery/active-orders');
        return response.data.data || [];
    } catch (error) {
        throw handleApiError(error);
    }
};

// --- Earnings ---
export const getEarningsHistory = async () => {
    try {
        const response = await api.get(`${BASE_URL}/earnings`);
        return response.data.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

// --- Withdrawals ---
export interface RiderWithdrawal {
    _id: string;
    amount: number;
    status: 'Pending' | 'Approved' | 'Rejected' | 'Completed';
    paymentMethod: 'Bank Transfer' | 'UPI';
    accountDetails: string;
    remarks?: string;
    createdAt: string;
}

export interface RiderWithdrawalInfo {
    availableBalance: number;
    minWithdrawal: number;
    savedAccount: { bankName: string; accountNumber: string; ifsc: string; accountName: string };
    requests: RiderWithdrawal[];
}

export const getMyWithdrawals = async (): Promise<RiderWithdrawalInfo> => {
    try {
        const response = await api.get(`${BASE_URL}/withdrawals`);
        return response.data.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

export const requestWithdrawal = async (data: {
    amount: number;
    paymentMethod: 'Bank Transfer' | 'UPI';
    accountDetails: string;
    remarks?: string;
}): Promise<{ availableBalance: number }> => {
    try {
        const response = await api.post(`${BASE_URL}/withdrawals`, data);
        return response.data.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

// --- Profile ---
export const getDeliveryProfile = async () => {
    try {
        const response = await api.get(`${BASE_URL}/profile`);
        return response.data.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

// --- Help & Support ---
export const getHelpSupport = async () => {
    try {
        const response = await api.get(`${BASE_URL}/help`);
        return response.data.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

export const updateProfile = async (data: any) => {
    try {
        const response = await api.put(`${BASE_URL}/profile`, data);
        return response.data.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

export const updateStatus = async (isOnline: boolean) => {
    try {
        const response = await api.put(`${BASE_URL}/status`, { isOnline });
        return response.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

export const getNotifications = async () => {
    try {
        const response = await api.get(`${BASE_URL}/notifications`);
        return response.data.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

export const markNotificationRead = async (id: string) => {
    try {
        const response = await api.put(`${BASE_URL}/notifications/${id}/read`);
        return response.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

/**
 * Get Return/Replacement Tasks
 */
export const getReturnTasks = async (): Promise<ReturnTask[]> => {
    try {
        const response = await api.get(`${BASE_URL}/return-tasks`);
        return response.data.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

/**
 * Update Return Task Status
 */
export const updateReturnTaskStatus = async (id: string, status: 'Accepted' | 'In Transit' | 'Picked Up' | 'Delivered', code?: string) => {
    try {
        const response = await api.put(`${BASE_URL}/return-tasks/${id}/status`, { status, code });
        return response.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

/** Turn a return pickup down; it is offered to another rider. */
export const rejectReturnTask = async (id: string) => {
    try {
        const response = await api.post(`${BASE_URL}/return-tasks/${id}/reject`);
        return response.data;
    } catch (error) {
        throw handleApiError(error);
    }
};

export interface ReturnTask {
    id: string;
    returnRequestId: string;
    orderId?: string;
    orderNumber?: string;
    productName: string;
    productImage?: string;
    images: string[];
    quantity: number;
    reason: string;
    description?: string;
    requestType: 'Return' | 'Replacement';
    customerName?: string;
    customerPhone?: string;
    address?: { address?: string; city?: string; pincode?: string; landmark?: string; latitude?: number; longitude?: number };
    store: { name?: string; address?: string; phone?: string; latitude?: number; longitude?: number };
    status: 'Assigned' | 'Accepted' | 'Picked Up' | 'In Transit';
    createdAt?: string;
}
