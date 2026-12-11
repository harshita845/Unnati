import { Request, Response } from "express";
import Order from "../../../models/Order";
import OrderItem from "../../../models/OrderItem";
import Return from "../../../models/Return";
import DeliveryAssignment from "../../../models/DeliveryAssignment";
import Customer from "../../../models/Customer";
import Product from "../../../models/Product";
import AppSettings from "../../../models/AppSettings";
import mongoose from "mongoose";
import { notifySellersOfOrderUpdate } from "../../../services/sellerNotificationService";
import { notifyAdminsOfNewOrder } from "../../../services/adminNotificationService";
import { sendBroadcastNotification, sendNotification } from "../../../services/notificationService";
import { generateDeliveryOtp } from "../../../services/deliveryOtpService";
import { Server as SocketIOServer } from "socket.io";
import { getSocketIO, clearOrderCache } from "../../../socket/socketService";
import { OrderPlacementError, placeOrder, quoteOrder, runInTransaction } from "../../../services/orderPlacementService";
import { cancelOrderAndRestoreStock, confirmOnlinePayment } from "../../../services/orderLifecycleService";
import {
  createCashfreeOrder,
  createRazorpayOrder,
  getAvailableGateways,
  getCashfreePaidReference,
  isValidRazorpaySignature,
} from "../../../services/paymentGatewayService";
import { notifyOrderStatus, notifySellersNewOrder } from "../../../services/orderPushService";

// Tell the store(s) and admins about a new order. Delivery partners are offered it
// only after every store has accepted (see seller updateOrderStatus).
const notifyNewOrder = async (req: Request, orderId: unknown) => {
    // Bell + push in each store's seller app (works without a live socket)
    await notifySellersNewOrder(orderId);
    try {
        const io: SocketIOServer = req.app.get("io") as SocketIOServer;
        if (!io) return;
        const savedOrder = await Order.findById(orderId).lean();
        if (!savedOrder) return;
        await notifySellersOfOrderUpdate(io, savedOrder, 'NEW_ORDER');
        await notifyAdminsOfNewOrder(io, savedOrder);
    } catch (notificationError) {
        // Log error but don't fail the request
        console.error("Error sending new order notifications:", notificationError);
    }
};

