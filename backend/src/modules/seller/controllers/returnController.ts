import { Request, Response } from "express";
import { asyncHandler } from "../../../utils/asyncHandler";
import mongoose from "mongoose";
import Return from "../../../models/Return";
import { completeReturnRequest } from "../../../services/returnCompletionService";
import Order from "../../../models/Order";
import OrderItem from "../../../models/OrderItem";
import Seller from "../../../models/Seller";
import Delivery from "../../../models/Delivery";
import DeliveryAssignment from "../../../models/DeliveryAssignment";
import { onReturnApproved, onReturnRejected, reserveReplacementStock, setReturnedItemCondition } from "../../../services/returnPickupService";

export const getReturnRequests = asyncHandler(
  async (req: Request, res: Response) => {
    const sellerId = req.user?.userId;
    const { status, requestType, page = 1, limit = 10 } = req.query;

    const query: any = {};
    if (status && status !== 'All Status') {
      query.status = status;
    }
    if (requestType) {
      query.requestType = requestType;
    }

    // Find return requests where the associated OrderItem belongs to this seller
    // 1. Find OrderItems for this seller
    const sellerOrderItems = await OrderItem.find({ seller: sellerId }).select('_id');
    const sellerOrderItemIds = sellerOrderItems.map(item => item._id);

    // 2. Filter Returns by these OrderItem IDs
    query.orderItem = { $in: sellerOrderItemIds };

    const returns = await Return.find(query)
      .populate({
        path: 'orderItem',
        select: 'productName productImage quantity unitPrice total sku'
      })
      .populate({
        path: 'order',
        select: 'orderNumber customerName'
      })
      .populate('customer', 'name email mobile')
      .populate('assignedRider', 'name mobile')
      .sort({ createdAt: -1 })
      .skip((Number(page) - 1) * Number(limit))
      .limit(Number(limit));

    const total = await Return.countDocuments(query);

    // Map to frontend friendly format
    const formattedReturns = returns.map(ret => {
      const item = ret.orderItem as any;
      const order = ret.order as any;
      const customer = ret.customer as any;
      const qty = ret.quantity || item?.quantity || 1;
      const itemTotal = (item?.unitPrice ? item.unitPrice * qty : 0) || item?.total || 0;
      return {
        id: ret._id,
        orderItemId: item?._id || '',
        product: item?.productName || 'Unknown Product',
        productName: item?.productName || 'Unknown Product',
        variant: item?.variation || 'Standard',
        customerName: order?.customerName || customer?.name || 'Unknown Customer',
        customerPhone: customer?.mobile || customer?.phone || '',
        orderId: order?.orderNumber || 'Unknown Order',
        price: item?.unitPrice || 0,
        discPrice: item?.unitPrice || 0,
        quantity: qty,
        total: itemTotal,
        amount: itemTotal,
        status: ret.status || 'Pending',
        requestType: ret.requestType || 'Return',
        createdAt: ret.createdAt,
        date: ret.createdAt ? new Date(ret.createdAt).toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' }) : new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' }),
        returnReason: ret.reason || 'Not specified',
        description: ret.description || '',
        images: ret.images || [],
        rejectionReason: ret.rejectionReason || '',
        // The store reads this out to the rider when the item comes back
        // Shown only after the store has checked the item that came back (good / damaged)
        handoverCode: ret.status === 'Picked Up' && ret.restock !== null && ret.restock !== undefined ? ret.handoverCode || '' : '',
        // Replacement: code the store gives the rider with the NEW item
        storePickupCode: ret.requestType === 'Replacement' && ['Approved', 'Processing'].includes(ret.status) && !ret.newItemCollectedAt
          ? ret.storePickupCode || '' : '',
        newItemCollected: !!ret.newItemCollectedAt,
        restock: ret.restock ?? null,
        riderName: (ret as any).assignedRider?.name || '',
        riderPhone: (ret as any).assignedRider?.mobile || '',
        image: item?.productImage || ''
      };
    });

    return res.status(200).json({
      success: true,
      data: formattedReturns,
      pagination: {
        total,
        page: Number(page),
        pages: Math.ceil(total / Number(limit))
      }
    });
  }
);

