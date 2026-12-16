import express from 'express';
import { removeFCMToken, saveFCMToken, sendNotification } from '../controllers/fcmController';
import { authenticate, requireUserType } from '../../../middleware/auth';

const router = express.Router();

router.post('/save-token', authenticate, saveFCMToken);
router.post('/remove-token', authenticate, removeFCMToken);
// Sends a push to any device: admins only (it used to be open to anyone)
router.post('/send', authenticate, requireUserType('Admin' as any), sendNotification);

// Same save call under the address the Flutter (APK) apps use: POST /fcm-tokens/mobile/save
export const fcmTokenAliasRouter = express.Router();
fcmTokenAliasRouter.post('/mobile/save', authenticate, (req, res, next) => {
  req.body = { ...(req.body || {}), platform: req.body?.platform || 'mobile' };
  return saveFCMToken(req, res, next);
});
fcmTokenAliasRouter.post('/web/save', authenticate, (req, res, next) => {
  req.body = { ...(req.body || {}), platform: 'web' };
  return saveFCMToken(req, res, next);
});
fcmTokenAliasRouter.post('/remove', authenticate, removeFCMToken);

export default router;