const sendOrderError = (res: Response, error: any, fallbackMessage: string) => {
    if (error instanceof OrderPlacementError) {
        return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    console.error(fallbackMessage, error);
    return res.status(500).json({
        success: false,
        message: `${fallbackMessage} ${error?.message || ""}`.trim(),
        error: error?.message,
    });
};

// Create a new order (Cash on Delivery)
export const createOrder = async (req: Request, res: Response) => {
    try {
        const { order } = await runInTransaction((session) =>
            placeOrder({ userId: req.user!.userId, body: req.body, online: false }, session)
        );

        await notifyNewOrder(req, order._id);

        return res.status(201).json({
            success: true,
            message: "Order placed successfully",
            data: order,
        });
    } catch (error: any) {
        return sendOrderError(res, error, "Error creating order.");
    }
};

// Get authenticated customer's orders
export const getMyOrders = async (req: Request, res: Response) => {
    try {
        const userId = req.user!.userId;
        const { status, page = 1, limit = 10 } = req.query;

        const query: any = { customer: userId };

        if (status) {
            query.status = status; // Note: Model field is 'status', not 'orderStatus'
        }

        const skip = (Number(page) - 1) * Number(limit);

        const orders = await Order.find(query)
            .populate({
                path: 'items',
                populate: { path: 'product', select: 'productName mainImage price' }
            })
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(Number(limit));

        const total = await Order.countDocuments(query);

        // Transform orders to match frontend Order type
        const transformedOrders = orders.map(order => {
            const orderObj = order.toObject();
            return {
                ...orderObj,
                id: orderObj._id.toString(),
                totalItems: Array.isArray(orderObj.items) ? orderObj.items.length : 0,
                totalAmount: orderObj.total,
                fees: {
                    platformFee: orderObj.platformFee || 0,
                    deliveryFee: orderObj.shipping || 0
                },
                // Keep original fields for backward compatibility
                subtotal: orderObj.subtotal,
                address: orderObj.deliveryAddress
            };
        });

        return res.status(200).json({
            success: true,
            data: transformedOrders,
            pagination: {
                page: Number(page),
                limit: Number(limit),
                total,
                pages: Math.ceil(total / Number(limit)),
            },
        });
    } catch (error: any) {
        return res.status(500).json({
            success: false,
            message: "Error fetching orders",
            error: error.message,
        });
    }
};

// Get single order details
export const getOrderById = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const userId = req.user!.userId;

        // Find order and ensure it belongs to the user
        const order = await Order.findOne({ _id: id, customer: userId })
            .populate({
                path: 'items',
                populate: [
                    { path: 'product', select: 'productName mainImage pack manufacturer price' },
                    { path: 'seller', select: 'storeName city phone fssaiLicNo' }
                ]
            })
            .populate('deliveryBoy', 'name mobile profileImage vehicleNumber');

        if (!order) {
            return res.status(404).json({
                success: false,
                message: "Order not found",
            });
        }

        // Transform order to match frontend Order type
        const orderObj = order.toObject();
        const transformedOrder = {
            ...orderObj,
            id: orderObj._id.toString(),
            totalItems: Array.isArray(orderObj.items) ? orderObj.items.length : 0,
            totalAmount: orderObj.total,
            fees: {
                platformFee: orderObj.platformFee || 0,
                deliveryFee: orderObj.shipping || 0
            },
            // Keep original fields for backward compatibility
            subtotal: orderObj.subtotal,
            address: orderObj.deliveryAddress,
            // Include invoice enabled flag
            invoiceEnabled: orderObj.invoiceEnabled || false,
            // Assigned delivery partner (shown with the delivery OTP)
            deliveryPartner: orderObj.deliveryBoy && typeof orderObj.deliveryBoy === 'object'
                ? {
                    name: (orderObj.deliveryBoy as any).name,
                    phone: (orderObj.deliveryBoy as any).mobile,
                    profileImage: (orderObj.deliveryBoy as any).profileImage,
                    vehicleNumber: (orderObj.deliveryBoy as any).vehicleNumber,
                }
                : undefined,
            deliveryBoy: orderObj.deliveryBoy && typeof orderObj.deliveryBoy === 'object'
                ? (orderObj.deliveryBoy as any)._id
                : orderObj.deliveryBoy
        };

        return res.status(200).json({
            success: true,
            data: transformedOrder,
        });
    } catch (error: any) {
        return res.status(500).json({
            success: false,
            message: "Error fetching order detail",
            error: error.message,
        });
    }
};

/**
 * Refresh Delivery OTP
 */
export const refreshDeliveryOtp = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const userId = req.user!.userId;

        const order = await Order.findOne({ _id: id, customer: userId });
        if (!order) {
            return res.status(404).json({ success: false, message: "Order not found" });
        }

        if (['Delivered', 'Cancelled', 'Rejected', 'Returned'].includes(order.status)) {
            return res.status(400).json({ success: false, message: `Order is already ${order.status}` });
        }
        // A delivery OTP is only issued once the rider has the package
        if (!['Picked up', 'Shipped', 'Out for Delivery'].includes(order.status)) {
            return res.status(400).json({ success: false, message: "Your delivery code will be ready once the delivery partner has collected your order." });
        }

        // Generate and send new OTP
        const result = await generateDeliveryOtp(id, order.customerPhone);

        // Fetch updated order to get newly saved random 6-digit OTP
        const updatedOrder = await Order.findById(id);

        // Emit socket event (customer room)
        const io = (req.app as any).get("io");
        if (io && updatedOrder) {
            io.to(`order-${id}`).emit('delivery-otp-refreshed', {
                orderId: id,
                deliveryOtp: updatedOrder.deliveryOtp,
                expiresAt: updatedOrder.deliveryOtpExpiresAt
            });
        }

        return res.status(200).json(result);
    } catch (error: any) {
        console.error('Error refreshing delivery OTP:', error);
        return res.status(500).json({
            success: false,
            message: "Failed to refresh delivery OTP",
            error: error.message
        });
    }
};

