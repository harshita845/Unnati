import api from "../config";


import { ApiResponse } from "./types";

export interface DeliveryBoy {
  _id: string;
  name: string;
  mobile: string;
  email?: string;
  accountNumber?: string;
  vehicleNumber?: string;
  vehicleType?: string;
  isOnline?: boolean;
  dateOfBirth?: string;
  address: string;
  city: string;
  pincode?: string;
  drivingLicense?: string;
  nationalIdentityCard?: string;
  bankAccountNumber: string;
  bankName: string;
  accountName: string;
  ifscCode: string;
  otherPaymentInformation?: string;
  bonusType?: string;
  commissionType: "Percentage" | "Fixed";
  commission?: number;
  minAmount?: number;
  maxAmount?: number;
  balance: number;
  cashCollected: number;
  status: "Active" | "Inactive";
  available: "Available" | "Not Available";
  currentLocation?: {
    latitude: number;
    longitude: number;
  };
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateDeliveryBoyData {
  name: string;
  mobile: string;
  password: string;
  dateOfBirth?: string;
  address: string;
  city: string;
  pincode?: string;
  drivingLicense?: string;
  nationalIdentityCard?: string;
  bankAccountNumber: string;
  bankName: string;
  accountName: string;
  ifscCode: string;
  otherPaymentInformation?: string;
  bonusType?: string;
  commissionType?: "Percentage" | "Fixed";
  commission?: number;
  minAmount?: number;
  maxAmount?: number;
}

export interface UpdateDeliveryBoyData {
  name?: string;
  mobile?: string;
  email?: string;
  accountNumber?: string;
  vehicleNumber?: string;
  vehicleType?: string;
  dateOfBirth?: string;
  address?: string;
  city?: string;
  pincode?: string;
  drivingLicense?: string;
  nationalIdentityCard?: string;
  bankAccountNumber?: string;
  bankName?: string;
  accountName?: string;
  ifscCode?: string;
  otherPaymentInformation?: string;
  bonusType?: string;
  commissionType?: "Percentage" | "Fixed";
  commission?: number;
  minAmount?: number;
  maxAmount?: number;
  status?: "Active" | "Inactive";
  available?: "Available" | "Not Available";
}

export interface CashCollection {
  _id: string;
  deliveryBoyId: string;
  deliveryBoyName: string;
  orderId: string;
  orderNumber?: string;
  total: number;
  amount: number;
  remark?: string;
  collectedAt: string;
  collectedBy: string;
}

export interface CreateCashCollectionData {
  deliveryBoyId: string;
  /** Order number (ORD...) or order id */
  orderId: string;
  amount: number;
  remark?: string;
}

export interface GetDeliveryParams {
  page?: number;
  limit?: number;
  search?: string;
  status?: "Active" | "Inactive";
  available?: "Available" | "Not Available";
  city?: string;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
}

export interface GetCashCollectionParams {
  page?: number;
  limit?: number;
  deliveryBoyId?: string;
  fromDate?: string;
  toDate?: string;
  search?: string;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
}

/**
 * Delivery Boy APIs
 */
export const getDeliveryBoys = async (
  params?: GetDeliveryParams
): Promise<ApiResponse<DeliveryBoy[]>> => {
  const response = await api.get<ApiResponse<DeliveryBoy[]>>(
    "/admin/delivery",
    { params }
  );
  return response.data;
};

export const getDeliveryBoyById = async (
  id: string
): Promise<ApiResponse<DeliveryBoy>> => {
  const response = await api.get<ApiResponse<DeliveryBoy>>(
    `/admin/delivery/${id}`
  );
  return response.data;
};

export const createDeliveryBoy = async (
  data: CreateDeliveryBoyData
): Promise<ApiResponse<DeliveryBoy>> => {
  const response = await api.post<ApiResponse<DeliveryBoy>>(
    "/admin/delivery",
    data
  );
  return response.data;
};

export const updateDeliveryBoy = async (
  id: string,
  data: UpdateDeliveryBoyData
): Promise<ApiResponse<DeliveryBoy>> => {
  const response = await api.put<ApiResponse<DeliveryBoy>>(
    `/admin/delivery/${id}`,
    data
  );
  return response.data;
};

export const deleteDeliveryBoy = async (
  id: string
): Promise<ApiResponse<void>> => {
  const response = await api.delete<ApiResponse<void>>(
    `/admin/delivery/${id}`
  );
  return response.data;
};

export const updateDeliveryBoyStatus = async (
  id: string,
  status: "Active" | "Inactive"
): Promise<ApiResponse<DeliveryBoy>> => {
  const response = await api.patch<ApiResponse<DeliveryBoy>>(
    `/admin/delivery/${id}/status`,
    { status }
  );
  return response.data;
};

export const updateDeliveryBoyAvailability = async (
  id: string,
  available: "Available" | "Not Available"
): Promise<ApiResponse<DeliveryBoy>> => {
  const response = await api.patch<ApiResponse<DeliveryBoy>>(
    `/admin/delivery/${id}/availability`,
    { available }
  );
  return response.data;
};

/**
 * Cash Collection APIs
 */
export const getCashCollections = async (
  params?: GetCashCollectionParams
): Promise<ApiResponse<CashCollection[]>> => {
  const response = await api.get<ApiResponse<CashCollection[]>>(
    "/admin/cash-collections",
    { params }
  );
  return response.data;
};

export const createCashCollection = async (
  data: CreateCashCollectionData
): Promise<ApiResponse<CashCollection>> => {
  const response = await api.post<ApiResponse<CashCollection>>(
    "/admin/cash-collections",
    data
  );
  return response.data;
};

export const updateCashCollection = async (
  id: string,
  data: Partial<CashCollection>
): Promise<ApiResponse<CashCollection>> => {
  const response = await api.put<ApiResponse<CashCollection>>(
    `/admin/cash-collections/${id}`,
    data
  );
  return response.data;
};

export const deleteCashCollection = async (
  id: string
): Promise<ApiResponse<void>> => {
  const response = await api.delete<ApiResponse<void>>(
    `/admin/cash-collections/${id}`
  );
  return response.data;
};

/**
 * Get delivery boy cash collections
 */
export const getDeliveryBoyCashCollections = async (
  deliveryBoyId: string,
  params?: { page?: number; limit?: number }
): Promise<ApiResponse<CashCollection[]>> => {
  const response = await api.get<ApiResponse<CashCollection[]>>(
    `/admin/delivery/${deliveryBoyId}/cash-collections`,
    { params }
  );
  return response.data;
};

/**
 * Rider fund transfers: the admin adds to (Credit) or takes from (Debit) a rider's earnings balance.
 */
export interface FundTransfer {
  _id: string;
  deliveryBoy: { _id: string; name: string; mobile: string } | null;
  amount: number;
  type: "Credit" | "Debit";
  method: "Cash" | "Online";
  openingBalance: number;
  closingBalance: number;
  message?: string;
  date: string;
  createdAt: string;
}

export const getFundTransfers = async (params?: {
  deliveryBoy?: string;
  method?: string;
  type?: string;
  from?: string;
  to?: string;
  search?: string;
  page?: number;
  limit?: number;
}): Promise<ApiResponse<FundTransfer[]> & { pagination?: { page: number; limit: number; total: number; pages: number } }> => {
  const response = await api.get("/admin/delivery/fund-transfers", { params });
  return response.data;
};

export const createFundTransfer = async (data: {
  deliveryBoy: string;
  amount: number;
  type: "Credit" | "Debit";
  method: "Cash" | "Online";
  message?: string;
  date?: string;
}): Promise<ApiResponse<FundTransfer>> => {
  const response = await api.post<ApiResponse<FundTransfer>>("/admin/delivery/fund-transfers", data);
  return response.data;
};
