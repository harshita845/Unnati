import { NextFunction, Request, Response } from 'express';
import Customer from '../../../models/Customer';
import Delivery from '../../../models/Delivery';
import Seller from '../../../models/Seller';
import Admin from '../../../models/Admin';
import { pushToTokens, pushToUsers, toAudience } from '../../../services/pushService';

export const saveFCMToken = async (req: Request, res: Response, next: NextFunction) => {
  console.log('📥 [BACKEND] Received saveFCMToken request');
  try {
    const { token, platform, userType } = req.body;
    const userId = req.user?.userId;
    const jwtUserType = req.user?.userType?.toLowerCase?.();
    const inferredUserType = (jwtUserType || userType || '').toLowerCase();

    console.log('📋 [BACKEND] Payload:', {
      token: token ? (token.substring(0, 10) + '...') : 'MISSING',
      platform,
      userType,
      inferredUserType,
      jwtUserType,
      userId,
    });

    if (!token || !userId) {
      console.error('❌ [BACKEND] Missing required fields:', { token: !!token, userId: !!userId });
      return res.status(400).json({ success: false, message: 'Missing required fields' });
    }

    // If userType is provided in body, it must match authenticated JWT userType
    if (userType && jwtUserType && userType.toLowerCase() !== jwtUserType) {
      return res.status(403).json({ success: false, message: 'userType mismatch with authenticated user' });
    }

    let Model: any;
    if (inferredUserType === 'customer') Model = Customer;
    else if (inferredUserType === 'delivery') Model = Delivery;
    else if (inferredUserType === 'seller') Model = Seller;
    else if (inferredUserType === 'admin') Model = Admin;
    else {
      console.error('❌ [BACKEND] Invalid user type:', inferredUserType);
      return res.status(400).json({ success: false, message: 'Invalid user type' });
    }

    const allowedPlatforms = ['web', 'app', 'android', 'ios', 'mobile'];
    if (platform && !allowedPlatforms.includes(String(platform).toLowerCase())) {
      return res.status(400).json({ success: false, message: 'Invalid platform' });
    }

    // Default to 'web' if not specified, or validate strictly if required
    // Mapping: 'web' -> fcmToken, others ('app', 'android', 'ios') -> fcmTokenMobile
    // 'mobile' is what the Flutter (APK) apps send
    const isMobile = ['app', 'android', 'ios', 'mobile'].includes(String(platform || '').toLowerCase());
    const updateField = isMobile ? { fcmTokenMobile: token } : { fcmToken: token };
    console.log(`💾 [BACKEND] Updating ${inferredUserType} (${userId}) with ${platform || 'web'} token`);

    const updatedUser = await Model.findByIdAndUpdate(userId, updateField, { new: true });

    if (!updatedUser) {
      console.error('❌ [BACKEND] User not found in database:', userId);
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // A device belongs to whoever is signed in to this app on it now: the previous account of the
    // same app (another customer / seller / rider who used this browser) must stop getting its pushes.
    const field = isMobile ? 'fcmTokenMobile' : 'fcmToken';
    await Model.updateMany({ _id: { $ne: userId }, [field]: token }, { $unset: { [field]: 1 } });

    console.log('✅ [BACKEND] FCM token saved successfully in DB');
    res.status(200).json({
      success: true,
      message: isMobile ? 'Mobile FCM token saved successfully' : 'FCM token saved successfully',
      data: { ownerType: inferredUserType, ownerId: String(userId), platform: isMobile ? 'mobile' : 'web' },
    });
  } catch (error) {
    console.error('🔥 [BACKEND] Error in saveFCMToken:', error);
    next(error);
  }
};

/**
 * Signing out of one app on a device: that account stops getting pushes on this device.
 * POST /notification/remove-token { token? }
 */
export const removeFCMToken = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.userId;
    const type = req.user?.userType?.toLowerCase?.();
    const Model: any = type === 'customer' ? Customer : type === 'delivery' ? Delivery : type === 'seller' ? Seller : type === 'admin' ? Admin : null;
    if (!userId || !Model) return res.status(400).json({ success: false, message: 'Invalid user' });
    const { token } = req.body || {};
    if (token) {
      // Only this device's token; the account's other device keeps working
      await Promise.all([
        Model.updateOne({ _id: userId, fcmToken: token }, { $unset: { fcmToken: 1 } }),
        Model.updateOne({ _id: userId, fcmTokenMobile: token }, { $unset: { fcmTokenMobile: 1 } }),
      ]);
    } else {
      await Model.updateOne({ _id: userId }, { $unset: { fcmToken: 1 } });
    }
    return res.status(200).json({ success: true, message: 'This device will no longer get notifications for this account' });
  } catch (error) {
    next(error);
  }
};

export const sendNotification = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { token, tokens, userIds, userType, title, body, data, imageUrl, platform } = req.body;

    if (!title || !body) {
      return res.status(400).json({ success: false, message: 'Title and Body are required' });
    }

    // 1. Direct Token Mode (Simplified API)
    if (token || (tokens && tokens.length > 0)) {
       const targetTokens: string[] = tokens || (Array.isArray(token) ? token : [token]);

       if (targetTokens.length === 0) {
          return res.status(400).json({ success: false, message: 'Token is required' });
       }

       console.log(`[FCM-DEBUG] 📨 Sending to direct tokens: ${targetTokens.length}`);
       // Which app the test push is for (shown only there); defaults to the customer app
       const result: any = await pushToTokens(toAudience(userType) || 'Customer', targetTokens, {
         title, body, link: data?.link, type: data?.type || 'Info', imageUrl,
       });
       console.log(`[FCM-DEBUG] ✅ Sent result:`, JSON.stringify(result));

       return res.status(200).json({
         success: true,
         message: 'Notification sent successfully',
         successCount: result?.sent,
         failureCount: result?.failed
       });
    }

    // 2. User Target Mode (Advanced API - Fallback)
    if (userIds && Array.isArray(userIds) && userType) {
        let Model: any;
        if (userType === 'customer') Model = Customer;
        else if (userType === 'delivery') Model = Delivery;
        else if (userType === 'seller') Model = Seller;
        else if (userType === 'admin') Model = Admin;
        else return res.status(400).json({ success: false, message: 'Invalid user type' });

        const result = await pushToUsers(toAudience(userType)!, userIds.map(String), {
          title, body, link: data?.link, type: data?.type || 'Info', imageUrl,
        });
        return res.status(200).json({
          success: true,
          message: `Notification sent to ${result.sent} device(s)`,
          successCount: result.sent,
          failureCount: result.failed
        });
    }

    // If neither mode is satisfied
    return res.status(400).json({ success: false, message: 'Invalid payload. Provide "token" OR "userIds" + "userType".' });

  } catch (error) {
    next(error);
  }
};