// Cancel Order
export const cancelOrder = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const { reason } = req.body;
        const userId = req.user!.userId;

        if (!reason) {
            return res.status(400).json({ success: false, message: "Cancellation reason is required" });
        }

        const order: any = await cancelOrderAndRestoreStock(id, {
            reason,
            cancelledBy: userId,
            filter: { customer: userId },
            // Once the delivery partner has the items the order can no longer be cancelled
            notCancellableFrom: ['Picked up', 'Shipped', 'Out for Delivery'],
        });

        try {
            const io = (req.app as any).get("io") || getSocketIO();
            if (io) {
                await notifySellersOfOrderUpdate(io, order, 'ORDER_CANCELLED');
                io.to(`order-${id}`).emit('order-status-updated', { orderId: id, status: 'Cancelled' });
                io.to(`order-${id}`).emit('orderUpdated', { orderId: id, status: 'Cancelled', order });
                io.to("admin-notifications").emit("orderUpdated", { orderId: id, status: 'Cancelled', order });
                if (order.deliveryBoy) {
                    const dId = String((order.deliveryBoy as any)?._id || order.deliveryBoy);
                    io.to(`delivery-${dId}`).emit('order-cancelled', { orderId: id, orderNumber: order.orderNumber });
                    io.to(`delivery-${dId}`).emit('order-status-updated', { orderId: id, status: 'Cancelled' });
                }
            }
        } catch (err) {
            console.error("Notification error:", err);
        }
        await notifyOrderStatus(id, 'Cancelled');

        return res.status(200).json({
            success: true,
            message: "Order cancelled successfully",
            data: {
                id: order._id,
                status: order.status,
                cancelledAt: order.cancelledAt
            }
        });
    } catch (error: any) {
        return sendOrderError(res, error, "Failed to cancel order.");
    }
};

// Update Order Notes (Instructions/Special Requests)
export const updateOrderNotes = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const { deliveryInstructions, specialRequests } = req.body;
        const userId = req.user!.userId;

        const order = await Order.findOne({ _id: id, customer: userId });

        if (!order) {
            return res.status(404).json({ success: false, message: "Order not found" });
        }

        if (['Delivered', 'Cancelled', 'Returned'].includes(order.status)) {
            return res.status(400).json({
                success: false,
                message: `Cannot update notes for ${order.status} order`
            });
        }

        if (deliveryInstructions !== undefined) order.deliveryInstructions = deliveryInstructions;
        if (specialRequests !== undefined) order.specialRequests = specialRequests;

        await order.save();

        return res.status(200).json({
            success: true,
            message: "Order notes updated",
            data: {
                deliveryInstructions: order.deliveryInstructions,
                specialRequests: order.specialRequests
            }
        });
    } catch (error: any) {
         console.error('Error updating order notes:', error);
        return res.status(500).json({
            success: false,
            message: "Failed to update order notes",
            error: error.message
        });
    }
};

/**
 * Initiate Online Order (Razorpay/Cashfree)
 * Creates the order in "Pending" (awaiting payment) with stock reserved, then opens a gateway order.
 * Unpaid orders are released automatically after ONLINE_PAYMENT_WINDOW_MINUTES.
 */
