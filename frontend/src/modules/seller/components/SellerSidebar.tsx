import { useLiveTick } from "../../../utils/liveData";
import { useState, useEffect, useRef } from "react";
import { getReturnRequests as getSellerReturnRequests } from "../../../services/api/returnService";
import { RETURN_REQUESTS_CHANGED_EVENT } from "../../../utils/requestEvents";
import { useNavigate, useLocation } from "react-router-dom";
import { canStaffAccessPath, getStaffSession } from "../../../utils/staffSession";
import { getModuleUserData } from "../../../utils/moduleAuth";

const SCAN_BILL_PATH = "/seller/pos/scan-bill";
import { isSellerModuleAllowed, SELLER_ACCESSIBILITY_UPDATED_EVENT } from "../../../constants/sellerModules";

interface SubMenuItem {
  label: string;
  path: string;
  icon: JSX.Element;
  hasSubmenu?: boolean;
  submenuItems?: SubMenuItem[];
}

interface MenuItem {
  label: string;
  path: string;
  hasSubmenu?: boolean;
  submenuItems?: SubMenuItem[];
  icon?: JSX.Element;
}

interface SellerSidebarProps {
  onClose?: () => void;
}

const menuItems: MenuItem[] = [
  { label: "Dashboard", path: "/seller" },
  {
    label: "Orders",
    path: "/seller/orders",
    hasSubmenu: true,
    submenuItems: [
      {
        label: "All",
        path: "/seller/orders/all",
        icon: (
           <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>
        ),
      },
      {
        label: "Pending",
        path: "/seller/orders/pending",
        icon: (
           <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
        ),
      },
      {
        label: "Received",
        path: "/seller/orders/received",
        icon: (
           <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
        ),
      },
      {
        label: "Processed",
        path: "/seller/orders/processed",
        icon: (
           <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
        ),
      },
      {
        label: "Shipped",
        path: "/seller/orders/shipped",
        icon: (
           <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>
        ),
      },
      {
        label: "Out For Delivery",
        path: "/seller/orders/out-for-delivery",
        icon: (
           <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
        ),
      },
       {
        label: "Delivered",
        path: "/seller/orders/delivered",
        icon: (
           <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
        ),
      },
       {
        label: "Cancelled",
        path: "/seller/orders/cancelled",
        icon: (
           <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
        ),
      },
    ],
  },
  {
    label: "Requests",
    path: "/seller/requests",
    hasSubmenu: true,
    submenuItems: [
      {
        label: "Return Requests",
        path: "/seller/return-requests",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 14L4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>
        ),
      },
      {
        label: "Replace Requests",
        path: "/seller/replace-requests",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
        ),
      },
    ],
  },
  {
    label: "POS System",
    path: "/seller/pos",
    hasSubmenu: true,
    submenuItems: [
      {
        label: "POS Orders",
        path: "/seller/pos/orders",
        icon: (
           <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>
        ),
      },
      {
        // Premium plans only: removed below unless the seller's plan includes it
        label: "Scan Bill",
        path: SCAN_BILL_PATH,
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"></path><path d="M17 3h2a2 2 0 0 1 2 2v2"></path><path d="M21 17v2a2 2 0 0 1-2 2h-2"></path><path d="M7 21H5a2 2 0 0 1-2-2v-2"></path><line x1="7" y1="12" x2="17" y2="12"></line></svg>
        ),
      },
      {
        label: "POS Report",
        path: "/seller/pos/report",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="20" x2="12" y2="10"></line><line x1="18" y1="20" x2="18" y2="4"></line><line x1="6" y1="20" x2="6" y2="16"></line></svg>
        ),
      },
      {
        label: "Purchase Report",
        path: "/seller/purchase/report",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
        ),
      },
      {
        label: "POS Quotations",
        path: "/seller/pos/quotations",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><path d="M16 13H8"></path><path d="M16 17H8"></path><path d="M10 9H9"></path></svg>
        ),
      },
      {
        label: "Supplier Ledger",
        path: "/seller/pos/suppliers",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>
        ),
      },
    ],
  },
  // Staff is switched off in the seller app for now
  // {
    // label: "Manage Staff",
    // path: "/seller/manage-staff",
    // icon: (
      // <svg
        // width="18"
        // height="18"
        // viewBox="0 0 24 24"
        // fill="none"
        // stroke="currentColor"
        // strokeWidth="2"
        // strokeLinecap="round"
        // strokeLinejoin="round">
        // <path d="M17 21V19C17 17.9391 16.5786 16.9217 15.8284 16.1716C15.0783 15.4214 14.0609 15 13 15H5C3.93913 15 2.92172 15.4214 2.17157 16.1716C1.42143 16.9217 1 17.9391 1 19V21"></path>
        // <circle cx="9" cy="7" r="4"></circle>
        // <path d="M23 21V19C22.9993 18.1137 22.7044 17.2528 22.1614 16.5523C21.6184 15.8519 20.8581 15.3516 20 15.13"></path>
        // <path d="M16 3.13C16.8604 3.35031 17.623 3.85071 18.1676 4.55232C18.7122 5.25392 19.0078 6.11683 19.0078 7.005C19.0078 7.89318 18.7122 8.75608 18.1676 9.45769C17.623 10.1593 16.8604 10.6597 16 10.88"></path>
      // </svg>
    // ),
  // },
  // {
    // label: "Staff Bill Report",
    // path: "/seller/staff-bill-report",
    // icon: (
      // <svg
        // width="18"
        // height="18"
        // viewBox="0 0 24 24"
        // fill="none"
        // stroke="currentColor"
        // strokeWidth="2"
        // strokeLinecap="round"
        // strokeLinejoin="round">
        // <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
        // <polyline points="14 2 14 8 20 8"></polyline>
        // <line x1="8" y1="13" x2="16" y2="13"></line>
        // <line x1="8" y1="17" x2="13" y2="17"></line>
      // </svg>
    // ),
  // },
  { label: "Category", path: "/seller/category" },
  { label: "SubCategory", path: "/seller/subcategory" },
  {
    label: "Attribute Setup",
    path: "/seller/product/attribute-setup",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><path d="M12 18v-6"></path><path d="M8 15h8"></path></svg>
    ),
  },
  {
    label: "Variation Setup",
    path: "/seller/product/variation-setup",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><path d="M12 18v-6"></path><path d="M8 15h8"></path></svg>
    ),
  },
  {
    label: "Storage Location Setup",
    path: "/seller/product/storage-location",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
        <circle cx="12" cy="10" r="3"></circle>
      </svg>
    ),
  },
  {
    label: "Product",
    path: "/seller/product",
    hasSubmenu: true,
    submenuItems: [
      {
        label: "Add new Product",
        path: "/seller/product/add",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line><line x1="16" y1="12" x2="8" y2="12"></line><line x1="12" y1="16" x2="12" y2="8"></line></svg>
        ),
      },
      {
        label: "Taxes",
        path: "/seller/product/taxes",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><ellipse cx="12" cy="18" rx="4" ry="2"></ellipse><ellipse cx="12" cy="14" rx="3.5" ry="1.8"></ellipse><ellipse cx="12" cy="10" rx="3" ry="1.5"></ellipse><circle cx="9" cy="9" r="1" fill="currentColor"></circle><line x1="7" y1="7" x2="11" y2="11" strokeWidth="2"></line><circle cx="15" cy="11" r="1" fill="currentColor"></circle></svg>
        ),
      },
      {
        label: "Product List",
        path: "/seller/product/list",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><polyline points="9 12 11 14 15 10"></polyline><polyline points="9 16 11 18 15 14"></polyline></svg>
        ),
      },
      {
        label: "Stock Transfers",
        path: "/seller/product/stock-transfers",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 3l4 4-4 4"></path><path d="M3 7h18"></path><path d="M7 21l-4-4 4-4"></path><path d="M21 17H3"></path></svg>
        ),
      },
      {
        label: "Repacking",
        path: "/seller/product/repacking",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 8v13H3V8"></path><path d="M1 3h22v5H1z"></path><path d="M10 12h4"></path></svg>
        ),
      },
      {
        label: "Stock Management",
        path: "/seller/product/stock",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg>
        ),
      },
    ],
  },
  {
    label: "Reports",
    path: "/seller/reports",
    hasSubmenu: true,
    submenuItems: [
      {
        label: "Order Report",
        path: "/seller/reports/order",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
        ),
      },
      {
        label: "Invoice Report",
        path: "/seller/reports/invoice",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><path d="M12 18v-6"></path><path d="M8 15h8"></path></svg>
        ),
      },
      {
        label: "GST Sales Report",
        path: "/seller/reports/gst-sales",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="12" y1="18" x2="12" y2="12"></line><line x1="9" y1="15" x2="15" y2="15"></line></svg>
        ),
      },
      {
        label: "Custom GST Report",
        path: "/seller/reports/gst-register",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"></rect><path d="M3 10h18"></path><path d="M9 4v16"></path><path d="M15 14h3"></path><path d="M15 17h3"></path></svg>
        ),
      },
      {
        label: "GSTR-1 & GSTR-3B",
        path: "/seller/reports/gst-returns",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><path d="M9 15l2 2 4-4"></path></svg>
        ),
      },
      {
        label: "Payment Report",
        path: "/seller/reports/payment",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="4" width="22" height="16" rx="2" ry="2"></rect><line x1="1" y1="10" x2="23" y2="10"></line></svg>
        ),
      },
      {
        label: "Sales Reports",
        path: "/seller/reports/sales",
        hasSubmenu: true,
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>
        ),
        submenuItems: [
          {
            label: "Sales Summary",
            path: "/seller/reports/sales/summary",
            icon: (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
            )
          },
          {
            label: "Return and Exchange summary",
            path: "/seller/reports/sales/return-exchange",
            icon: (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
            )
          },
          {
            label: "Stock Sales Summary",
            path: "/seller/reports/sales/stock-sales",
            icon: (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
            )
          },
          {
            label: "Due Summary",
            path: "/seller/reports/sales/due-summary",
            icon: (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            )
          },
        ]
      },
      {
        label: "Product Inventory Reports",
        path: "/seller/inventory-reports",
        hasSubmenu: true,
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg>
        ),
        submenuItems: [
          {
            label: "Stock Summary",
            path: "/seller/inventory-reports/stock-summary",
            icon: (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg>
            ),
          },
          {
            label: "Stock Balance",
            path: "/seller/inventory-reports/stock-balance",
            icon: (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="1" x2="12" y2="23"></line><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path></svg>
            ),
          },
          {
            label: "Low Stock",
            path: "/seller/inventory-reports/low-stock",
            icon: (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>
            ),
          },
          {
            label: "Out of Stock",
            path: "/seller/inventory-reports/out-of-stock",
            icon: (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>
            ),
          },
          {
            label: "Loss Summary",
            path: "/seller/inventory-reports/loss-summary",
            icon: (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg>
            ),
          },
        ],
      },
    ],
  },
  { label: "Subscriptions", path: "/seller/subscriptions" },
  { label: "Support", path: "/seller/support" },
  {
    label: "Wallet",
    path: "/seller/wallet",
    hasSubmenu: true,
    submenuItems: [
      {
        label: "Wallet Transactions",
        path: "/seller/wallet/transactions",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="1" x2="12" y2="23"></line><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path></svg>
        ),
      },
      {
        label: "Withdrawal Requests",
        path: "/seller/wallet/withdrawals",
        icon: (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>
        ),
      },
    ],
  },
  {
    label: "Brand Settings",
    path: "/seller/account-settings?tab=branding",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7l9-4 9 4-9 4-9-4z"></path><path d="M3 17l9 4 9-4"></path><path d="M3 12l9 4 9-4"></path></svg>
    ),
  },
  {
    label: "Delivery Settings",
    path: "/seller/delivery-settings",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>
    ),
  },
  {
    label: "Payment List",
    path: "/seller/reports/payment",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="4" width="22" height="16" rx="2" ry="2"></rect><line x1="1" y1="10" x2="23" y2="10"></line></svg>
    ),
  },
  {
    label: "Other Configurations",
    path: "/seller/app-settings",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
    ),
  },
  {
    label: "Shiprocket Integration",
    path: "/seller/app-settings?tab=shiprocket",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3h18v4H3z"></path><path d="M8 21h8"></path><path d="M12 7v14"></path></svg>
    ),
  },
  {
    label: "SMS Gateway",
    path: "/seller/sms-gateway",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>
    ),
  },
  {
    label: "Product Settings",
    path: "/seller/product-display-settings",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
    ),
  },
  {
    label: "Bill Settings",
    path: "/seller/bill-settings",
    icon: (
       <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
    ),
  },
  {
    label: "Barcode Settings",
    path: "/seller/barcode-settings",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="2" height="16"></rect><rect x="7" y="4" width="1" height="16"></rect><rect x="11" y="4" width="2" height="16"></rect><rect x="15" y="4" width="1" height="16"></rect><rect x="19" y="4" width="2" height="16"></rect></svg>
    ),
  },
];

