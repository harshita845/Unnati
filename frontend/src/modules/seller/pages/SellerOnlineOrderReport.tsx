import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { deleteSellerOrder, getOnlineOrders, updateOrderStatus, ReportOrder } from "../../../services/api/orderService";
import { useAuth } from "../../../context/AuthContext";
import { toast } from "react-hot-toast";

type DateFilterType = 'today' | 'last7days' | 'last30days' | 'alltime' | 'custom';

const DUMMY_ONLINE_ORDERS: ReportOrder[] = [
  {
    _id: "ord_onl_101",
    orderNumber: "ORD-88201",
    orderDate: "2026-09-08T10:30:00.000Z",
    customerName: "Mukesh Patel (Krishi Kendra)",
    customerPhone: "+91 98291 82341",
    total: 14500,
    paymentMethod: "UPI",
    paymentStatus: "Paid",
    status: "Delivered",
  },
  {
    _id: "ord_onl_102",
    orderNumber: "ORD-88202",
    orderDate: "2026-09-08T09:15:00.000Z",
    customerName: "Rajesh Choudhary (Organic Farm)",
    customerPhone: "+91 98765 43210",
    total: 28200,
    paymentMethod: "Net Banking",
    paymentStatus: "Paid",
    status: "Out for Delivery",
  },
  {
    _id: "ord_onl_103",
    orderNumber: "ORD-88203",
    orderDate: "2026-09-07T16:45:00.000Z",
    customerName: "Rameshwar Sharma",
    customerPhone: "+91 94140 12345",
    total: 6400,
    paymentMethod: "Cash on Delivery",
    paymentStatus: "Pending",
    status: "Shipped",
  },
  {
    _id: "ord_onl_104",
    orderNumber: "ORD-88204",
    orderDate: "2026-09-07T14:20:00.000Z",
    customerName: "Suresh Kumar Gurjar",
    customerPhone: "+91 97821 45632",
    total: 19800,
    paymentMethod: "UPI",
    paymentStatus: "Paid",
    status: "Processed",
  },
  {
    _id: "ord_onl_105",
    orderNumber: "ORD-88205",
    orderDate: "2026-09-06T18:00:00.000Z",
    customerName: "Balram Singh (Agro Traders)",
    customerPhone: "+91 98295 54321",
    total: 34500,
    paymentMethod: "Card",
    paymentStatus: "Paid",
    status: "Delivered",
  },
  {
    _id: "ord_onl_106",
    orderNumber: "ORD-88206",
    orderDate: "2026-09-06T11:30:00.000Z",
    customerName: "Harish Meena",
    customerPhone: "+91 96023 41567",
    total: 8900,
    paymentMethod: "UPI",
    paymentStatus: "Paid",
    status: "Received",
  },
  {
    _id: "ord_onl_107",
    orderNumber: "ORD-88207",
    orderDate: "2026-09-05T15:10:00.000Z",
    customerName: "Govind Ram Mandi",
    customerPhone: "+91 94132 89012",
    total: 12500,
    paymentMethod: "Cash on Delivery",
    paymentStatus: "Pending",
    status: "Pending",
  },
  {
    _id: "ord_onl_108",
    orderNumber: "ORD-88208",
    orderDate: "2026-09-05T12:00:00.000Z",
    customerName: "Dilip Soni (Green Plantations)",
    customerPhone: "+91 98284 56789",
    total: 22400,
    paymentMethod: "Net Banking",
    paymentStatus: "Paid",
    status: "Delivered",
  },
  {
    _id: "ord_onl_109",
    orderNumber: "ORD-88209",
    orderDate: "2026-09-04T17:40:00.000Z",
    customerName: "Kailash Chand Verma",
    customerPhone: "+91 97834 56123",
    total: 5300,
    paymentMethod: "UPI",
    paymentStatus: "Refunded",
    status: "Cancelled",
  },
  {
    _id: "ord_onl_110",
    orderNumber: "ORD-88210",
    orderDate: "2026-09-04T10:15:00.000Z",
    customerName: "Vikram Singh Rathore",
    customerPhone: "+91 98291 23456",
    total: 47200,
    paymentMethod: "UPI",
    paymentStatus: "Paid",
    status: "Delivered",
  },
];