export const initiateOnlineOrder = async (req: Request, res: Response) => {
    let order: any;
    let customer: any;

    // Don't reserve stock for a gateway this server can't charge through (missing API keys)
    const wanted = String(req.body?.paymentMethod || "").toLowerCase();
    const gateways = getAvailableGateways();
    if ((wanted === "cashfree" && !gateways.cashfree) || (wanted === "razorpay" && !gateways.razorpay)) {
        console.error(`Payment gateway "${req.body?.paymentMethod}" is not configured: set its API keys in backend .env`);
        return res.status(503).json({
            success: false,
            message: `${wanted === "cashfree" ? "Cashfree" : "Online payment"} is not available right now. Please choose another payment method.`,
        });
    }

    try {
        ({ order, customer } = await runInTransaction((session) =>
            placeOrder({ userId: req.user!.userId, body: req.body, online: true }, session)
        ));
    } catch (error: any) {
        return sendOrderError(res, error, "Failed to initiate order.");
    }

    const orderId = String(order._id);
    try {
        if (order.paymentMethod === 'Razorpay') {
            const razorpayOrder = await createRazorpayOrder(order.total, order.orderNumber, orderId);
            await Order.updateOne({ _id: order._id }, { $set: { gatewayOrderId: razorpayOrder.id } });

            return res.status(200).json({
                success: true,
                data: {
                    gateway: 'Razorpay',
                    orderId: order._id,
                    razorpayOrderId: razorpayOrder.id,
                    amount: order.total,
                    key: process.env.RAZORPAY_KEY_ID,
                    customer: { name: customer.name, email: customer.email, contact: customer.phone }
                }
            });
        }

        const cashfreeOrder = await createCashfreeOrder({
            amount: order.total,
            orderId,
            customerId: String(customer._id),
            email: customer.email,
            phone: customer.phone,
        });
        await Order.updateOne({ _id: order._id }, { $set: { gatewayOrderId: cashfreeOrder.cfOrderId } });

        return res.status(200).json({
            success: true,
            data: {
                gateway: 'Cashfree',
                orderId: order._id,
                paymentSessionId: cashfreeOrder.paymentSessionId,
                amount: order.total,
                isSandbox: process.env.CASHFREE_MODE !== 'production'
            }
        });
    } catch (gatewayError: any) {
        console.error("Payment gateway error:", gatewayError?.response?.data || gatewayError?.message);
        // Release the reserved stock — the customer never reached the payment page
        await cancelOrderAndRestoreStock(orderId, { reason: "Payment gateway error" }).catch((e) =>
            console.error("Failed to release order after gateway error:", e)
        );
        return res.status(502).json({ success: false, message: "Could not start the payment. Please try again." });
    }
};

/**
 * Verify Online Payment
 * Razorpay: checks the checkout signature. Cashfree: asks Cashfree for the order status.
 * Only then is the order marked Paid and sent to sellers/delivery partners.
 */
export const verifyOnlinePayment = async (req: Request, res: Response) => {
    try {
        const { orderId, paymentId, razorpayOrderId, razorpaySignature } = req.body;
        const userId = req.user!.userId;

        if (!orderId || !mongoose.isValidObjectId(orderId)) {
            return res.status(400).json({ success: false, message: "Order ID is required" });
        }
        const order: any = await Order.findOne({ _id: orderId, customer: userId });
        if (!order) return res.status(404).json({ success: false, message: "Order not found" });

        if (order.paymentStatus === "Paid") {
            return res.status(200).json({ success: true, message: "Payment already verified", data: order });
        }
        if (!order.gatewayOrderId) {
            return res.status(400).json({ success: false, message: "No payment was started for this order" });
        }

        let verifiedPaymentId: string | null = null;
        if (order.paymentGateway === 'Razorpay' || order.paymentMethod === 'Razorpay' || razorpaySignature) {
            if (razorpayOrderId === order.gatewayOrderId && isValidRazorpaySignature(order.gatewayOrderId, paymentId, razorpaySignature)) {
                verifiedPaymentId = paymentId;
            }
        } else if (order.paymentGateway === 'Cashfree' || order.paymentMethod === 'Cashfree') {
            verifiedPaymentId = await getCashfreePaidReference(order.gatewayOrderId, order.total);
        }

        if (!verifiedPaymentId) {
            return res.status(400).json({ success: false, message: "Payment could not be verified. If money was deducted it will be refunded." });
        }

        const { order: paidOrder, alreadyConfirmed } = await confirmOnlinePayment(String(order._id), verifiedPaymentId);
        if (!alreadyConfirmed && paidOrder.status === 'Received') await notifyNewOrder(req, paidOrder._id);

        const io = (req.app as any).get("io") || getSocketIO();
        if (io) {
            io.to(`order-${orderId}`).emit('order-payment-updated', {
                orderId,
                paymentStatus: 'Paid',
                paymentMethod: 'Online',
            });
            io.to(`order-${orderId}`).emit('orderUpdated', {
                orderId,
                status: paidOrder.status,
                order: paidOrder,
            });
            if (paidOrder.deliveryBoy) {
                io.to(`delivery-${paidOrder.deliveryBoy}`).emit('orderUpdated', {
                    orderId,
                    status: paidOrder.status,
                    order: paidOrder,
                });
            }
            io.to("admin-notifications").emit("orderUpdated", { orderId, status: paidOrder.status, order: paidOrder });
            notifySellersOfOrderUpdate(io, paidOrder, 'STATUS_UPDATE');
        }

        return res.status(200).json({ success: true, message: "Payment verified", data: paidOrder });
    } catch (error: any) {
        return sendOrderError(res, error, "Verification failed.");
    }
};