/** Pending return / replacement requests for this store, keyed by menu path (parent gets the sum) */
export function usePendingRequestCounts(): Record<string, number> {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const liveTick = useLiveTick(["returns"]);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [ret, rep]: any[] = await Promise.all([
          getSellerReturnRequests({ requestType: "Return", status: "Pending", page: 1, limit: 1 } as any),
          getSellerReturnRequests({ requestType: "Replacement", status: "Pending", page: 1, limit: 1 } as any),
        ]);
        if (cancelled) return;
        const r = Number(ret?.pagination?.total) || 0;
        const p = Number(rep?.pagination?.total) || 0;
        setCounts({ "/seller/return-requests": r, "/seller/replace-requests": p, "/seller/requests": r + p });
      } catch {
        // no access to requests, or offline: no badge
      }
    };
    void load();
    const timer = setInterval(load, 60_000);
    window.addEventListener(RETURN_REQUESTS_CHANGED_EVENT, load);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener(RETURN_REQUESTS_CHANGED_EVENT, load);
    };
  }, [liveTick]);
  return counts;
}

const PendingBadge = ({ count }: { count?: number }) =>
  count ? (
    <span
      className="ml-2 min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold text-white bg-red-500 inline-flex items-center justify-center"
      title={`${count} waiting for review`}
    >
      {count}
    </span>
  ) : null;

