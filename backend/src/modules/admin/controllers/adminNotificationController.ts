import { Request, Response } from "express";
import { asyncHandler } from "../../../utils/asyncHandler";
import Notification from "../../../models/Notification";
import Customer from "../../../models/Customer";
import Seller from "../../../models/Seller";
import Delivery from "../../../models/Delivery";
import Admin from "../../../models/Admin";
import { AUDIENCES, pushToAudience, pushToUsers, toAudience } from "../../../services/pushService";

/**
 * Create a new notification and send real-time push
 */
export const createNotification = asyncHandler(
  async (req: Request, res: Response) => {
    const {
      recipientType,
      recipientId,
      title,
      message,
      type,
      link,
      actionLabel,
      priority,
      expiresAt,
    } = req.body;

    if (!recipientType || !title || !message) {
      return res.status(400).json({
        success: false,
        message: "Recipient type, title, and message are required",
      });
    }

    // 3. Save to Database
    const notification = await Notification.create({
      recipientType,
      recipientId,
      title,
      message,
      type: type || "Info",
      link,
      actionLabel,
      priority: priority || "Medium",
      expiresAt: expiresAt ? new Date(expiresAt) : undefined,
      createdBy: req.user?.userId,
      isRead: false,
    });

    // Push: each app gets its own copy, shown only in that app (a person who is both a seller and
    // a customer gets the seller copy in the seller app and the customer copy in the customer app)
    const pushMsg = { title, body: message, link, type: type || "Info", notificationId: String(notification._id) };
    const audience = toAudience(recipientType);
    let pushed = 0;
    if (recipientType === "All") {
      for (const a of AUDIENCES) pushed += (await pushToAudience(a, pushMsg)).sent;
    } else if (audience && recipientId) {
      pushed = (await pushToUsers(audience, [String(recipientId)], pushMsg)).sent;
    } else if (audience) {
      pushed = (await pushToAudience(audience, pushMsg)).sent;
    }
    if (pushed > 0) {
      notification.sentAt = new Date();
      await notification.save();
    }
    const fcmResult = { successCount: pushed };

    // 4. Emit Socket Notification for real-time UI updates
    const io = req.app.get('io');
    if (io) {
      const socketPayload = {
        _id: notification._id,
        title: notification.title,
        message: notification.message,
        type: notification.type,
        link: notification.link,
        createdAt: notification.createdAt,
        isRead: false
      };

      if (recipientType === 'All') {
        // Each app's own room (not every socket on the server)
        for (const room of ['admin-notifications', 'seller-notifications', 'delivery-notifications', 'customer-notifications']) {
          io.to(room).emit('new-notification', socketPayload);
        }
      } else if (recipientType === 'Admin') {
        io.to('admin-notifications').emit('new-notification', socketPayload);
      } else if (recipientType === 'Seller' && recipientId) {
        io.to(`seller-${recipientId}`).emit('new-notification', socketPayload);
      } else if (recipientType === 'Delivery' && recipientId) {
        io.to(`delivery-${recipientId}`).emit('new-notification', socketPayload);
      } else if (recipientType === 'Customer' && recipientId) {
        io.to(`customer-${recipientId}`).emit('new-notification', socketPayload);
      } else if (recipientType === 'Seller') {
        io.to('seller-notifications').emit('new-notification', socketPayload);
      } else if (recipientType === 'Delivery') {
        io.to('delivery-notifications').emit('new-notification', socketPayload);
      } else if (recipientType === 'Customer') {
        io.to('customer-notifications').emit('new-notification', socketPayload);
      }
    }

    return res.status(201).json({
      success: true,
      message: fcmResult.successCount > 0
        ? `Notification sent to ${fcmResult.successCount} devices and saved to DB`
        : "Notification saved to DB (No active devices found)",
      data: notification,
      fcmStats: { success: fcmResult.successCount }
    });
  }
);

/**
 * Get all notifications
 */
