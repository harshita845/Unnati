import { Router } from "express";
import {
  getSalesReport,
  getGSTSalesReport,
  deleteGSTSalesReportEntries,
  getPaymentReport,
  getSalesSummaryReport,
  getReturnExchangeReport,
  getStockSalesSummary,
  getDueSummaryReport
} from "../modules/seller/controllers/reportController";
import {
  listGSTReport,
  createGSTReportEntry,
  updateGSTReportEntry,
  deleteGSTReportEntry,
} from "../modules/seller/controllers/sellerGSTReportController";
import { authenticate, requireUserType, checkEnabled } from "../middleware/auth";
import { getStaffBills } from "../modules/pos/staffBillsController";
import { getSellerGstReturns } from "../modules/admin/controllers/adminGstReturnController";

const router = Router();

// All routes require authentication and seller user type
router.use(authenticate);
router.use(requireUserType("Seller"));
router.use(checkEnabled);
// Get seller's sales report
router.get("/sales", getSalesReport);
router.get("/gst-sales", getGSTSalesReport);
// GSTR-1 & GSTR-3B for this seller's own store (never another store's)
router.get("/gst-returns", getSellerGstReturns);
router.delete("/gst-sales", deleteGSTSalesReportEntries);
router.get("/payment", getPaymentReport);
router.get("/staff-bills", getStaffBills);
router.get("/sales-summary", getSalesSummaryReport);
router.get("/return-exchange", getReturnExchangeReport);
router.get("/stock-sales-summary", getStockSalesSummary);
router.get("/due-summary", getDueSummaryReport);

// Custom GST Report (Purchase GST Register) - manual register CRUD
router.get("/gst-register", listGSTReport);
router.post("/gst-register", createGSTReportEntry);
router.patch("/gst-register/:id", updateGSTReportEntry);
router.delete("/gst-register/:id", deleteGSTReportEntry);

export default router;
