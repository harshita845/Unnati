import { Router } from "express";
import * as adminAuthController from "../modules/admin/controllers/adminAuthController";
import { adminLoginLimiter } from "../middleware/rateLimiter";

const router = Router();

// Admin login: email + password only
router.post("/login", adminLoginLimiter, adminAuthController.login);

export default router;
