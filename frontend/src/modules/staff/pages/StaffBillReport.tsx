import React, { useMemo, useState, useEffect } from "react";
import { detectModuleFromPath } from "../../../utils/moduleAuth";
import type { StaffModule } from "../../../utils/staffSession";
import { getStaffBills, POSStaffBill } from "../../../services/api/staffBillService";
import { useLiveReload } from "../../../utils/liveData";
import { toast } from "react-hot-toast";

const StaffBillReport: React.FC = () => {
  const moduleType = (detectModuleFromPath() === "seller" ? "seller" : "admin") as StaffModule;
  const [staffFilter, setStaffFilter] = useState("all");
  const [paymentModeFilter, setPaymentModeFilter] = useState("all");
  const [billSearch, setBillSearch] = useState("");
  const [dateFilter, setDateFilter] = useState("all");
  const [selectedBill, setSelectedBill] = useState<POSStaffBill | null>(null);
  const [bills, setBills] = useState<POSStaffBill[]>([]);
  const [loading, setLoading] = useState(true);

  const loadBills = async () => {
    try {
      setBills(await getStaffBills(moduleType));
    } catch (error: any) {
      toast.error(error?.response?.data?.message || "Could not load the staff bills");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadBills();
  }, [moduleType]);
  // A bill made at any counter shows up here
  useLiveReload(["orders"], loadBills, { minIntervalMs: 5000 });

  const uniqueStaffNames = useMemo(() => {
    return Array.from(new Set(bills.map((b) => b.staffName).filter(Boolean)));
  }, [bills]);

  const paymentModes = useMemo(() => Array.from(new Set(bills.map((b) => b.paymentMode).filter(Boolean))), [bills]);

  const filteredBills = useMemo(() => {
    const now = new Date();
    return bills.filter((bill) => {
      if (staffFilter !== "all" && bill.staffName !== staffFilter) return false;
      if (paymentModeFilter !== "all" && bill.paymentMode?.toLowerCase() !== paymentModeFilter.toLowerCase()) return false;
      if (
        billSearch.trim() &&
        !String(bill.billNumber || "")
          .toLowerCase()
          .includes(billSearch.trim().toLowerCase()) &&
        !String(bill.staffName || "")
          .toLowerCase()
          .includes(billSearch.trim().toLowerCase()) &&
        !String(bill.orderId || "")
          .toLowerCase()
          .includes(billSearch.trim().toLowerCase())
      ) {
        return false;
      }

      if (dateFilter !== "all") {
        const billDate = new Date(bill.createdAt);
        if (dateFilter === "today") {
          if (billDate.toDateString() !== now.toDateString()) return false;
        }
        if (dateFilter === "last7") {
          const diff = now.getTime() - billDate.getTime();
          if (diff > 7 * 24 * 60 * 60 * 1000) return false;
        }
        if (dateFilter === "last30") {
          const diff = now.getTime() - billDate.getTime();
          if (diff > 30 * 24 * 60 * 60 * 1000) return false;
        }
      }

      return true;
    });
  }, [bills, staffFilter, paymentModeFilter, billSearch, dateFilter]);

  const totalAmount = useMemo(
    () => filteredBills.reduce((sum, bill) => sum + Number(bill.totalAmount || 0), 0),
    [filteredBills]
  );

  const avgBillAmount = useMemo(
    () => (filteredBills.length > 0 ? Math.round(totalAmount / filteredBills.length) : 0),
    [totalAmount, filteredBills.length]
  );

  const cashTotal = useMemo(
    () =>
      filteredBills
        .filter((b) => b.paymentMode?.toLowerCase() === "cash")
        .reduce((sum, b) => sum + Number(b.totalAmount || 0), 0),
    [filteredBills]
  );

  const digitalTotal = useMemo(
    () =>
      filteredBills
        .filter((b) => b.paymentMode?.toLowerCase() !== "cash")
        .reduce((sum, b) => sum + Number(b.totalAmount || 0), 0),
    [filteredBills]
  );

  return (
    <div className="p-4 sm:p-6 space-y-6 bg-gray-50 min-h-screen">
      {/* Header Banner */}
      <div className="bg-white border border-gray-100 rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-pink-50 text-[#f187b5] flex items-center justify-center font-bold text-xl border border-pink-100">
            📑
          </div>
          <div>
            <h1 className="text-2xl font-black text-gray-800 tracking-tight">Staff Bill Report</h1>
            <p className="text-sm text-gray-500 font-medium mt-0.5">
              Comprehensive breakdown of POS bills created by store cashiers and staff
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void loadBills()}
            className="px-4 py-2 text-xs rounded-xl bg-[#f187b5] text-white font-bold hover:bg-[#db76a3] transition-colors shadow-sm"
          >
            Refresh
          </button>
        </div>
      </div>

      {/* KPI Overview Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm hover:shadow transition-shadow">
          <div className="flex items-center justify-between">
            <p className="text-[11px] text-gray-500 uppercase font-black tracking-wider">Total Bills</p>
            <span className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center font-bold text-sm">🧾</span>
          </div>
          <p className="text-2xl font-black text-gray-900 mt-2">{filteredBills.length}</p>
          <p className="text-xs text-gray-400 mt-0.5">Staff POS Generated</p>
        </div>

        <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm hover:shadow transition-shadow">
          <div className="flex items-center justify-between">
            <p className="text-[11px] text-gray-500 uppercase font-black tracking-wider">Total Sales</p>
            <span className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold text-sm">💰</span>
          </div>
          <p className="text-2xl font-black text-emerald-600 mt-2">₹{totalAmount.toLocaleString("en-IN")}</p>
          <p className="text-xs text-gray-400 mt-0.5">Gross Billing Amount</p>
        </div>

        <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm hover:shadow transition-shadow">
          <div className="flex items-center justify-between">
            <p className="text-[11px] text-gray-500 uppercase font-black tracking-wider">Avg Bill Value</p>
            <span className="w-8 h-8 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">📊</span>
          </div>
          <p className="text-2xl font-black text-purple-700 mt-2">₹{avgBillAmount.toLocaleString("en-IN")}</p>
          <p className="text-xs text-gray-400 mt-0.5">Per Transaction</p>
        </div>

        <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm hover:shadow transition-shadow">
          <div className="flex items-center justify-between">
            <p className="text-[11px] text-gray-500 uppercase font-black tracking-wider">Cash vs Digital</p>
            <span className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center font-bold text-sm">💳</span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-sm font-black text-gray-800">₹{(cashTotal / 1000).toFixed(1)}k</span>
            <span className="text-xs text-gray-400">Cash /</span>
            <span className="text-sm font-black text-indigo-600">₹{(digitalTotal / 1000).toFixed(1)}k</span>
            <span className="text-xs text-gray-400">Dig</span>
          </div>
          <p className="text-xs text-gray-400 mt-0.5">Payment Split</p>
        </div>

        <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm hover:shadow transition-shadow col-span-2 sm:col-span-1">
          <div className="flex items-center justify-between">
            <p className="text-[11px] text-gray-500 uppercase font-black tracking-wider">Staff Count</p>
            <span className="w-8 h-8 rounded-lg bg-pink-50 text-pink-600 flex items-center justify-center font-bold text-sm">👥</span>
          </div>
          <p className="text-2xl font-black text-pink-600 mt-2">{uniqueStaffNames.length}</p>
          <p className="text-xs text-gray-400 mt-0.5">Active Cashiers</p>
        </div>
      </div>

      {/* Filter Toolbar & Table */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-gray-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-gray-50/40">
          <div>
            <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Filter Staff</label>
            <select
              value={staffFilter}
              onChange={(e) => setStaffFilter(e.target.value)}
              className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm font-medium bg-white outline-none focus:border-[#f187b5] focus:ring-2 focus:ring-pink-100 transition-all"
            >
              <option value="all">All Staff Members ({uniqueStaffNames.length})</option>
              {uniqueStaffNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Date Range</label>
            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm font-medium bg-white outline-none focus:border-[#f187b5] focus:ring-2 focus:ring-pink-100 transition-all"
            >
              <option value="all">All Dates</option>
              <option value="today">Today</option>
              <option value="last7">Last 7 Days</option>
              <option value="last30">Last 30 Days</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Payment Method</label>
            <select
              value={paymentModeFilter}
              onChange={(e) => setPaymentModeFilter(e.target.value)}
              className="w-full px-3 py-2 border border-gray-200 rounded-xl text-sm font-medium bg-white outline-none focus:border-[#f187b5] focus:ring-2 focus:ring-pink-100 transition-all"
            >
              <option value="all">All Payment Methods</option>
              {paymentModes.map((mode) => (
                <option key={mode} value={mode}>
                  {mode}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Search</label>
            <div className="relative">
              <input
                type="text"
                value={billSearch}
                onChange={(e) => setBillSearch(e.target.value)}
                placeholder="Bill no, staff, order ID..."
                className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-xl text-sm font-medium bg-white outline-none focus:border-[#f187b5] focus:ring-2 focus:ring-pink-100 transition-all"
              />
              <svg className="w-4 h-4 text-gray-400 absolute left-3 top-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-gray-50/80 border-b border-gray-100">
              <tr>
                <th className="px-5 py-3.5 text-[10px] font-black text-gray-500 uppercase tracking-wider">Bill No & Order</th>
                <th className="px-5 py-3.5 text-[10px] font-black text-gray-500 uppercase tracking-wider">Staff Cashier</th>
                <th className="px-5 py-3.5 text-[10px] font-black text-gray-500 uppercase tracking-wider">Date & Time</th>
                <th className="px-5 py-3.5 text-[10px] font-black text-gray-500 uppercase tracking-wider">Products / Items</th>
                <th className="px-5 py-3.5 text-[10px] font-black text-gray-500 uppercase tracking-wider">Payment Mode</th>
                <th className="px-5 py-3.5 text-[10px] font-black text-gray-500 uppercase tracking-wider">Total Amount</th>
                <th className="px-5 py-3.5 text-[10px] font-black text-gray-500 uppercase tracking-wider text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredBills.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-sm text-gray-400">
                    <p className="text-base font-bold text-gray-600 mb-1">{loading ? "Loading staff bills..." : "No staff bills found"}</p>
                    {!loading && <p className="text-xs text-gray-400">Bills made in POS by a staff login are listed here.</p>}
                  </td>
                </tr>
              ) : (
                filteredBills.map((bill) => (
                  <tr key={bill.id} className="hover:bg-pink-50/20 transition-colors">
                    <td className="px-5 py-3.5">
                      <div className="font-bold text-gray-900">{bill.billNumber}</div>
                      {bill.orderId && (
                        <div className="text-[11px] font-mono text-gray-400">{bill.orderId}</div>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-sm text-gray-700">
                      <div className="flex items-center gap-2">
                          <span className="w-6 h-6 rounded-full bg-pink-100 text-pink-700 font-bold text-xs flex items-center justify-center">
                            {(bill.staffName || "S")[0]}
                          </span>
                          <span className="font-semibold text-gray-800">{bill.staffName}</span>
                        </div>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-gray-500">
                      <div>{new Date(bill.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</div>
                      <div className="text-[10px] text-gray-400">{new Date(bill.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</div>
                    </td>
                    <td className="px-5 py-3.5 text-sm text-gray-700">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-gray-100 text-gray-700">
                        {bill.numberOfProducts} items
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-sm">
                      <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-bold ${
                            bill.paymentMode?.toLowerCase() === "cash"
                              ? "bg-amber-50 text-amber-700 border border-amber-200/60"
                              : bill.paymentMode?.toLowerCase() === "upi"
                              ? "bg-purple-50 text-purple-700 border border-purple-200/60"
                              : bill.paymentMode?.toLowerCase() === "card"
                              ? "bg-blue-50 text-blue-700 border border-blue-200/60"
                              : "bg-emerald-50 text-emerald-700 border border-emerald-200/60"
                          }`}
                        >
                          {bill.paymentMode}
                        </span>
                    </td>
                    <td className="px-5 py-3.5">
                      <span className="font-black text-gray-900 text-sm">
                          ₹{Number(bill.totalAmount || 0).toLocaleString("en-IN")}
                        </span>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        onClick={() => setSelectedBill(bill)}
                        className="px-3 py-1.5 rounded-xl bg-[#f187b5]/10 text-[#f187b5] text-xs font-bold hover:bg-[#f187b5] hover:text-white transition-all shadow-sm"
                      >
                        View Details
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bill Details Modal */}
      {selectedBill && (
        <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-xl rounded-2xl overflow-hidden shadow-2xl border border-gray-100 animate-in fade-in zoom-in-95 duration-150">
            <div className="p-4 sm:p-5 border-b border-gray-100 flex items-center justify-between bg-gray-50/50">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-pink-100 text-pink-600 flex items-center justify-center font-bold text-sm">
                  🧾
                </span>
                <div>
                  <h3 className="font-black text-gray-800 text-base">Staff Bill Details</h3>
                  <p className="text-xs text-gray-400 font-mono">{selectedBill.billNumber}</p>
                </div>
              </div>
              <button
                onClick={() => setSelectedBill(null)}
                className="w-8 h-8 rounded-full hover:bg-gray-100 flex items-center justify-center text-gray-400 hover:text-gray-600 transition-colors"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="p-5 space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-3 bg-gray-50 p-3.5 rounded-xl border border-gray-100">
                <div>
                  <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">Staff Cashier</span>
                  <span className="font-bold text-gray-800">{selectedBill.staffName}</span>
                </div>
                <div>
                  <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">Payment Mode</span>
                  <span className="font-bold text-emerald-700">{selectedBill.paymentMode}</span>
                </div>
                <div>
                  <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">Created Date</span>
                  <span className="font-semibold text-gray-700">
                    {new Date(selectedBill.createdAt).toLocaleString("en-IN", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                <div>
                  <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">Order Reference</span>
                  <span className="font-mono text-xs font-bold text-gray-600">{selectedBill.orderId || "Direct POS Bill"}</span>
                </div>
              </div>

              <div className="border border-gray-100 rounded-xl overflow-hidden">
                <div className="px-3.5 py-2.5 bg-gray-50 text-xs font-bold text-gray-600 uppercase tracking-wider flex justify-between">
                  <span>Product Item</span>
                  <span>Price</span>
                </div>
                <div className="max-h-56 overflow-y-auto divide-y divide-gray-100">
                  {(selectedBill.items || []).map((item, idx) => (
                    <div key={`${item.productName}-${idx}`} className="px-3.5 py-2.5 flex justify-between items-center hover:bg-gray-50/50">
                      <div>
                        <p className="text-sm font-semibold text-gray-800">{item.productName}</p>
                        <p className="text-xs text-gray-400 font-medium">Quantity: x{item.qty}</p>
                      </div>
                      <span className="font-bold text-gray-900 text-sm">₹{Number(item.price || 0).toLocaleString("en-IN")}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="pt-2 flex justify-between items-center border-t border-gray-100">
                <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">Total Bill Amount</span>
                <p className="text-xl font-black text-gray-900">₹{Number(selectedBill.totalAmount || 0).toLocaleString("en-IN")}</p>
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  onClick={() => setSelectedBill(null)}
                  className="px-5 py-2 text-xs font-bold rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 transition-colors"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default StaffBillReport;