export const getReturnRequestById = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;

    const returnRequest = await Return.findById(id)
      .populate({
        path: 'orderItem',
        select: 'productName productImage quantity unitPrice total sku'
      })
      .populate({
        path: 'order',
        select: 'orderNumber customerName deliveryAddress paymentMethod'
      })
      .populate('customer', 'name email mobile');

    if (!returnRequest) {
      return res.status(404).json({
        success: false,
        message: "Return request not found"
      });
    }

    const item = returnRequest.orderItem as any;
    const order = returnRequest.order as any;

    const formattedDetail = {
      id: returnRequest._id,
      orderId: order?.orderNumber,
      orderDate: order?.createdAt, // Or orderDate if available
      status: returnRequest.status,
      customerName: order?.customerName,
      customerEmail: (returnRequest.customer as any)?.email,
      customerPhone: (returnRequest.customer as any)?.mobile,
      shippingAddress: order?.deliveryAddress ? `${order.deliveryAddress.address}, ${order.deliveryAddress.city}, ${order.deliveryAddress.pincode}` : 'N/A',
      paymentMethod: order?.paymentMethod,
      items: [
        {
          id: item?._id,
          name: item?.productName,
          sku: item?.sku || 'N/A',
          price: item?.unitPrice || 0,
          quantity: returnRequest.quantity, // Return quantity might differ from order item quantity? Using return quantity.
          total: (item?.unitPrice || 0) * returnRequest.quantity,
          image: item?.productImage
        }
      ],
      subtotal: (item?.unitPrice || 0) * returnRequest.quantity,
      tax: 0, // Mock for now
      total: (item?.unitPrice || 0) * returnRequest.quantity,
      reason: returnRequest.reason,
      reasonDescription: returnRequest.description
    };


    return res.status(200).json({
      success: true,
      data: formattedDetail,
    });
  }
);

const SELLER_RETURN_STATUSES = ["Approved", "Rejected", "Processing", "Completed"];

export const updateReturnStatus = asyncHandler(
  async (req: Request, res: Response) => {
    const sellerId = req.user!.userId;
    const { id } = req.params;
    const { status, rejectionReason, deliveryBoyId } = req.body;

    if (!SELLER_RETURN_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Must be one of: ${SELLER_RETURN_STATUSES.join(", ")}`,
      });
    }

    const returnRequest: any = await Return.findById(id);
    if (!returnRequest) {
      return res.status(404).json({
        success: false,
        message: "Return request not found"
      });
    }

    // Sellers may only act on returns for their own items
    const ownsItem = await OrderItem.exists({ _id: returnRequest.orderItem, seller: sellerId });
    if (!ownsItem) {
      return res.status(404).json({
        success: false,
        message: "Return request not found"
      });
    }

    const updateData: any = {
      status,
      processedBy: sellerId,
      processedAt: new Date(),
    };
    if (status === "Rejected" && rejectionReason) updateData.rejectionReason = rejectionReason;

    // Approving or rejecting twice must not re-run the pickup or re-notify the customer
    const previousStatus = returnRequest.status;
    if (status === "Approved" && previousStatus !== "Pending" && previousStatus !== "Approved") {
      return res.status(400).json({ success: false, message: `This request is already ${previousStatus}` });
    }
    if (status === "Rejected" && ["Picked Up", "Completed"].includes(previousStatus)) {
      return res.status(400).json({ success: false, message: `The item is already ${previousStatus.toLowerCase()}; it can't be rejected now` });
    }
    // A replacement needs a new unit to send: set it aside now, or refuse the approval
    if (status === "Approved" && previousStatus === "Pending" && returnRequest.requestType === "Replacement") {
      if (!(await reserveReplacementStock(id))) {
        return res.status(400).json({
          success: false,
          message: "No stock left to send a replacement. Restock the item, or reject this request so the customer can ask for a return (refund) instead.",
        });
      }
    }

    let updatedReturn = await Return.findByIdAndUpdate(id, updateData, { new: true, runValidators: true });

    // Marking a return Completed has to settle it: restore the stock and pay the customer back.
    // This screen used to only change the status, so the refund never reached anyone.
    let completion = null;
    if (status === "Completed" && updatedReturn) {
      completion = await completeReturnRequest(updatedReturn);
      updatedReturn = await Return.findById(id);
    }

    // Approval offers the pickup to a rider (popup + push) and gives the customer a pickup code;
    // rejection tells the customer why. Same service as the admin panel uses.
    let assignedDeliveryBoy: string | null = null;
    if (status === "Approved" && (previousStatus === "Pending" || deliveryBoyId)) {
      assignedDeliveryBoy = await onReturnApproved(id, { explicitRiderId: deliveryBoyId, assignedBy: sellerId });
      updatedReturn = await Return.findById(id);
    } else if (status === "Rejected" && previousStatus !== "Rejected") {
      await onReturnRejected(id);
    }

    return res.status(200).json({
      success: true,
      message: "Return status updated successfully",
      ...(status === "Approved" && !assignedDeliveryBoy && !updatedReturn?.assignedRider
        ? { warning: "Approved, but no delivery partner is available for pickup yet. Admin can assign one." }
        : {}),
      data: { ...updatedReturn!.toObject(), deliveryBoy: assignedDeliveryBoy },
      completion,
    });
  }
);

/**
 * PATCH /returns/:id/condition — the item came back to the store: good (back into stock) or
 * damaged (kept out). Returns the handover code the store then gives the rider.
 */
export const setReturnCondition = asyncHandler(async (req: Request, res: Response) => {
  const result = await setReturnedItemCondition(req.params.id, String(req.user!.userId), req.body?.restock !== false);
  if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
  return res.status(200).json({ success: true, message: result.message, data: { handoverCode: result.handoverCode } });
});