const SellerOnlineOrderReport = () => {
  const { isAuthenticated, token } = useAuth();
  const [orders, setOrders] = useState<ReportOrder[]>(DUMMY_ONLINE_ORDERS);
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [dateFilterType, setDateFilterType] = useState<DateFilterType>('alltime');
  const [customDateRange, setCustomDateRange] = useState({ start: "", end: "" });
  const [showCustomDatePicker, setShowCustomDatePicker] = useState(false);
  const [statusFilter, setStatusFilter] = useState("All Status");
  const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set());
  const [editMode, setEditMode] = useState(false);
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState("");
  const [pagination, setPagination] = useState({
    page: 1,
    total: DUMMY_ONLINE_ORDERS.length,
    pages: 1,
    limit: 20
  });

  useEffect(() => {
    fetchOrders();
  }, [dateFilterType, customDateRange, statusFilter, pagination.page, pagination.limit, debouncedSearchTerm]);

  // Handle search with debounce
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchTerm(searchTerm);
      setPagination(prev => ({ ...prev, page: 1 }));
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const fetchOrders = async () => {
    try {
      setLoading(true);

      const params: any = {
        page: pagination.page,
        limit: pagination.limit,
        status: statusFilter !== "All Status" ? statusFilter : undefined,
        search: debouncedSearchTerm || undefined,
      };

      // Date Filters
      const now = new Date();
      if (dateFilterType === 'today') {
        params.dateFrom = new Date(now.setHours(0, 0, 0, 0)).toISOString();
        params.dateTo = new Date(now.setHours(23, 59, 59, 999)).toISOString();
      } else if (dateFilterType === 'last7days') {
        const d = new Date();
        d.setDate(d.getDate() - 7);
        params.dateFrom = d.toISOString();
      } else if (dateFilterType === 'last30days') {
        const d = new Date();
        d.setDate(d.getDate() - 30);
        params.dateFrom = d.toISOString();
      } else if (dateFilterType === 'custom' && customDateRange.start && customDateRange.end) {
        params.dateFrom = new Date(customDateRange.start).toISOString();
        params.dateTo = new Date(new Date(customDateRange.end).setHours(23, 59, 59, 999)).toISOString();
      }

      const response = await getOnlineOrders(params);
      if (response.success && Array.isArray(response.data) && response.data.length > 0) {
        setOrders(response.data);
        if (response.pagination) {
          setPagination(prev => ({
            ...prev,
            total: response.pagination!.total,
            pages: response.pagination!.pages
          }));
        }
      } else {
        // Fallback filter on dummy orders
        let filtered = [...DUMMY_ONLINE_ORDERS];
        if (statusFilter !== "All Status") {
          filtered = filtered.filter(o => o.status.toLowerCase() === statusFilter.toLowerCase());
        }
        if (debouncedSearchTerm.trim()) {
          const q = debouncedSearchTerm.toLowerCase();
          filtered = filtered.filter(o =>
            o.orderNumber.toLowerCase().includes(q) ||
            o.customerName.toLowerCase().includes(q) ||
            o.customerPhone.includes(q) ||
            o.paymentMethod.toLowerCase().includes(q)
          );
        }
        setOrders(filtered);
        setPagination(prev => ({
          ...prev,
          total: filtered.length,
          pages: Math.ceil(filtered.length / prev.limit) || 1
        }));
      }
    } catch (error) {
      console.warn("Using sample online order dataset:", error);
      let filtered = [...DUMMY_ONLINE_ORDERS];
      if (statusFilter !== "All Status") {
        filtered = filtered.filter(o => o.status.toLowerCase() === statusFilter.toLowerCase());
      }
      if (debouncedSearchTerm.trim()) {
        const q = debouncedSearchTerm.toLowerCase();
        filtered = filtered.filter(o =>
          o.orderNumber.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          o.customerPhone.includes(q)
        );
      }
      setOrders(filtered);
    } finally {
      setLoading(false);
    }
  };

  const handleDateFilterChange = (type: DateFilterType) => {
    setDateFilterType(type);
    if (type === 'custom') {
      setShowCustomDatePicker(true);
    } else {
      setShowCustomDatePicker(false);
    }
  };

  const handleCellEdit = async (id: string, field: keyof ReportOrder, value: any) => {
    const previousValue = (orders as ReportOrder[]).find((item: ReportOrder) => item._id === id)?.[field];
    // Status changes are store actions (Accept / Ready / Reject / Cancel); show what the server saved
    if (field === 'status') {
      try {
        const res = await updateOrderStatus(id, { status: value });
        const saved = res?.data?.status || previousValue;
        setOrders(prev => (prev as ReportOrder[]).map((item: ReportOrder) =>
          item._id === id ? ({ ...item, status: saved } as ReportOrder) : item
        ));
        toast.success(res?.message || `Updated #${id.slice(-6)}`);
      } catch (error: any) {
        toast.error(error?.response?.data?.message || "Failed to update the order");
      }
      return;
    }
    // Local Update
    setOrders(prev => (prev as ReportOrder[]).map((item: ReportOrder) =>
      item._id === id ? { ...item, [field]: value } : item
    ));

  };

  const downloadExcel = () => {
    const worksheet = XLSX.utils.json_to_sheet(orders.map(item => ({
      "Order Number": item.orderNumber,
      "Date": new Date(item.orderDate).toLocaleDateString(),
      "Customer Name": item.customerName,
      "Phone": item.customerPhone,
      "Amount": item.total || 0,
      "Payment Method": item.paymentMethod,
      "Payment Status": item.paymentStatus,
      "Order Status": item.status
    })));

    // Handle empty data case for Excel
    if (orders.length === 0) {
      const headers = ["Order Number", "Date", "Customer Name", "Phone", "Amount", "Payment Method", "Payment Status", "Order Status"];
      XLSX.utils.sheet_add_aoa(worksheet, [headers], { origin: "A1" });
    }

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Online Order Report");
    XLSX.writeFile(workbook, `Online_Order_Report_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const downloadPDF = () => {
    const doc = new jsPDF('landscape');
    doc.setFontSize(18);
    doc.text('Online Order Report', 14, 15);
    doc.setFontSize(10);
    doc.text(`Generated on: ${new Date().toLocaleString()}`, 14, 22);

    const tableData = orders.map(item => [
      item.orderNumber,
      new Date(item.orderDate).toLocaleDateString(),
      item.customerName,
      item.customerPhone,
      `₹${(item.total || 0).toLocaleString()}`,
      item.paymentMethod,
      item.paymentStatus,
      item.status
    ]);

    autoTable(doc, {
      head: [['Order No', 'Date', 'Customer', 'Phone', 'Amount', 'Method', 'Payment', 'Status']],
      body: tableData,
      startY: 28,
      styles: { fontSize: 8 },
      headStyles: { fillColor: [241, 135, 181] } // Seller Pink Theme
    });

    doc.save(`Online_Order_Report_${new Date().toISOString().split('T')[0]}.pdf`);
  };

  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedRows(new Set(orders.map(item => item._id)));
    } else {
      setSelectedRows(new Set());
    }
  };

  const handleSelectRow = (id: string) => {
    const newSelected = new Set(selectedRows);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedRows(newSelected);
  };

  const handleDeleteSelected = async () => {
    if (selectedRows.size === 0) return;

    // Check if any selected order is NOT deletable (has a customer name)
    const selectedOrdersList = orders.filter(o => selectedRows.has(o._id));
    const hasNamedOrders = selectedOrdersList.some(o => o.customerName && o.customerName.toLowerCase() !== "walk-in customer");

    if (hasNamedOrders) {
        toast.error("Cannot delete orders that have customer names assigned. Please deselect them first.");
        return;
    }

    const ok = window.confirm(`Delete ${selectedRows.size} selected order(s)?`);
    if (!ok) return;

    const ids = Array.from(selectedRows);
    const idSet = new Set(ids);

    try {
      const failed: string[] = [];

      for (const id of ids) {
        try {
          await deleteSellerOrder(id);
        } catch (e: any) {
          // If it's already missing on server, treat as deleted.
          if (e?.response?.status !== 404) failed.push(id);
        }
      }

      setOrders((prev) => prev.filter((o) => !idSet.has(o._id)));
      setSelectedRows(new Set());

      if (failed.length > 0) toast.error(`Failed to delete ${failed.length} order(s)`);
      else toast.success("Selected orders deleted");
    } catch (e: any) {
      console.error(e);
      toast.error(e?.response?.data?.message || "Failed to delete orders");
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case "Delivered": return "bg-[var(--primary-alpha-20)] text-[var(--primary-darker)]";
      case "Cancelled":
      case "Rejected": return "bg-red-100 text-red-700";
      case "Shipped":
      case "Out for Delivery": return "bg-[var(--primary-alpha-20)] text-[var(--primary-darker)]";
      default: return "bg-yellow-100 text-yellow-700";
    }
  };

  return (
    <div className="min-h-screen bg-neutral-50 font-sans">
      {/* Header Section */}
      <div className="bg-white border-b border-gray-200">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-xl font-black text-gray-900">Online Order Report</h1>
              <p className="text-xs text-gray-500 font-bold mt-0.5">Track and manage online customer orders</p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => setEditMode(!editMode)}
                className={`flex-1 sm:flex-none justify-center inline-flex items-center px-3.5 sm:px-5 py-2 text-white text-xs font-black rounded-lg active:scale-95 transition-all shadow-sm ${editMode ? 'bg-[var(--primary-dark)]' : 'bg-[var(--primary-color)] hover:bg-[var(--primary-dark)]'}`}>
                <svg className="w-4 h-4 mr-1.5 sm:mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                </svg>
                {editMode ? 'Done' : 'Bulk Edit'}
              </button>

              <button
                onClick={handleDeleteSelected}
                disabled={selectedRows.size === 0}
                className="flex-1 sm:flex-none justify-center inline-flex items-center px-3.5 sm:px-5 py-2 bg-rose-600 text-white text-xs font-black rounded-lg hover:bg-rose-700 active:scale-95 transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Delete{selectedRows.size > 0 ? ` (${selectedRows.size})` : ""}
              </button>

              <button
                onClick={downloadExcel}
                className="flex-1 sm:flex-none justify-center inline-flex items-center px-3.5 sm:px-5 py-2 bg-emerald-600 text-white text-xs font-black rounded-lg hover:bg-emerald-700 active:scale-95 transition-all shadow-sm">
                <svg className="w-4 h-4 mr-1.5 sm:mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5.586a1 1 0 0 1 .707.293l5.414 5.414a1 1 0 0 1 .293.707V19a2 2 0 0 1-2 2z" />
                </svg>
                Excel
              </button>

              <button
                onClick={downloadPDF}
                className="flex-1 sm:flex-none justify-center inline-flex items-center px-3.5 sm:px-5 py-2 bg-rose-600 text-white text-xs font-black rounded-lg hover:bg-rose-700 active:scale-95 transition-all shadow-sm">
                <svg className="w-4 h-4 mr-1.5 sm:mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M7 21h10a2 2 0 0 0 2-2V9.414a1 1 0 0 0-.293-.707l-5.414-5.414A1 1 0 0 0 12.586 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2z" />
                </svg>
                PDF
              </button>
            </div>
          </div>

          <div className="mt-4 flex overflow-x-auto no-scrollbar items-center gap-2 bg-gray-50 p-1.5 rounded-xl border border-gray-100">
            {['today', 'last7days', 'last30days', 'alltime', 'custom'].map((type) => (
              <button
                key={type}
                onClick={() => handleDateFilterChange(type as DateFilterType)}
                className={`px-3 sm:px-4 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest whitespace-nowrap transition-all ${
                  dateFilterType === type
                    ? 'bg-white text-[var(--primary-dark)] shadow-sm border border-gray-100'
                    : 'text-gray-500 hover:text-gray-700 hover:bg-white/50'
                }`}>
                {type === 'alltime' ? 'All Time' : type.charAt(0).toUpperCase() + type.slice(1).replace('last', 'Last ')}
              </button>
            ))}

            <div className="h-4 w-px bg-gray-200 mx-1 hidden sm:block"></div>

            <button
              onClick={fetchOrders}
              className="p-1.5 text-[var(--primary-dark)] hover:bg-[var(--primary-alpha-10)] rounded-lg transition-all"
              title="Refresh Data">
              <svg className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </button>
          </div>

          {showCustomDatePicker && (
            <div className="mt-4 p-4 bg-[var(--primary-alpha-10)]/50 rounded-2xl border border-[var(--primary-alpha-20)] flex flex-col sm:flex-row gap-4 animate-slide-left">
              <div className="flex flex-col gap-1.5 flex-1">
                <label className="text-[10px] font-black text-[var(--primary-alpha-50)] px-1 uppercase tracking-widest">START DATE</label>
                <input
                  type="date"
                  value={customDateRange.start}
                  onChange={(e) => setCustomDateRange({ ...customDateRange, start: e.target.value })}
                  className="w-full px-3 py-1.5 bg-white border border-[var(--primary-alpha-30)] rounded-lg text-sm font-bold text-gray-700 outline-none focus:ring-2 focus:ring-[var(--primary-color)]"
                />
              </div>
              <div className="flex flex-col gap-1.5 flex-1">
                <label className="text-[10px] font-black text-[var(--primary-alpha-50)] px-1 uppercase tracking-widest">END DATE</label>
                <input
                  type="date"
                  value={customDateRange.end}
                  onChange={(e) => setCustomDateRange({ ...customDateRange, end: e.target.value })}
                  className="w-full px-3 py-1.5 bg-white border border-[var(--primary-alpha-30)] rounded-lg text-sm font-bold text-gray-700 outline-none focus:ring-2 focus:ring-[var(--primary-color)]"
                />
              </div>
            </div>
          )}

          <div className="mt-4 flex flex-col md:flex-row gap-3">
            <div className="relative flex-1">
              <span className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-gray-400">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              </span>
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search by Order ID, Customer, Phone..."
                className="w-full pl-4 pr-11 py-2.5 bg-white border border-gray-100 rounded-xl text-sm font-semibold focus:border-[var(--primary-color)] focus:ring-4 focus:ring-[var(--primary-alpha-10)] transition-all outline-none"
              />
            </div>

            <div className="flex items-center gap-2">
              <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest min-w-fit">Show</label>
              <select
                value={pagination.limit}
                onChange={(e) => setPagination(prev => ({ ...prev, limit: parseInt(e.target.value), page: 1 }))}
                className="flex-1 sm:flex-none px-3 py-2.5 bg-white border border-gray-100 rounded-xl text-sm font-black text-gray-700 outline-none focus:border-[var(--primary-color)] transition-all sm:min-w-[80px]">
                {[10, 20, 50, 100, 500].map(l => (
                  <option key={l} value={l}>{l}</option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="flex-1 sm:flex-none px-3 sm:px-4 py-2.5 bg-white border border-gray-100 rounded-xl text-sm font-black text-gray-700 outline-none focus:border-[var(--primary-color)] transition-all sm:min-w-[160px]">
                <option>All Status</option>
                {["Received", "Pending", "Processed", "Shipped", "Out for Delivery", "Delivered", "Cancelled"].map(s => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* KPI Overview Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5 sm:gap-3.5">
          <div className="bg-white rounded-2xl border border-gray-100 p-3 sm:p-4 shadow-sm hover:shadow transition-shadow">
            <div className="flex items-center justify-between">
              <p className="text-[10px] sm:text-[11px] text-gray-500 uppercase font-black tracking-wider truncate">Total Orders</p>
              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center font-bold text-xs sm:text-sm">📦</span>
            </div>
            <p className="text-lg sm:text-2xl font-black text-gray-900 mt-1.5 sm:mt-2 truncate">{orders.length}</p>
            <p className="text-[10px] sm:text-xs text-gray-400 mt-0.5 truncate">Online Placed Orders</p>
          </div>

          <div className="bg-white rounded-2xl border border-gray-100 p-3 sm:p-4 shadow-sm hover:shadow transition-shadow">
            <div className="flex items-center justify-between">
              <p className="text-[10px] sm:text-[11px] text-gray-500 uppercase font-black tracking-wider truncate">Revenue</p>
              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold text-xs sm:text-sm">💰</span>
            </div>
            <p className="text-lg sm:text-2xl font-black text-emerald-600 mt-1.5 sm:mt-2 truncate">₹{orders.reduce((sum, o) => sum + (o.total || 0), 0).toLocaleString("en-IN")}</p>
            <p className="text-[10px] sm:text-xs text-gray-400 mt-0.5 truncate">Gross Value</p>
          </div>

          <div className="bg-white rounded-2xl border border-gray-100 p-3 sm:p-4 shadow-sm hover:shadow transition-shadow">
            <div className="flex items-center justify-between">
              <p className="text-[10px] sm:text-[11px] text-gray-500 uppercase font-black tracking-wider truncate">Delivered</p>
              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold text-xs sm:text-sm">✅</span>
            </div>
            <p className="text-lg sm:text-2xl font-black text-gray-900 mt-1.5 sm:mt-2 truncate">{orders.filter(o => o.status === 'Delivered').length}</p>
            <p className="text-[10px] sm:text-xs text-gray-400 mt-0.5 truncate">Fulfilled</p>
          </div>

          <div className="bg-white rounded-2xl border border-gray-100 p-3 sm:p-4 shadow-sm hover:shadow transition-shadow">
            <div className="flex items-center justify-between">
              <p className="text-[10px] sm:text-[11px] text-gray-500 uppercase font-black tracking-wider truncate">In-Transit</p>
              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center font-bold text-sm">🚚</span>
            </div>
            <p className="text-lg sm:text-2xl font-black text-amber-600 mt-1.5 sm:mt-2 truncate">{orders.filter(o => ['Out for Delivery', 'Shipped', 'Processed', 'Received', 'Pending'].includes(o.status)).length}</p>
            <p className="text-[10px] sm:text-xs text-gray-400 mt-0.5 truncate">Active Pipeline</p>
          </div>

          <div className="col-span-2 lg:col-span-1 bg-white rounded-2xl border border-gray-100 p-3 sm:p-4 shadow-sm hover:shadow transition-shadow">
            <div className="flex items-center justify-between">
              <p className="text-[10px] sm:text-[11px] text-gray-500 uppercase font-black tracking-wider truncate">Avg Value</p>
              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-xs sm:text-sm">📊</span>
            </div>
            <p className="text-lg sm:text-2xl font-black text-purple-700 mt-1.5 sm:mt-2 truncate">
              ₹{orders.length ? Math.round(orders.reduce((sum, o) => sum + (o.total || 0), 0) / orders.length).toLocaleString("en-IN") : 0}
            </p>
            <p className="text-[10px] sm:text-xs text-gray-400 mt-0.5 truncate">Per Transaction</p>
          </div>
        </div>

        {/* Mobile View: Cards */}
        <div className="md:hidden space-y-3">
          {loading ? (
            <div className="bg-white rounded-2xl border border-gray-100 p-8 text-center shadow-xs">
              <div className="w-8 h-8 border-3 border-[var(--primary-dark)] border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
              <p className="text-gray-400 font-bold text-xs uppercase tracking-wider">Syncing Cloud Data...</p>
            </div>
          ) : orders.length === 0 ? (
            <div className="bg-white rounded-2xl border border-gray-100 p-8 text-center text-gray-400 font-bold text-xs uppercase tracking-wider">
              No matching reports found
            </div>
          ) : (
            orders.map((item: any) => (
              <div key={item._id} className="bg-white rounded-2xl border border-gray-100 shadow-xs p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-gray-50 pb-2.5">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selectedRows.has(item._id)}
                      onChange={() => handleSelectRow(item._id)}
                      className="w-4 h-4 text-[var(--primary-dark)] rounded border-gray-300 focus:ring-[var(--primary-color)] cursor-pointer"
                    />
                    <Link to={`/seller/orders/${item._id}`} className="text-xs font-black text-[var(--primary-dark)] hover:underline">
                      #{item.orderNumber}
                    </Link>
                  </div>
                  <span className="text-[11px] font-bold text-gray-400">
                    {new Date(item.orderDate).toLocaleDateString(undefined, { day: '2-digit', month: 'short' })}
                  </span>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-gray-900 text-xs">
                      {editMode ? (
                        <input
                          type="text"
                          value={item.customerName}
                          onChange={(e) => handleCellEdit(item._id, 'customerName', e.target.value)}
                          className="px-2 py-1 text-xs border border-gray-200 rounded-md outline-none font-bold w-full"
                          placeholder="Customer name"
                        />
                      ) : (
                        item.customerName
                      )}
                    </span>
                    <span className={`px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${getStatusColor(item.status)}`}>
                      {item.status}
                    </span>
                  </div>
                  {item.customerPhone && (
                    <p className="text-[11px] font-mono text-gray-500">{item.customerPhone}</p>
                  )}
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-gray-50">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold text-gray-600 uppercase">
                      {item.paymentMethod}
                    </span>
                    <span className={`text-[9px] font-black uppercase ${item.paymentStatus === 'Paid' ? 'text-emerald-600' : 'text-rose-500'}`}>
                      • {item.paymentStatus}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="font-black text-gray-900 text-sm">
                      ₹{(item.total || 0).toLocaleString()}
                    </span>
                    <Link
                      to={`/seller/orders/${item._id}`}
                      className="p-1.5 bg-neutral-50 hover:bg-neutral-100 rounded-lg text-neutral-600 transition-colors"
                      title="View Details"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M9 18l6-6-6-6"/></svg>
                    </Link>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Table Section - Desktop View */}
        <div className="hidden md:block bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="overflow-x-auto custom-scrollbar scrollbar-hide">
            <table className="w-full text-sm min-w-[1200px]">
              <thead>
                <tr className="bg-gray-50/50 border-b border-gray-100">
                  <th className="px-6 py-4 text-left">
                    <input
                      type="checkbox"
                      checked={selectedRows.size === orders.length && orders.length > 0}
                      onChange={(e) => handleSelectAll(e.target.checked)}
                      className="w-4 h-4 text-[var(--primary-dark)] rounded border-gray-300 focus:ring-[var(--primary-color)] transition-all cursor-pointer"
                    />
                  </th>
                  <th className="px-4 py-4 text-left text-[10px] font-black uppercase tracking-[0.2em] text-gray-400">Order No</th>
                  <th className="px-4 py-4 text-left text-[10px] font-black uppercase tracking-[0.2em] text-gray-400">Date</th>
                  <th className="px-4 py-4 text-left text-[10px] font-black uppercase tracking-[0.2em] text-gray-400">Customer</th>
                  <th className="px-4 py-4 text-left text-[10px] font-black uppercase tracking-[0.2em] text-gray-400">Amount</th>
                  <th className="px-4 py-4 text-left text-[10px] font-black uppercase tracking-[0.2em] text-gray-400">Payment</th>
                  <th className="px-4 py-4 text-left text-[10px] font-black uppercase tracking-[0.2em] text-gray-400">Status</th>
                  <th className="px-6 py-4 text-right text-[10px] font-black uppercase tracking-[0.2em] text-gray-400">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {loading ? (
                   <tr>
                     <td colSpan={8} className="px-6 py-24 text-center">
                       <div className="flex flex-col items-center gap-3">
                         <div className="w-10 h-10 border-4 border-[var(--primary-dark)] border-t-transparent rounded-full animate-spin"></div>
                         <p className="text-gray-400 font-black tracking-widest text-[10px] uppercase">Syncing Cloud Data...</p>
                       </div>
                     </td>
                   </tr>
                ) : orders.length === 0 ? (
                  <tr><td colSpan={8} className="px-6 py-24 text-center text-gray-400 font-black italic tracking-widest text-xs uppercase">No matching reports found</td></tr>
                ) : (
                  orders.map((item: any) => (
                    <tr key={item._id} className="hover:bg-[var(--primary-alpha-10)]/20 transition-colors group">
                      <td className="px-6 py-4">
                        <input
                          type="checkbox"
                          checked={selectedRows.has(item._id)}
                          onChange={() => handleSelectRow(item._id)}
                          className="w-4 h-4 text-[var(--primary-dark)] rounded border-gray-300 focus:ring-[var(--primary-color)] transition-all cursor-pointer"
                        />
                      </td>
                      <td className="px-4 py-4">
                        <Link to={`/seller/orders/${item._id}`} className="text-[var(--primary-dark)] font-black hover:underline underline-offset-4 decoration-2">
                          #{item.orderNumber}
                        </Link>
                      </td>
                      <td className="px-4 py-4 text-gray-500 font-bold text-xs">{new Date(item.orderDate).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                      <td className="px-4 py-4">
                        {editMode ? (
                          <div className="flex flex-col gap-1 min-w-[150px]">
                            <input
                              type="text"
                              value={item.customerName}
                              onChange={(e) => handleCellEdit(item._id, 'customerName', e.target.value)}
                              className="px-2 py-1 text-xs border border-gray-200 rounded-md focus:border-[var(--primary-color)] outline-none font-bold"
                            />
                            <input
                              type="text"
                              value={item.customerPhone}
                              onChange={(e) => handleCellEdit(item._id, 'customerPhone', e.target.value)}
                              className="px-2 py-1 text-[10px] border border-gray-200 rounded-md focus:border-[var(--primary-color)] outline-none font-mono"
                            />
                          </div>
                        ) : (
                          <div className="flex flex-col">
                            <span className="font-bold text-gray-900 leading-none mb-1 text-xs">{item.customerName}</span>
                            <span className="text-[10px] font-black text-gray-400 font-mono tracking-tighter">{item.customerPhone}</span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-4">
                        {editMode ? (
                           <div className="flex items-center gap-1 font-black text-gray-900 min-w-[100px]">
                             <span>₹</span>
                             <input
                               type="number"
                               value={item.total}
                               onChange={(e) => handleCellEdit(item._id, 'total', parseFloat(e.target.value))}
                               className="w-full px-2 py-1 text-xs border border-gray-200 rounded-md focus:border-[var(--primary-color)] outline-none font-black"
                             />
                           </div>
                        ) : (
                          <span className="font-black text-gray-900 text-sm">₹{(item.total || 0).toLocaleString()}</span>
                        )}
                      </td>
                      <td className="px-4 py-4">
                         <div className="flex flex-col">
                            <span className="text-[10px] font-black text-gray-700 uppercase tracking-tighter">{item.paymentMethod}</span>
                            <span className={`text-[9px] font-black uppercase tracking-widest ${item.paymentStatus === 'Paid' ? 'text-emerald-500' : 'text-rose-500'}`}>{item.paymentStatus}</span>
                         </div>
                      </td>
                      <td className="px-4 py-4 min-w-[140px]">
                        {editMode ? (
                           <select
                            value=""
                            onChange={(e) => e.target.value && handleCellEdit(item._id, 'status', e.target.value)}
                            className={`w-full px-2 py-1 text-[10px] font-black rounded-md border border-gray-200 outline-none focus:border-[var(--primary-color)] uppercase tracking-widest ${getStatusColor(item.status)}`}>
                             <option value="" disabled>{item.status}</option>
                             {[
                               { value: "Accepted", label: "Accept" },
                               { value: "Ready for pickup", label: "Ready for pickup" },
                               { value: "Rejected", label: "Reject" },
                               { value: "Cancelled", label: "Cancel" },
                             ].map(a => (
                               <option key={a.value} value={a.value}>{a.label}</option>
                             ))}
                           </select>
                        ) : (
                          <span className={`px-4 py-1 rounded-full text-[9px] font-black uppercase tracking-[0.15em] ${getStatusColor(item.status)}`}>
                            {item.status}
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-right">
                         <Link to={`/seller/orders/${item._id}`} className="p-2.5 bg-white border border-gray-100 text-gray-400 hover:text-[var(--primary-dark)] hover:border-[var(--primary-alpha-30)] hover:shadow-sm rounded-xl inline-block transition-all active:scale-90">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/></svg>
                         </Link>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Pagination */}
        {pagination.pages > 1 && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-4 bg-white p-4 rounded-2xl border border-gray-100 shadow-sm">
            <div className="text-xs font-black text-gray-400 uppercase tracking-widest">
              Showing <span className="text-[var(--primary-dark)]">{orders.length}</span> of <span className="text-[var(--primary-dark)]">{pagination.total}</span> Orders
            </div>
            <div className="flex items-center gap-2">
              <button
                disabled={pagination.page === 1}
                onClick={() => setPagination(prev => ({ ...prev, page: prev.page - 1 }))}
                className="p-2 border border-gray-100 rounded-xl hover:bg-gray-50 disabled:opacity-30 transition-all">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="M15 18l-6-6 6-6"/></svg>
              </button>

              <div className="flex items-center gap-1">
                {[...Array(pagination.pages)].map((_, i) => {
                  const p = i + 1;
                  // Show limited pages if many
                  if (pagination.pages > 7) {
                    if (p !== 1 && p !== pagination.pages && Math.abs(p - pagination.page) > 1) {
                      if (p === 2 || p === pagination.pages - 1) return <span key={p} className="px-1 text-gray-300">...</span>;
                      return null;
                    }
                  }
                  return (
                    <button
                      key={p}
                      onClick={() => setPagination(prev => ({ ...prev, page: p }))}
                      className={`w-9 h-9 flex items-center justify-center rounded-xl text-xs font-black transition-all ${pagination.page === p ? 'bg-[var(--primary-dark)] text-white shadow-lg shadow-seller-200' : 'hover:bg-[var(--primary-alpha-10)] text-gray-500'}`}>
                      {p}
                    </button>
                  );
                })}
              </div>

              <button
                disabled={pagination.page === pagination.pages}
                onClick={() => setPagination(prev => ({ ...prev, page: prev.page + 1 }))}
                className="p-2 border border-gray-100 rounded-xl hover:bg-gray-50 disabled:opacity-30 transition-all">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="M9 18l6-6-6-6"/></svg>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default SellerOnlineOrderReport;
