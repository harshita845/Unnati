import express from 'express';
import { removeFCMToken, saveFCMToken, sendNotification } from '../controllers/fcmController';
import { authenticate, requireUserType } from '../../../middleware/auth';

const router = express.Router();

router.post('/save-token', authenticate, saveFCMToken);
router.post('/remove-token', authenticate, removeFCMToken);
// Sends a push to any device: admins only (it used to be open to anyone)
router.post('/send', authenticate, requireUserType('Admin' as any), sendNotification);

export default router;