/**
 * Abandon an unpaid online order (payment popup closed or failed) and release its stock.
 */
export const abandonOnlinePayment = async (req: Request, res: Response) => {
    try {
        const order: any = await cancelOrderAndRestoreStock(req.params.id, {
            reason: req.body?.reason || "Payment not completed",
            cancelledBy: req.user!.userId,
            filter: { customer: req.user!.userId, status: "Pending", paymentStatus: { $ne: "Paid" } },
        });
        return res.status(200).json({ success: true, message: "Order released", data: { id: order._id, status: order.status } });
    } catch (error: any) {
        return sendOrderError(res, error, "Failed to release order.");
    }
};

/**
 * Retry / Resume online payment for an existing unpaid pending order
 */
export const retryOrderPayment = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const userId = req.user!.userId;

        if (!id || !mongoose.isValidObjectId(id)) {
            return res.status(400).json({ success: false, message: "Invalid order ID" });
        }

        // Lookup order by ID and verify customer ownership (supporting ObjectId & string comparison)
        const order: any = await Order.findById(id);
        if (!order) {
            return res.status(404).json({ success: false, message: "Order not found" });
        }

        if (String(order.customer) !== String(userId)) {
            return res.status(403).json({ success: false, message: "You are not authorized to pay for this order" });
        }

        if (order.paymentStatus === "Paid" || order.paymentStatus === "COMPLETED" || order.paymentStatus === "Success") {
            return res.status(200).json({ success: true, message: "Order is already paid", alreadyPaid: true });
        }

        if (order.status === "Cancelled" || order.status === "Rejected") {
            return res.status(400).json({ success: false, message: `Cannot pay for a ${order.status.toLowerCase()} order` });
        }

        const orderAmount = Number(order.total ?? order.totalAmount ?? 0);
        if (orderAmount <= 0) {
            return res.status(400).json({ success: false, message: "Order has invalid amount" });
        }

        const customer = await Customer.findById(userId).select('name email phone');
        const orderId = String(order._id);

        const hasRazorpay = !!(process.env.RAZORPAY_KEY_ID || "").trim() && !!(process.env.RAZORPAY_KEY_SECRET || "").trim();
        const hasCashfree = !!process.env.CASHFREE_APP_ID && !!process.env.CASHFREE_SECRET_KEY;

        // Prefer Razorpay if configured; use Cashfree only if explicitly configured
        const gateway = hasRazorpay ? 'Razorpay' : (hasCashfree ? 'Cashfree' : 'Razorpay');

        if (gateway === 'Razorpay') {
            const receipt = String(order.orderNumber || orderId).slice(0, 40);
            const razorpayOrder = await createRazorpayOrder(orderAmount, receipt, orderId);
            await Order.updateOne({ _id: order._id }, { $set: { gatewayOrderId: razorpayOrder.id, paymentGateway: 'Razorpay' } });

            return res.status(200).json({
                success: true,
                data: {
                    gateway: 'Razorpay',
                    orderId: order._id,
                    razorpayOrderId: razorpayOrder.id,
                    amount: orderAmount,
                    key: (process.env.RAZORPAY_KEY_ID || '').trim(),
                    customer: {
                        name: customer?.name || order.customerName || "",
                        email: customer?.email || order.customerEmail || "",
                        contact: customer?.phone || order.customerPhone || ""
                    }
                }
            });
        }

        if (gateway === 'Cashfree') {
            const cashfreeOrder = await createCashfreeOrder({
                amount: orderAmount,
                orderId,
                customerId: String(userId),
                email: customer?.email || order.customerEmail || "",
                phone: customer?.phone || order.customerPhone || "",
            });
            await Order.updateOne({ _id: order._id }, { $set: { gatewayOrderId: cashfreeOrder.cfOrderId, paymentGateway: 'Cashfree' } });

            return res.status(200).json({
                success: true,
                data: {
                    gateway: 'Cashfree',
                    orderId: order._id,
                    paymentSessionId: cashfreeOrder.paymentSessionId,
                    amount: orderAmount,
                    isSandbox: process.env.CASHFREE_MODE !== 'production'
                }
            });
        }

        return res.status(503).json({
            success: false,
            message: "Online payment gateway is not configured"
        });
    } catch (error: any) {
        console.error("Error retrying order payment:", error);
        return res.status(500).json({
            success: false,
            message: error.message || "Failed to initiate payment for this order",
            error: error.message
        });
    }
};

