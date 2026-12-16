import { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import Order from "../../models/Order";

/**
 * POS bills made by staff logins, newest first. A store sees its own bills; the admin sees the
 * bills of the admin POS.
 */
export const getStaffBills = asyncHandler(async (req: Request, res: Response) => {
  // Both bill kinds: "POS Order - Seller: <id>" and "POS Online Order via PhonePe - Seller: <id>"
  const storeBill = /^POS .*- Seller: /;
  const filter: any = {
    staffId: { $type: "string" },
    status: { $ne: "Cancelled" },
    // An online payment that was started but never finished is not a bill
    $nor: [{ status: "Pending", paymentStatus: { $ne: "Paid" } }],
    adminNotes: req.user?.userType === "Seller" ? new RegExp(`^POS .*- Seller: ${req.user.userId}`) : { $not: storeBill },
  };

  const orders = await Order.find(filter)
    .select("orderNumber staffId staffName paymentMethod total items createdAt")
    .populate("items", "productName quantity unitPrice")
    .sort({ createdAt: -1 })
    .limit(1000)
    .lean();

  return res.status(200).json({
    success: true,
    data: orders.map((order: any) => {
      const items = (order.items || []).map((i: any) => ({
        productName: i.productName,
        qty: i.quantity || 0,
        price: i.unitPrice || 0,
      }));
      return {
        id: String(order._id),
        billNumber: order.orderNumber,
        orderId: String(order._id),
        createdBy: order.staffId,
        staffName: order.staffName || "Staff",
        paymentMode: order.paymentMethod,
        totalAmount: order.total || 0,
        numberOfProducts: items.reduce((sum: number, i: any) => sum + i.qty, 0),
        createdAt: order.createdAt,
        items,
      };
    }),
  });
});
