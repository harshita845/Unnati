import api from './config';
import type { StaffModule } from '../../utils/staffSession';

/** One POS bill made by a staff login */
export interface POSStaffBill {
  id: string;
  billNumber: string;
  orderId: string;
  createdBy: string;
  staffName: string;
  paymentMode: string;
  totalAmount: number;
  numberOfProducts: number;
  createdAt: string;
  items: Array<{ productName: string; qty: number; price: number }>;
}

export const getStaffBills = async (module: StaffModule): Promise<POSStaffBill[]> => {
  const response = await api.get(module === 'seller' ? '/seller/reports/staff-bills' : '/admin/pos/staff-bills');
  return response.data.data || [];
};