export default function SellerSidebar({ onClose }: SellerSidebarProps) {
  const pendingRequestCounts = usePendingRequestCounts();
  const navigate = useNavigate();
  const location = useLocation();
  const [expandedMenus, setExpandedMenus] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [, setAccessibilityTick] = useState(0);
  const staffSession = getStaffSession("seller");
  const isStaffMode = !!staffSession;

  useEffect(() => {
    const handleAccessibilityUpdate = () => {
      setAccessibilityTick((t) => t + 1);
    };
    window.addEventListener(SELLER_ACCESSIBILITY_UPDATED_EVENT, handleAccessibilityUpdate);
    window.addEventListener("storage", handleAccessibilityUpdate);
    return () => {
      window.removeEventListener(SELLER_ACCESSIBILITY_UPDATED_EVENT, handleAccessibilityUpdate);
      window.removeEventListener("storage", handleAccessibilityUpdate);
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const filterVisibleSubItems = (items: SubMenuItem[]): SubMenuItem[] => {
    if (!isStaffMode) return items;

    return items.reduce<SubMenuItem[]>((acc, item) => {
      const filteredNested = item.submenuItems
        ? filterVisibleSubItems(item.submenuItems)
        : undefined;
      const selfAllowed = canStaffAccessPath("seller", item.path, staffSession?.permissions);
      const hasVisibleNested = !!(filteredNested && filteredNested.length > 0);

      if (!selfAllowed && !hasVisibleNested) {
        return acc;
      }

       const nextHasSubmenu = !!filteredNested && filteredNested.length > 0;

      acc.push({
        ...item,
        hasSubmenu: nextHasSubmenu,
        submenuItems: nextHasSubmenu ? filteredNested : undefined,
      });
      return acc;
    }, []);
  };

  const user = getModuleUserData("seller");
  const accessibleModules = Array.isArray(user?.accessibleModules) ? user.accessibleModules : null;

  // Scan Bill shows only when the seller's plan includes it
  const planMenuItems = user?.scanBill?.enabled
    ? menuItems
    : menuItems.map((item) =>
        item.submenuItems ? { ...item, submenuItems: item.submenuItems.filter((sub) => sub.path !== SCAN_BILL_PATH) } : item
      );

  // Filter modules based on admin accessibility permissions for this seller
  const sellerAllowedMenuItems = accessibleModules !== null
    ? planMenuItems.filter((item) => isSellerModuleAllowed(item.label, accessibleModules))
    : planMenuItems;

  const visibleMenuItems = isStaffMode
    ? sellerAllowedMenuItems.reduce<MenuItem[]>((acc, item) => {
        const filteredSubmenu = item.submenuItems
          ? filterVisibleSubItems(item.submenuItems)
          : undefined;
        const selfAllowed = canStaffAccessPath("seller", item.path, staffSession?.permissions);
        const hasVisibleChildren = !!(filteredSubmenu && filteredSubmenu.length > 0);

        if (!selfAllowed && !hasVisibleChildren) {
          return acc;
        }

        const nextHasSubmenu = !!filteredSubmenu && filteredSubmenu.length > 0;

        acc.push({
          ...item,
          hasSubmenu: nextHasSubmenu,
          submenuItems: nextHasSubmenu ? filteredSubmenu : undefined,
        });
        return acc;
      }, [])
    : sellerAllowedMenuItems;

  // Filter menu items based on search query
  const query = searchQuery.trim().toLowerCase();

  const filterSubItemsBySearch = (items: SubMenuItem[]): SubMenuItem[] => {
    return items.reduce<SubMenuItem[]>((acc, sub) => {
      const subLabelMatches = sub.label.toLowerCase().includes(query);
      const filteredNested = sub.submenuItems
        ? filterSubItemsBySearch(sub.submenuItems)
        : undefined;
      const hasMatchingNested = !!(filteredNested && filteredNested.length > 0);

      if (subLabelMatches || hasMatchingNested) {
        acc.push({
          ...sub,
          submenuItems: hasMatchingNested ? filteredNested : sub.submenuItems,
        });
      }
      return acc;
    }, []);
  };

  const filteredMenuItems = query
    ? visibleMenuItems.reduce<MenuItem[]>((acc, item) => {
        const itemLabelMatches = item.label.toLowerCase().includes(query);
        const filteredSub = item.submenuItems
          ? filterSubItemsBySearch(item.submenuItems)
          : undefined;
        const hasMatchingSub = !!(filteredSub && filteredSub.length > 0);

        if (itemLabelMatches || hasMatchingSub) {
          acc.push({
            ...item,
            hasSubmenu: item.hasSubmenu,
            submenuItems: hasMatchingSub ? filteredSub : item.submenuItems,
          });
        }
        return acc;
      }, [])
    : visibleMenuItems;

  const isActive = (path: string) => {
    const [pathBase, pathQuery] = path.split("?");
    const currentPath = location.pathname;
    const currentSearch = location.search;

    if (path === "/seller") {
      return currentPath === "/seller" || currentPath === "/seller/";
    }

    // 1. If the menu item specifies query parameters (e.g. ?tab=branding, ?tab=store, ?tab=shiprocket)
    if (pathQuery) {
      if (currentPath !== pathBase) return false;
      const targetParams = new URLSearchParams(pathQuery);
      const currentParams = new URLSearchParams(currentSearch);

      // Default fallback for /seller/account-settings when no query param is in URL: defaults to branding
      if (pathBase === "/seller/account-settings" && pathQuery === "tab=branding") {
        const tab = currentParams.get("tab") || currentParams.get("section");
        if (!tab || tab === "branding" || tab === "profile" || tab === "bank") {
          return true;
        }
      }

      for (const [key, val] of targetParams.entries()) {
        if (currentParams.get(key) !== val) return false;
      }
      return true;
    }

    // 2. If the menu item has NO query parameters
    if (currentPath === pathBase) {
      if (currentSearch) {
        const currentParams = new URLSearchParams(currentSearch);
        const currentTab = currentParams.get("tab") || currentParams.get("section");
        if (currentTab) {
          if (pathBase === "/seller/account-settings" && (currentTab === "store" || currentTab === "delivery")) {
            return false;
          }
          if (pathBase === "/seller/app-settings" && currentTab === "shiprocket") {
            return false;
          }
        }
      }
      return true;
    }

    // 3. Prefix matching for nested sub-routes only (e.g. /seller/orders/all)
    return currentPath.startsWith(pathBase + "/");
  };

  const isSubmenuActive = (submenuItems?: SubMenuItem[]): boolean => {
    if (!submenuItems) return false;
    return submenuItems.some((item) => {
      if (item.submenuItems) {
        return isSubmenuActive(item.submenuItems);
      }
      return (
        location.pathname === item.path ||
        location.pathname.startsWith(item.path + "/")
      );
    });
  };

  const handleNavigation = (path: string) => {
    navigate(path);
    // Close sidebar on mobile after navigation
    if (onClose && window.innerWidth < 1024) {
      onClose();
    }
  };

  const toggleMenu = (path: string) => {
    setExpandedMenus((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(path)) {
        newSet.delete(path);
      } else {
        newSet.add(path);
      }
      return newSet;
    });
  };

  const isExpanded = (path: string) => {
    if (query) return true;
    return (
      expandedMenus.has(path) ||
      isSubmenuActive(
        visibleMenuItems.find((item) => item.path === path)?.submenuItems
      )
    );
  };

  return (
    <aside className="w-72 h-screen flex flex-col shadow-xl relative overflow-hidden bg-[#223129] premium-sidebar">
      {/* Decorative background element for premium feel (matching AdminSidebar) */}
      <div className="absolute top-0 right-0 -mt-8 -mr-8 w-32 h-32 bg-white/5 rounded-full blur-3xl pointer-events-none"></div>
      <div className="absolute bottom-0 left-0 -mb-8 -ml-8 w-32 h-32 bg-black/5 rounded-full blur-3xl pointer-events-none"></div>

      {/* Close button - only show on mobile */}
      <div className="relative flex flex-col h-full z-10 bg-[#223129]">
      <div className="flex justify-end p-4 border-b border-white/5 lg:hidden">
        <button
          type="button"
          onClick={onClose}
          className="p-2 text-white hover:text-white transition-colors"
          aria-label="Close menu">
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            xmlns="http://www.w3.org/2000/svg">
            <path
              d="M18 6L6 18M6 6L18 18"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>

      {/* Search Bar on top in sidebar */}
      <div className="p-3 sm:p-4 border-b border-white/10">
        <div className="relative">
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search Menu (Ctrl + F)"
            className="w-full px-3 py-2 pl-9 pr-8 bg-black/20 border border-white/10 rounded-lg text-white placeholder-white/60 text-sm focus:outline-none focus:ring-2 focus:ring-[#6DBB2D] focus:border-[#6DBB2D] transition-colors"
          />
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="absolute left-3 top-1/2 transform -translate-y-1/2 text-white/50 pointer-events-none">
            <circle cx="11" cy="11" r="8"></circle>
            <path d="M21 21L16.65 16.65"></path>
          </svg>
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 top-1/2 transform -translate-y-1/2 text-white/50 hover:text-white p-0.5 rounded transition-colors"
              title="Clear search"
              aria-label="Clear search">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          )}
        </div>
      </div>

      <nav className="flex-1 py-4 sm:py-6 overflow-y-auto">
        {filteredMenuItems.length === 0 ? (
          <div className="px-4 py-8 text-center text-white/60">
            <p className="text-sm">No menu items found</p>
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="mt-2 text-xs text-[#6DBB2D] hover:underline">
              Clear search
            </button>
          </div>
        ) : (
          <ul className="space-y-0.5 px-2 sm:px-4">
            {filteredMenuItems.map((item) => {
              const expanded = isExpanded(item.path);
              const active =
                isActive(item.path) || isSubmenuActive(item.submenuItems);

              return (
                <li key={item.path}>
                  <button
                    type="button"
                    onClick={() => {
                      if (item.hasSubmenu && item.submenuItems) {
                        toggleMenu(item.path);
                      } else {
                        handleNavigation(item.path);
                      }
                    }}
                    className={`w-full flex items-center justify-between px-3 sm:px-4 py-2 sm:py-2.5 rounded-lg text-left transition-all duration-150 ${active
                      ? "bg-[#1a2620] text-white border-l-[3px] border-[#6DBB2D] pl-2.5 font-semibold"
                      : "text-white/80 hover:bg-[#6DBB2D]/10 hover:text-white"
                      }`}>
                    <div className="flex items-center gap-2">
                      {item.icon && (
                        <span className="flex-shrink-0">{item.icon}</span>
                      )}
                      <span className="text-sm">
                        {item.label}
                      </span>
                      <PendingBadge count={pendingRequestCounts[item.path]} />
                    </div>
                    {item.hasSubmenu && (
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        xmlns="http://www.w3.org/2000/svg"
                        className={`transition-transform ${expanded ? "rotate-90" : ""} ${
                          active ? "text-white" : "text-white/60"
                        }`}>
                        <path
                          d="M6 9L12 15L18 9"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </button>
                  {item.hasSubmenu && item.submenuItems && expanded && (
                    <ul className="mt-0.5 space-y-0.5 ml-4">
                      {item.submenuItems.map((subItem) => {
                        if (subItem.submenuItems) {
                          const expanded = isExpanded(subItem.path);
                          const active =
                            isSubmenuActive(subItem.submenuItems) ||
                            isActive(subItem.path);

                          return (
                            <li key={subItem.path}>
                              <button
                                type="button"
                                onClick={() => toggleMenu(subItem.path)}
                                className={`w-full flex items-center justify-between px-3 sm:px-4 py-2 sm:py-2 rounded-lg text-left transition-all duration-150 ${
                                  active
                                    ? "bg-[#1a2620] text-white border-l-[3px] border-[#6DBB2D] pl-2.5 font-semibold"
                                    : "text-white/70 hover:bg-[#6DBB2D]/10 hover:text-white"
                                }`}>
                                <div className="flex items-center gap-2">
                                  <span className="flex-shrink-0">
                                    {subItem.icon}
                                  </span>
                                  <span className="text-sm">
                                    {subItem.label}
                                  </span>
                              <PendingBadge count={pendingRequestCounts[subItem.path]} />
                                </div>
                                <svg
                                  width="14"
                                  height="14"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  xmlns="http://www.w3.org/2000/svg"
                                  className={`transition-transform ${expanded ? "rotate-90" : ""} ${
                                    active ? "text-white" : "text-white/60"
                                  }`}>
                                  <path
                                    d="M6 9L12 15L18 9"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  />
                                </svg>
                              </button>
                              {expanded && (
                                <ul className="mt-0.5 space-y-0.5 ml-4 border-l border-white/5 pl-2">
                                  {subItem.submenuItems.map((nestedItem) => {
                                      const nestedActive =
                                        location.pathname === nestedItem.path ||
                                        location.pathname.startsWith(
                                          nestedItem.path + "/"
                                        );
                                      return (
                                        <li key={nestedItem.path}>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleNavigation(nestedItem.path)
                                            }
                                            className={`w-full flex items-center gap-2 px-3 sm:px-4 py-2 sm:py-2 rounded-lg text-left transition-all duration-150 ${
                                              nestedActive
                                                ? "bg-[#1a2620] text-white border-l-[3px] border-[#6DBB2D] pl-2.5 font-semibold"
                                                : "text-white/60 hover:bg-[#6DBB2D]/10 hover:text-white"
                                            }`}>
                                            <span className="flex-shrink-0 scale-75">
                                              {nestedItem.icon}
                                            </span>
                                            <span className="text-xs">
                                              {nestedItem.label}
                                            </span>
                                          </button>
                                        </li>
                                      );
                                  })}
                                </ul>
                              )}
                            </li>
                          );
                        }

                        const subActive =
                          location.pathname === subItem.path ||
                          location.pathname.startsWith(subItem.path + "/");
                        return (
                          <li key={subItem.path}>
                            <button
                              type="button"
                              onClick={() => handleNavigation(subItem.path)}
                              className={`w-full flex items-center gap-2 px-3 sm:px-4 py-2 sm:py-2 rounded-lg text-left transition-all duration-150 ${
                                subActive
                                  ? "bg-[#1a2620] text-white border-l-[3px] border-[#6DBB2D] pl-2.5 font-semibold"
                                  : "text-white/70 hover:bg-[#6DBB2D]/10 hover:text-white"
                              }`}>
                              <span className="flex-shrink-0">
                                {subItem.icon}
                              </span>
                              <span className="text-sm">
                                {subItem.label}
                              </span>
                              <PendingBadge count={pendingRequestCounts[subItem.path]} />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </nav>
      </div>
    </aside>
  );
}
