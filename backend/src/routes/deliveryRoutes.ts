import { Router } from "express";
import * as deliveryDashboardController from "../modules/delivery/controllers/deliveryDashboardController";
import * as deliveryOrderController from "../modules/delivery/controllers/deliveryOrderController";
import * as deliveryEarningController from "../modules/delivery/controllers/deliveryEarningController";
import { getProfile } from "../modules/delivery/controllers/deliveryAuthController";

import * as deliveryProfileController from "../modules/delivery/controllers/deliveryProfileController";
import * as deliveryNotificationController from "../modules/delivery/controllers/deliveryNotificationController";
import * as deliveryWithdrawalController from "../modules/delivery/controllers/deliveryWithdrawalController";

const router = Router();

// Profile & Status
router.get("/profile", getProfile);
router.put("/profile", deliveryProfileController.updateProfile);
router.put("/status", deliveryProfileController.updateStatus);
router.put("/settings", deliveryProfileController.updateSettings);

// Notifications
router.get("/notifications", deliveryNotificationController.getNotifications);
router.put("/notifications/:id/read", deliveryNotificationController.markNotificationRead);

// Dashboard Stats
router.get("/dashboard/stats", deliveryDashboardController.getDashboardStats);

// Earnings withdrawals (paid out by the admin)
router.get("/withdrawals", deliveryWithdrawalController.getMyWithdrawals);
router.post("/withdrawals", deliveryWithdrawalController.createWithdrawal);

// Help & Support
router.get("/help", deliveryDashboardController.getHelpSupport);

// Orders
router.get("/orders/history", deliveryOrderController.getAllOrdersHistory);
router.get("/orders/today", deliveryOrderController.getTodayOrders);
router.get("/orders/pending", deliveryOrderController.getPendingOrders);
router.get("/orders/returns", deliveryOrderController.getReturnOrders);
router.get("/orders/:id", deliveryOrderController.getOrderDetails); // Specific order details
router.get("/orders/:id/seller-locations", deliveryOrderController.getSellerLocationsForOrder);
router.put("/orders/:id/status", deliveryOrderController.updateOrderStatus);
// Taking an offer and collecting from each store (HTTP, so they work without a socket connection)
router.post("/orders/:id/accept", deliveryOrderController.acceptOrderController);
router.post("/orders/:id/reject", deliveryOrderController.rejectOrderController);
router.post("/orders/:id/pickup", deliveryOrderController.verifyStorePickupController);
router.post("/orders/:id/send-delivery-otp", deliveryOrderController.sendDeliveryOtp);
router.post("/orders/:id/verify-delivery-otp", deliveryOrderController.verifyDeliveryOtpController);

// Return/Replacement Tasks
router.get("/return-tasks", deliveryOrderController.getReturnTasks);
router.put("/return-tasks/:id/status", deliveryOrderController.updateReturnTaskStatus);
router.post("/return-tasks/:id/reject", deliveryOrderController.rejectReturnTask);

// Earnings
router.get("/earnings", deliveryEarningController.getEarningsHistory);

export default router;
