import DeliveryAssignment from "../../../models/DeliveryAssignment";
import { Request, Response } from "express";
import { asyncHandler } from "../../../utils/asyncHandler";
import Delivery from "../../../models/Delivery";
import Order from "../../../models/Order";
import AppSettings from "../../../models/AppSettings";
import { RIDER_ACTIVE_STATUSES, riderCanServeOrder, riderVisibleOrdersFilter } from "../../../services/orderFlowService";
import mongoose from "mongoose";
import { COD_PAYMENT_METHODS } from "../../../services/orderLifecycleService";

/**
 * Get Dashboard Stats
 * Returns: Daily Collection, Cash Balance, Pending Orders, All Orders, etc.
 */
export const getDashboardStats = asyncHandler(async (req: Request, res: Response) => {
    // Assuming user ID is attached to req.user by auth middleware
    const deliveryId = req.user?.userId;

    if (!deliveryId) {
        return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    // 1. Fetch Delivery Partner Details (for Cash Balance)
    const deliveryPartner = await Delivery.findById(deliveryId);
    if (!deliveryPartner) {
        return res.status(404).json({ success: false, message: "Delivery partner not found" });
    }

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);

    const activeReturnTasksCount = await DeliveryAssignment.countDocuments({
        deliveryBoy: deliveryId,
        assignmentType: { $in: ["Return", "Replacement"] },
        status: { $in: ["Assigned", "Accepted", "Picked Up", "In Transit"] }
    });

    // 2. Fetch Orders Assigned to this Partner
    // We need:
    // - Pending Orders (Ready for pickup, Out for delivery, Picked Up)
    // - Today's All Orders (Created today OR Delivered today?) -> "Today's All Order" usually means active + completed today
    // - Today's Delivered Orders (for Earnings & Collection)
    // - Return Orders

    const objectId = new mongoose.Types.ObjectId(deliveryId);

    // Aggregation to get counts in one go
    const stats = await Order.aggregate([
        {
            $match: {
                $or: [
                    { deliveryBoy: objectId },
                    { deliveryBoy: null },
                    { deliveryBoy: { $exists: false } }
                ]
            }
        },
        {
            $group: {
                _id: null,
                // Today's Pending: Active statuses received/created today
                pendingOrders: {
                    $sum: {
                        $cond: [
                            {
                                $and: [
                                    { $in: ["$status", RIDER_ACTIVE_STATUSES] },
                                    { $gte: ["$createdAt", todayStart] },
                                    { $lte: ["$createdAt", todayEnd] }
                                ]
                            },
                            1,
                            0
                        ]
                    }
                },
                // All Orders Today: Created today OR Updated today
                allOrdersToday: {
                    $sum: {
                        $cond: [{ $and: [{ $gte: ["$updatedAt", todayStart] }, { $lte: ["$updatedAt", todayEnd] }] }, 1, 0]
                    }
                },
                // Return Orders Today
                returnOrdersToday: {
                    $sum: {
                        $cond: [
                            {
                                $and: [
                                    { $in: ["$status", ["Returned", "Cancelled"]] },
                                    { $gte: ["$updatedAt", todayStart] },
                                    { $lte: ["$updatedAt", todayEnd] }
                                ]
                            }, 1, 0]
                    }
                },
                // Daily Collection: Cash collected from COD orders delivered TODAY
                dailyCollection: {
                    $sum: {
                        $cond: [
                            {
                                $and: [
                                    { $eq: ["$status", "Delivered"] },
                                    // Only orders this rider delivered: unassigned orders are matched above for the
                                    // pending counts, but their money and deliveries are not this rider's
                                    { $eq: ["$deliveryBoy", objectId] },
                                    // Cash orders only: delivery rewrites "COD" to "Cash on Delivery", so match every cash spelling
                                    { $in: ["$paymentMethod", COD_PAYMENT_METHODS] },
                                    { $gte: ["$deliveredAt", todayStart] },
                                    { $lte: ["$deliveredAt", todayEnd] }
                                ]
                            },
                            "$total",
                            0
                        ]
                    }
                },
                // Today's Earning: Commission earned today
                todayDeliveredCount: {
                    $sum: {
                        $cond: [
                            {
                                $and: [
                                    { $eq: ["$status", "Delivered"] },
                                    // Only orders this rider delivered: unassigned orders are matched above for the
                                    // pending counts, but their money and deliveries are not this rider's
                                    { $eq: ["$deliveryBoy", objectId] },
                                    { $gte: ["$deliveredAt", todayStart] },
                                    { $lte: ["$deliveredAt", todayEnd] }
                                ]
                            }, 1, 0
                        ]
                    }
                },
                // Total Completed Deliveries (Lifetime)
                totalDeliveredCount: {
                    $sum: {
                        $cond: [{ $and: [{ $eq: ["$status", "Delivered"] }, { $eq: ["$deliveryBoy", objectId] }] }, 1, 0]
                    }
                }
            }
        }
    ]);

    const result = stats[0] || {
        pendingOrders: 0,
        allOrdersToday: 0,
        returnOrdersToday: 0,
        dailyCollection: 0,
        todayDeliveredCount: 0,
        totalDeliveredCount: 0
    };

    // Calculate Earnings (Mock logic: 40 per delivery)
    const COMMISSION_PER_ORDER = 40;
    const todayEarning = result.todayDeliveredCount * COMMISSION_PER_ORDER;
    const totalEarning = result.totalDeliveredCount * COMMISSION_PER_ORDER;

    // Fetch list of Pending Orders for the "Today's Pending Order" section (only from today)
    // Same rule as the Pending list: unassigned orders this rider hasn't declined and can serve
    const pendingQuery: any = {
        $and: [
            riderVisibleOrdersFilter(deliveryId, { 'dispatch.rejectedDeliveryBoys': { $ne: new mongoose.Types.ObjectId(String(deliveryId)) } }),
            {
                $or: [
                    { createdAt: { $gte: todayStart, $lte: todayEnd } },
                    { updatedAt: { $gte: todayStart, $lte: todayEnd } }
                ]
            }
        ]
    };
    const pendingCandidates = await Order.find(pendingQuery)
        .select("orderNumber customerName deliveryAddress status total estimatedDeliveryDate createdAt deliveryBoy dispatch")
        .sort({ createdAt: -1 })
        .limit(30);
    const pendingOrdersList: any[] = [];
    for (const o of pendingCandidates) {
        if (pendingOrdersList.length >= 5) break;
        const wasOffered = ((o as any).dispatch?.notifiedDeliveryBoys || []).some((id: any) => String(id) === String(deliveryId));
        if (o.deliveryBoy || wasOffered || (await riderCanServeOrder(deliveryId, o._id))) pendingOrdersList.push(o);
    }

    // Format pending list for Frontend
    const formattedPendingList = pendingOrdersList.map(order => ({
        id: order._id,
        orderId: order.orderNumber,
        customerName: order.customerName,
        status: order.status,
        address: `${order.deliveryAddress?.address || ''}, ${order.deliveryAddress?.city || ''}`,
        totalAmount: order.total,
        estimatedDeliveryTime: order.estimatedDeliveryDate ? new Date(order.estimatedDeliveryDate).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'N/A'
    }));

    return res.status(200).json({
        success: true,
        data: {
            dailyCollection: result.dailyCollection,
            cashBalance: deliveryPartner.cashCollected,
            pendingOrders: result.pendingOrders,
            allOrders: result.allOrdersToday,
            returnOrders: activeReturnTasksCount,
            returnItems: 0,
            todayEarning: todayEarning,
            totalEarning: totalEarning,
            todayDeliveredCount: result.todayDeliveredCount,
            totalDeliveredCount: result.totalDeliveredCount,
            // Earnings not yet withdrawn (requested withdrawals are already taken off)
            availableBalance: Math.max(0, Number(deliveryPartner.balance) || 0),
            pendingOrdersList: formattedPendingList
        }
    });

});

