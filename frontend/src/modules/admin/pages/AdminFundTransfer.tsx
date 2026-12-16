import { useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import {
  createFundTransfer,
  DeliveryBoy,
  FundTransfer,
  getDeliveryBoys,
  getFundTransfers,
} from '../../../services/api/admin/adminDeliveryService';
import { useLiveReload, isLiveRefresh } from '../../../utils/liveData';
import { downloadCsv } from '../../../utils/shareLink';

const today = () => new Date().toISOString().split('T')[0];
const EMPTY_FORM = { deliveryBoy: '', amount: '', type: 'Credit' as 'Credit' | 'Debit', method: 'Online' as 'Cash' | 'Online', message: '', date: today() };
const EMPTY_FILTERS = { from: '', to: '', deliveryBoy: 'all', method: 'all' };
const money = (n: number) => `₹${Number(n || 0).toFixed(2)}`;
const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

export default function AdminFundTransfer() {
  const [deliveryBoys, setDeliveryBoys] = useState<DeliveryBoy[]>([]);
  const [rows, setRows] = useState<FundTransfer[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // Filters typed in the bar apply when Filter is pressed; Reset clears them
  const [draft, setDraft] = useState(EMPTY_FILTERS);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [searchTerm, setSearchTerm] = useState('');
  const [entriesPerPage, setEntriesPerPage] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);

  const query = (page: number, limit: number) => ({
    page,
    limit,
    from: filters.from || undefined,
    to: filters.to || undefined,
    deliveryBoy: filters.deliveryBoy !== 'all' ? filters.deliveryBoy : undefined,
    method: filters.method !== 'all' ? filters.method : undefined,
    search: searchTerm.trim() || undefined,
  });

  const loadTransfers = async () => {
    setLoading(!isLiveRefresh());
    try {
      const res = await getFundTransfers(query(currentPage, entriesPerPage));
      setRows(res.data || []);
      setTotal(res.pagination?.total ?? (res.data || []).length);
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Could not load fund transfers');
    } finally {
      setLoading(false);
    }
  };

  const loadDeliveryBoys = async () => {
    try {
      const res = await getDeliveryBoys({ limit: 1000 });
      setDeliveryBoys(res.data || []);
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Could not load the delivery boys');
    }
  };

  useEffect(() => { void loadDeliveryBoys(); }, []);
  useEffect(() => {
    const t = setTimeout(() => void loadTransfers(), searchTerm ? 300 : 0);
    return () => clearTimeout(t);
  }, [filters, searchTerm, currentPage, entriesPerPage]);
  useLiveReload(['wallet', 'riders'], () => {
    void loadTransfers();
    void loadDeliveryBoys();
  }, { paused: showModal });

  const chosenRider = deliveryBoys.find((b) => b._id === form.deliveryBoy);

  const applyFilters = () => { setCurrentPage(1); setFilters(draft); };
  const resetFilters = () => { setCurrentPage(1); setDraft(EMPTY_FILTERS); setFilters(EMPTY_FILTERS); setSearchTerm(''); };

  const handleExport = async () => {
    try {
      const res = await getFundTransfers(query(1, 500));
      const list = res.data || [];
      if (list.length === 0) return toast.error('Nothing to export');
      downloadCsv(
        `fund-transfers-${today()}`,
        ['Name', 'Mobile', 'Opening Balance', 'Closing Balance', 'Amount', 'Type', 'Method', 'Message', 'Date'],
        list.map((t) => [t.deliveryBoy?.name || '', t.deliveryBoy?.mobile || '', t.openingBalance, t.closingBalance, t.amount, t.type, t.method, t.message || '', day(t.date)])
      );
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Could not export');
    }
  };

  const handleAddTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const amount = Number(form.amount);
    if (!form.deliveryBoy) return toast.error('Please select a delivery boy');
    if (!Number.isFinite(amount) || amount <= 0) return toast.error('Amount must be greater than 0');
    if (form.type === 'Debit' && chosenRider && amount > Number(chosenRider.balance || 0)) {
      return toast.error(`Only ${money(chosenRider.balance)} is in this rider's balance`);
    }
    setSaving(true);
    try {
      await createFundTransfer({
        deliveryBoy: form.deliveryBoy,
        amount,
        type: form.type,
        method: form.method,
        message: form.message.trim() || undefined,
        date: form.date,
      });
      toast.success('Fund transfer saved');
      setShowModal(false);
      setForm(EMPTY_FORM);
      setCurrentPage(1);
      await Promise.all([loadTransfers(), loadDeliveryBoys()]);
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Could not save the fund transfer');
    } finally {
      setSaving(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / entriesPerPage));
  const startIndex = (currentPage - 1) * entriesPerPage;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-t-lg px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-4" style={{ backgroundColor: 'var(--primary-color)' }}>
        <h1 className="text-white text-xl font-bold">View Fund Transfer</h1>
        <button
          onClick={() => setShowModal(true)}
          className="bg-white text-[var(--primary-color)] px-4 py-2 rounded-lg text-sm font-bold shadow-sm hover:bg-neutral-50 transition-colors flex items-center gap-2"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="5" x2="12" y2="19"></line>
            <line x1="5" y1="12" x2="19" y2="12"></line>
          </svg>
          Add Fund Transfer
        </button>
      </div>

      <div className="bg-white rounded-lg shadow-sm border border-neutral-200">
        {/* Filters */}
        <div className="p-4 border-b border-neutral-200 space-y-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-neutral-600">From Date</span>
              <input type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })}
                className="px-3 py-2 border border-neutral-300 rounded text-sm focus:outline-none focus:border-[var(--primary-color)]" />
              <span className="text-sm font-medium text-neutral-600">To Date</span>
              <input type="date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })}
                className="px-3 py-2 border border-neutral-300 rounded text-sm focus:outline-none focus:border-[var(--primary-color)]" />
            </div>

            <select value={draft.deliveryBoy} onChange={(e) => setDraft({ ...draft, deliveryBoy: e.target.value })}
              className="px-3 py-2 border border-neutral-300 rounded text-sm focus:outline-none focus:border-[var(--primary-color)] min-w-[150px]">
              <option value="all">All Delivery Boy</option>
              {deliveryBoys.map((boy) => <option key={boy._id} value={boy._id}>{boy.name}</option>)}
            </select>

            <select value={draft.method} onChange={(e) => setDraft({ ...draft, method: e.target.value })}
              className="px-3 py-2 border border-neutral-300 rounded text-sm focus:outline-none focus:border-[var(--primary-color)] min-w-[120px]">
              <option value="all">All Methods</option>
              <option value="Cash">Cash</option>
              <option value="Online">Online</option>
            </select>

            <button onClick={applyFilters} className="bg-neutral-800 text-white px-4 py-2 rounded text-sm hover:bg-neutral-700">Filter</button>
            <button onClick={resetFilters} className="bg-neutral-200 text-neutral-700 px-4 py-2 rounded text-sm hover:bg-neutral-300">Reset</button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 mt-4">
            <div className="flex items-center gap-2">
              <span className="text-sm text-neutral-600">Per Page</span>
              <select value={entriesPerPage} onChange={(e) => { setCurrentPage(1); setEntriesPerPage(Number(e.target.value)); }}
                className="px-2 py-1 border border-neutral-300 rounded text-sm focus:outline-none focus:border-[var(--primary-color)]">
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <input type="text" placeholder="Search name, mobile, message..." value={searchTerm}
                onChange={(e) => { setCurrentPage(1); setSearchTerm(e.target.value); }}
                className="px-3 py-2 border border-neutral-300 rounded text-sm focus:outline-none focus:border-[var(--primary-color)]" />
              <button onClick={handleExport} className="text-white px-4 py-2 rounded text-sm flex items-center gap-2 transition-colors" style={{ backgroundColor: 'var(--primary-color)' }}>
                Export
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                  <polyline points="7 10 12 15 17 10"></polyline>
                  <line x1="12" y1="15" x2="12" y2="3"></line>
                </svg>
              </button>
            </div>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-neutral-50 border-b border-neutral-200">
              <tr>
                {['#', 'Name', 'Mobile', 'Opening Balance', 'Closing Balance', 'Amount', 'Type', 'Method', 'Message', 'Date'].map((header) => (
                  <th key={header} className="px-6 py-3 text-left text-xs font-bold text-neutral-600 uppercase tracking-wider">{header}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {loading ? (
                <tr><td colSpan={10} className="px-6 py-8 text-center text-sm text-neutral-500">Loading…</td></tr>
              ) : rows.length > 0 ? (
                rows.map((item, i) => (
                  <tr key={item._id} className="hover:bg-neutral-50 transition-colors">
                    <td className="px-6 py-4 text-sm text-neutral-900 font-medium">{startIndex + i + 1}</td>
                    <td className="px-6 py-4 text-sm text-neutral-900">{item.deliveryBoy?.name || 'Removed rider'}</td>
                    <td className="px-6 py-4 text-sm text-neutral-600">{item.deliveryBoy?.mobile || '-'}</td>
                    <td className="px-6 py-4 text-sm text-neutral-900">{money(item.openingBalance)}</td>
                    <td className="px-6 py-4 text-sm text-neutral-900">{money(item.closingBalance)}</td>
                    <td className="px-6 py-4 text-sm font-bold text-neutral-900">{money(item.amount)}</td>
                    <td className="px-6 py-4">
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${item.type === 'Credit' ? 'bg-[var(--primary-alpha-20)] text-[var(--primary-darker)]' : 'bg-red-100 text-red-800'}`}>
                        {item.type}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-sm text-neutral-600">{item.method}</td>
                    <td className="px-6 py-4 text-sm text-neutral-600 max-w-xs truncate" title={item.message}>{item.message || '-'}</td>
                    <td className="px-6 py-4 text-sm text-neutral-600">{day(item.date)}</td>
                  </tr>
                ))
              ) : (
                <tr><td colSpan={10} className="px-6 py-8 text-center text-sm text-neutral-500">No fund transfers yet</td></tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-6 py-4 border-t border-neutral-200 flex items-center justify-between">
          <div className="text-sm text-neutral-600">
            Showing {total === 0 ? 0 : startIndex + 1} to {Math.min(startIndex + entriesPerPage, total)} of {total} entries
          </div>
          <div className="flex gap-2">
            <button onClick={() => setCurrentPage((p) => Math.max(1, p - 1))} disabled={currentPage === 1}
              className="px-3 py-1 border border-neutral-300 rounded text-sm disabled:opacity-50 hover:bg-neutral-50">Previous</button>
            <button onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))} disabled={currentPage >= totalPages}
              className="px-3 py-1 border border-neutral-300 rounded text-sm disabled:opacity-50 hover:bg-neutral-50">Next</button>
          </div>
        </div>
      </div>

      {/* Add Fund Transfer Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-6 py-4 border-b border-neutral-100 flex items-center justify-between" style={{ backgroundColor: 'var(--primary-color)' }}>
              <h3 className="font-bold text-white">Add Fund Transfer</h3>
              <button onClick={() => setShowModal(false)} className="text-white hover:bg-white/20 rounded-full p-1 transition-colors" aria-label="Close">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18"></line>
                  <line x1="6" y1="6" x2="18" y2="18"></line>
                </svg>
              </button>
            </div>

            <form onSubmit={handleAddTransfer} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-bold text-neutral-700 mb-1">Select Delivery Boy <span className="text-red-500">*</span></label>
                <select value={form.deliveryBoy} onChange={(e) => setForm({ ...form, deliveryBoy: e.target.value })} required
                  className="w-full px-3 py-2 border border-neutral-300 rounded focus:outline-none focus:border-[var(--primary-color)]">
                  <option value="">Select Delivery Boy</option>
                  {deliveryBoys.map((boy) => <option key={boy._id} value={boy._id}>{boy.name} ({boy.mobile})</option>)}
                </select>
                {chosenRider && (
                  <p className="mt-1 text-xs text-neutral-500">Current balance: <b>{money(chosenRider.balance)}</b> · Cash in hand: {money(chosenRider.cashCollected)}</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-bold text-neutral-700 mb-1">Type <span className="text-red-500">*</span></label>
                  <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as 'Credit' | 'Debit' })}
                    className="w-full px-3 py-2 border border-neutral-300 rounded focus:outline-none focus:border-[var(--primary-color)]">
                    <option value="Credit">Credit (add to balance)</option>
                    <option value="Debit">Debit (take from balance)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-bold text-neutral-700 mb-1">Method</label>
                  <select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value as 'Cash' | 'Online' })}
                    className="w-full px-3 py-2 border border-neutral-300 rounded focus:outline-none focus:border-[var(--primary-color)]">
                    <option value="Online">Online</option>
                    <option value="Cash">Cash</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-bold text-neutral-700 mb-1">Amount <span className="text-red-500">*</span></label>
                <input type="number" min="0.01" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required
                  placeholder="Enter amount"
                  className="w-full px-3 py-2 border border-neutral-300 rounded focus:outline-none focus:border-[var(--primary-color)]" />
                {chosenRider && Number(form.amount) > 0 && (
                  <p className="mt-1 text-xs text-neutral-500">
                    New balance: {money(Number(chosenRider.balance || 0) + (form.type === 'Credit' ? 1 : -1) * Number(form.amount))}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-sm font-bold text-neutral-700 mb-1">Message</label>
                <textarea value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} rows={3} maxLength={500}
                  placeholder="Enter a message or remark"
                  className="w-full px-3 py-2 border border-neutral-300 rounded focus:outline-none focus:border-[var(--primary-color)]" />
              </div>

              <div>
                <label className="block text-sm font-bold text-neutral-700 mb-1">Date <span className="text-red-500">*</span></label>
                <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required
                  className="w-full px-3 py-2 border border-neutral-300 rounded focus:outline-none focus:border-[var(--primary-color)]" />
              </div>

              <div className="flex justify-end gap-3 pt-4">
                <button type="button" onClick={() => setShowModal(false)}
                  className="px-4 py-2 text-sm font-medium text-neutral-600 bg-neutral-100 hover:bg-neutral-200 rounded transition-colors">Cancel</button>
                <button type="submit" disabled={saving}
                  className="px-4 py-2 text-sm font-bold text-white rounded shadow-md transition-colors disabled:opacity-60" style={{ backgroundColor: 'var(--primary-color)' }}>
                  {saving ? 'Saving…' : 'Submit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