/**
 * Switch an unpaid pending online order to Cash on Delivery (Pay to Delivery Partner)
 */
export const switchToCod = async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const userId = req.user!.userId;

        const order: any = await Order.findOne({ _id: id, customer: userId });
        if (!order) {
            return res.status(404).json({ success: false, message: "Order not found" });
        }

        if (order.paymentStatus === "Paid") {
            return res.status(400).json({ success: false, message: "Order is already paid" });
        }

        if (order.status === "Cancelled" || order.status === "Rejected") {
            return res.status(400).json({ success: false, message: `Cannot change payment method for a ${order.status.toLowerCase()} order` });
        }

        if (order.status !== "Pending") {
            return res.status(400).json({ success: false, message: "Only an order awaiting payment can be switched to Cash on Delivery" });
        }

        // Atomic: the payment-expiry sweeper or a late payment confirmation may be racing this request
        const switched: any = await Order.findOneAndUpdate(
            { _id: order._id, customer: userId, status: "Pending", paymentStatus: { $ne: "Paid" } },
            {
                $set: { status: "Received", paymentMethod: "Cash on Delivery", paymentStatus: "Pending" },
                $unset: { paymentExpiresAt: 1 },
            },
            { new: true }
        );
        if (!switched) {
            return res.status(409).json({ success: false, message: "This order can no longer be switched to Cash on Delivery" });
        }

        // Counted now, like any COD order (online orders are only counted once paid)
        await Customer.updateOne({ _id: switched.customer }, { $inc: { totalOrders: 1, totalSpent: switched.total } });
        clearOrderCache(String(switched._id));

        await notifyNewOrder(req, switched._id);

        return res.status(200).json({
            success: true,
            message: "Switched to Cash on Delivery successfully",
            data: switched
        });
    } catch (error: any) {
        console.error("Error switching to COD:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to switch to Cash on Delivery",
            error: error.message
        });
    }
};