/**
 * Get Help & Support Data
 */
export const getHelpSupport = asyncHandler(async (_req: Request, res: Response) => {
    const faqItems = [
        {
            question: 'How do I accept a new order?',
            answer: 'When you receive a new order notification, tap on it to view order details. Click "Accept Order" to confirm.',
        },
        {
            question: 'What should I do if I cannot deliver an order?',
            answer: 'Contact the customer first. If unable to reach them, mark the order as "Unable to Deliver" and contact support.',
        },
        {
            question: 'How are my earnings calculated?',
            answer: 'Each completed delivery adds to your earnings. Open Earnings to see the amount for every order.',
        },
        {
            question: 'How do I update my profile information?',
            answer: 'Go to Menu > Profile and tap "Edit Profile" to update your personal details, vehicle information, etc.',
        },
        {
            question: 'What if I have a complaint or issue?',
            answer: 'You can contact our support team through the Help & Support section.',
        },
        {
            question: 'What are the delivery timings?',
            answer: 'You can deliver orders between 8 AM and 10 PM. Peak hours are usually during lunch (12-3 PM) and dinner (7-10 PM).',
        }
    ];

    // The phone and email saved in the admin's Store Settings
    const settings = await AppSettings.findOne().select("contactPhone contactEmail").lean();
    const contactOptions = [
        { label: 'Call Support', value: settings?.contactPhone, icon: 'phone' },
        { label: 'Email Support', value: settings?.contactEmail, icon: 'email' },
    ].filter((option) => option.value);

    res.status(200).json({
        success: true,
        data: {
            faqs: faqItems,
            contact: contactOptions
        }
    });
});