export const getNotifications = asyncHandler(
  async (req: Request, res: Response) => {
    const {
      page = 1,
      limit = 10,
      recipientType,
      recipientId,
      isRead,
      type,
      priority,
    } = req.query;

    const query: any = {};

    if (recipientType) query.recipientType = recipientType;
    if (recipientId) {
      query.recipientId = recipientId;
    } else if (req.user?.userType === "Admin" && req.user?.userId) {
      // Default to current admin's ID so broadcast notifications aren't duplicated across admins
      query.recipientId = req.user.userId;
    }
    if (isRead !== undefined) query.isRead = isRead === "true";
    if (type) query.type = type;
    if (priority) query.priority = priority;

    // Filter expired notifications
    query.$or = [
      { expiresAt: { $exists: false } },
      { expiresAt: null },
      { expiresAt: { $gte: new Date() } },
    ];

    const skip = (parseInt(page as string) - 1) * parseInt(limit as string);

    const [notifications, total] = await Promise.all([
      Notification.find(query)
        .populate("createdBy", "firstName lastName")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit as string)),
      Notification.countDocuments(query),
    ]);

    // Deduplicate by title + message + link in case broadcast notifications were replicated
    const seen = new Set<string>();
    const uniqueNotifications = notifications.filter((n) => {
      const key = `${n.title}::${n.message}::${n.link || ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    return res.status(200).json({
      success: true,
      message: "Notifications fetched successfully",
      data: uniqueNotifications,
      pagination: {
        page: parseInt(page as string),
        limit: parseInt(limit as string),
        total,
        pages: Math.ceil(total / parseInt(limit as string)),
      },
    });
  }
);

/**
 * Get notification by ID
 */
export const getNotificationById = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;

    const notification = await Notification.findById(id).populate(
      "createdBy",
      "firstName lastName"
    );

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: "Notification not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Notification fetched successfully",
      data: notification,
    });
  }
);

/**
 * Mark notification as read
 */
export const markAsRead = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;

  const notification = await Notification.findByIdAndUpdate(
    id,
    {
      isRead: true,
      readAt: new Date(),
    },
    { new: true }
  );

  if (!notification) {
    return res.status(404).json({
      success: false,
      message: "Notification not found",
    });
  }

  return res.status(200).json({
    success: true,
    message: "Notification marked as read",
    data: notification,
  });
});

/**
 * Update notification
 */
export const updateNotification = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;
    const updateData = req.body;

    const notification = await Notification.findByIdAndUpdate(id, updateData, {
      new: true,
      runValidators: true,
    });

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: "Notification not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Notification updated successfully",
      data: notification,
    });
  }
);

/**
 * Send notification (Push to users)
 * This is a placeholder for actual push notification logic (Firebase/Socket.io)
 * For now, just mark it as sent.
 */
export const sendNotification = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;

    const notification = await Notification.findById(id);

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: "Notification not found",
      });
    }

    const pushMsg = { title: notification.title, body: notification.message, link: notification.link, type: notification.type, notificationId: String(notification._id) };
    const audience = toAudience(notification.recipientType);
    if (notification.recipientType === "All") {
      for (const a of AUDIENCES) await pushToAudience(a, pushMsg);
    } else if (audience && notification.recipientId) {
      await pushToUsers(audience, [String(notification.recipientId)], pushMsg);
    } else if (audience) {
      await pushToAudience(audience, pushMsg);
    }

    notification.sentAt = new Date();
    await notification.save();

    return res.status(200).json({
      success: true,
      message: "Notification sent successfully",
      data: notification,
    });
  }
);

/**
 * Mark multiple notifications as read
 */
export const markMultipleAsRead = asyncHandler(
  async (req: Request, res: Response) => {
    const { notificationIds } = req.body;

    if (!Array.isArray(notificationIds) || notificationIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Notification IDs array is required",
      });
    }

    const result = await Notification.updateMany(
      { _id: { $in: notificationIds } },
      {
        isRead: true,
        readAt: new Date(),
      }
    );

    return res.status(200).json({
      success: true,
      message: `${result.modifiedCount} notifications marked as read`,
      data: {
        modified: result.modifiedCount,
      },
    });
  }
);

/**
 * Delete notification
 */
export const deleteNotification = asyncHandler(
  async (req: Request, res: Response) => {
    const { id } = req.params;

    const notification = await Notification.findByIdAndDelete(id);

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: "Notification not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Notification deleted successfully",
    });
  }
);