const notifyReturnRequested = async (
    req: Request,
    info: {
        returnId: string; requestType: string; orderId: string; orderNumber: string; productName: string;
        quantity: number; reason: string; sellerId: string; customerName?: string;
    }
) => {
    const isReplacement = info.requestType === "Replacement";
    const title = isReplacement ? "New replacement request" : "New return request";
    const message = `${info.customerName || "A customer"} requested a ${isReplacement ? "replacement" : "return"} of ${info.quantity} × ${info.productName} (order #${info.orderNumber}). Reason: ${info.reason}`;
    try {
        await sendBroadcastNotification("Admin", title, message, {
            type: "Order",
            link: isReplacement ? "/admin/replace-requests" : "/admin/return-requests",
            actionLabel: "View request",
            priority: "High",
        });
    } catch (error) {
        console.error("Return request: admin notification failed", error);
    }
    try {
        const io = (req.app as any).get("io") || getSocketIO();
        if (io && info.sellerId) {
            io.to(`seller-${info.sellerId}`).emit("seller-notification", {
                type: "RETURN_REQUEST",
                requestType: info.requestType,
                returnId: info.returnId,
                orderId: info.orderId,
                orderNumber: info.orderNumber,
                message,
                items: [{ productName: info.productName, quantity: info.quantity }],
                timestamp: new Date(),
            });
        }
    } catch (error) {
        console.error("Return request: store notification failed", error);
    }
    // Bell + push in the seller app (the open seller app already shows its own alert)
    if (info.sellerId) {
        sendNotification("Seller", info.sellerId, title, message, {
            type: "Order",
            link: isReplacement ? "/seller/replace-requests" : "/seller/return-requests",
            actionLabel: "View request",
            priority: "High",
            pushType: "RETURN_REQUEST",
            silentInApp: true,
            dedupeKey: `return:${info.returnId}:requested:seller`,
        }).catch((error) => console.error("Return request: store push failed", error));
    }
};

/**
 * Request Return or Replacement
 */
export const requestReturnOrReplace = async (req: Request, res: Response) => {
    try {
        const { orderId, orderItemId, requestType, reason, description, images, quantity } = req.body;
        const userId = req.user!.userId;

        // Validation
        if (!orderId || !orderItemId || !requestType || !reason) {
            return res.status(400).json({
                success: false,
                message: "Missing required fields: orderId, orderItemId, requestType, reason"
            });
        }

        if (requestType === "Replacement" && (!images || images.length === 0)) {
            return res.status(400).json({
                success: false,
                message: "Issue image is mandatory for replacement request"
            });
        }

        const order = await Order.findOne({ _id: orderId, customer: userId });
        if (!order) {
            return res.status(404).json({ success: false, message: "Order not found" });
        }

        // Validate that order is delivered (standard policy)
        if (order.status !== "Delivered") {
            return res.status(400).json({
                success: false,
                message: "Requests can only be raised for delivered orders"
            });
        }

        // The return window is a setting, not a number in the code, so it can be changed from admin
        const settings: any = await AppSettings.findOne().lean();
        const windowDays = Number(settings?.returnWindowDays);
        const returnWindowDays = Number.isFinite(windowDays) && windowDays >= 0 ? windowDays : 7;
        const deliveredAt = order.deliveredAt ? new Date(order.deliveredAt) : null;
        if (returnWindowDays > 0 && deliveredAt) {
            const daysSince = (Date.now() - deliveredAt.getTime()) / (24 * 60 * 60 * 1000);
            if (daysSince > returnWindowDays) {
                return res.status(400).json({
                    success: false,
                    message: `Requests can only be raised within ${returnWindowDays} days of delivery`
                });
            }
        }

        const orderItem = await OrderItem.findOne({ _id: orderItemId, order: orderId });
        if (!orderItem) {
            return res.status(404).json({ success: false, message: "Order item not found" });
        }

        // Sellers can mark a product non-returnable; that flag was never being honoured
        const product: any = await Product.findById(orderItem.product).select("isReturnable productName").lean();
        if (product && product.isReturnable === false) {
            return res.status(400).json({
                success: false,
                message: `${product.productName || "This item"} is not eligible for return or replacement`
            });
        }

        const requestedQuantity = Number(quantity) || orderItem.quantity;
        if (requestedQuantity > orderItem.quantity) {
             return res.status(400).json({ success: false, message: "Quantity exceeds ordered quantity" });
        }

        // Check if a request already exists for this item
        const existingRequest = await Return.findOne({ orderItem: orderItemId, status: { $ne: "Rejected" } });
        if (existingRequest) {
            return res.status(400).json({
                success: false,
                message: `A ${existingRequest.requestType} request already exists for this item`
            });
        }

        // Create return/replacement request
        const returnRequest = new Return({
            order: orderId,
            orderItem: orderItemId,
            customer: userId,
            requestType,
            reason,
            description,
            // Up to 5 uploaded photos (https links from the upload endpoint)
            images: (Array.isArray(images) ? images : [])
                .filter((u: unknown) => typeof u === "string" && /^https:\/\//.test(u))
                .slice(0, 5),
            quantity: requestedQuantity,
            status: "Pending"
        });

        await returnRequest.save();

        // Tell the admin panel and the store straight away. Requests used to be saved silently, so
        // nobody knew one had come in unless they happened to open (and reload) the requests list.
        void notifyReturnRequested(req, {
            returnId: String(returnRequest._id),
            requestType,
            orderId: String(order._id),
            orderNumber: order.orderNumber,
            productName: orderItem.productName,
            quantity: requestedQuantity,
            reason,
            sellerId: orderItem.seller ? String(orderItem.seller) : "",
            customerName: order.customerName,
        });

        return res.status(201).json({
            success: true,
            message: `${requestType} request raised successfully`,
            data: returnRequest
        });

    } catch (error: any) {
        console.error("Error requesting return/replace:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to raise request",
            error: error.message
        });
    }
};


