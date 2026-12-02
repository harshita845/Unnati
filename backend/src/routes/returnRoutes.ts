import { Router } from "express";
import {
  getReturnRequests,
  getReturnRequestById,
  updateReturnStatus,
  setReturnCondition,
} from "../modules/seller/controllers/returnController";
import { authenticate, requireUserType, checkEnabled } from "../middleware/auth";

const router = Router();

// All routes require authentication and seller user type
router.use(authenticate);
router.use(requireUserType("Seller"));
router.use(checkEnabled);

// Get seller's return requests with filters
router.get("/", getReturnRequests);

// Get return request by ID
router.get("/:id", getReturnRequestById);

// Update return request status
router.patch("/:id/status", updateReturnStatus);

// The item came back: store marks it good (restock) or damaged, which reveals the handover code
router.patch("/:id/condition", setReturnCondition);

export default router;