/**
 * POST /customer/orders/quote — what the checkout screen must show.
 * The cart priced by the same code that charges the order, so the total shown is the total taken.
 */
export const getOrderQuote = async (req: Request, res: Response) => {
  try {
    return res.status(200).json({ success: true, data: await quoteOrder(req.user!.userId, req.body) });
  } catch (error: any) {
    if (error instanceof OrderPlacementError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    console.error("Order quote failed:", error);
    return res.status(500).json({ success: false, message: "Could not work out the total" });
  }
};

/**
 * GET /customer/orders/:id/returns — the customer's return / replacement requests for one order,
 * with where each one is, who is coming, and the pickup code to give that rider.
 */
export const getOrderReturnRequests = async (req: Request, res: Response) => {
    try {
        const userId = req.user!.userId;
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) return res.status(400).json({ success: false, message: "Invalid order id" });

        const returns: any[] = await Return.find({ order: id, customer: userId })
            .populate("orderItem", "productName productImage")
            .populate("assignedRider", "name mobile")
            .sort({ createdAt: -1 })
            .lean();

        const assignments: any[] = returns.length
            ? await DeliveryAssignment.find({ returnRequest: { $in: returns.map((r) => r._id) } })
                .select("returnRequest status")
                .lean()
            : [];
        const riderStatus = new Map(assignments.map((a) => [String(a.returnRequest), a.status]));

        const data = returns.map((r) => {
            const taskStatus = riderStatus.get(String(r._id)) || null;
            // The pickup code only matters until the item is collected
            const awaitingPickup = ["Approved", "Processing"].includes(r.status);
            const riderAccepted = taskStatus === "Accepted" || taskStatus === "Picked Up" || taskStatus === "Delivered";
            return {
                id: String(r._id),
                orderItemId: String(r.orderItem?._id || r.orderItem),
                requestType: r.requestType,
                status: r.status,
                productName: r.orderItem?.productName || "Item",
                productImage: r.orderItem?.productImage,
                quantity: r.quantity,
                reason: r.reason,
                description: r.description,
                images: r.images || [],
                rejectionReason: r.rejectionReason,
                refundAmount: r.refundAmount,
                pickupOtp: awaitingPickup ? r.pickupOtp : undefined,
                riderTaskStatus: taskStatus,
                newItemCollected: !!r.newItemCollectedAt,
                rider: riderAccepted && r.assignedRider ? { name: r.assignedRider.name, phone: r.assignedRider.mobile } : null,
                createdAt: r.createdAt,
                processedAt: r.processedAt,
                pickupCompleted: r.pickupCompleted,
                settledAt: r.settledAt,
            };
        });
        return res.status(200).json({ success: true, data });
    } catch (error: any) {
        console.error("Error loading return requests:", error);
        return res.status(500).json({ success: false, message: "Failed to load return requests" });
    }
};
