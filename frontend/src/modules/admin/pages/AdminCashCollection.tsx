import { useEffect, useState } from "react";
import { toast } from 'react-hot-toast';
import {
  CashCollection,
  createCashCollection,
  DeliveryBoy,
  getCashCollections,
  getDeliveryBoys,
} from '../../../services/api/admin/adminDeliveryService';
import { useLiveReload } from '../../../utils/liveData';

const EMPTY_FORM = { deliveryBoyId: '', orderId: '', amount: '', remark: '' };
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

export default function AdminCashCollection() {
  const [cashCollections, setCashCollections] = useState<CashCollection[]>([]);
  const [deliveryBoys, setDeliveryBoys] = useState<DeliveryBoy[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [selectedDeliveryBoy, setSelectedDeliveryBoy] = useState("all");
  const [entriesPerPage, setEntriesPerPage] = useState(10);
  const [searchTerm, setSearchTerm] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [showModal, setShowModal] = useState(false);
  const [newCollection, setNewCollection] = useState(EMPTY_FORM);

  const loadCollections = async () => {
    try {
      const response = await getCashCollections({
        limit: 1000,
        fromDate: fromDate ? new Date(`${fromDate}T00:00:00`).toISOString() : undefined,
        toDate: toDate ? new Date(`${toDate}T23:59:59.999`).toISOString() : undefined,
      });
      setCashCollections(response.data || []);
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Could not load the cash collections');
    } finally {
      setLoading(false);
    }
  };

  // The cash each rider holds is shown in the form, so it is refreshed together with the list
  const loadDeliveryBoys = async () => {
    try {
      const response = await getDeliveryBoys({ limit: 1000 });
      setDeliveryBoys(response.data || []);
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Could not load the delivery boys');
    }
  };

  useEffect(() => {
    void loadCollections();
  }, [fromDate, toDate]);
  useEffect(() => {
    void loadDeliveryBoys();
  }, []);
  useLiveReload(['wallet', 'riders'], () => {
    void loadCollections();
    void loadDeliveryBoys();
  });

  const chosenRider = deliveryBoys.find((boy) => boy._id === newCollection.deliveryBoyId);

  const handleAddCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await createCashCollection({
        deliveryBoyId: newCollection.deliveryBoyId,
        orderId: newCollection.orderId.trim(),
        amount: Number(newCollection.amount),
        remark: newCollection.remark.trim() || undefined,
      });
      setShowModal(false);
      setNewCollection(EMPTY_FORM);
      toast.success('Cash collection added successfully');
      void loadCollections();
      void loadDeliveryBoys();
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Could not save the cash collection');
    } finally {
      setSaving(false);
    }
  };

  const filteredCollections = cashCollections.filter((item) => {
    const term = searchTerm.trim().toLowerCase();
    const matchesSearch =
      !term ||
      [item.deliveryBoyName, item.orderNumber, item.remark].some((text) => (text || '').toLowerCase().includes(term));
    return matchesSearch && (selectedDeliveryBoy === 'all' || item.deliveryBoyId === selectedDeliveryBoy);
  });

  const handleExport = () => {
    const cell = (value: unknown) => {
      const text = String(value ?? '');
      // A leading = + - @ would run as a formula in Excel
      return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
    };
    const lines = [
      ['Name', 'Order ID', 'Order Total', 'Amount', 'Remark', 'Collected By', 'Date Time'],
      ...filteredCollections.map((c) => [
        c.deliveryBoyName, c.orderNumber, c.total, c.amount, c.remark, c.collectedBy, when(c.collectedAt),
      ]),
    ].map((row) => row.map(cell).join(','));
    const url = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'cash-collections.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const totalPages = Math.ceil(filteredCollections.length / entriesPerPage);
  const startIndex = (currentPage - 1) * entriesPerPage;
  const endIndex = startIndex + entriesPerPage;
  const displayedCollections = filteredCollections.slice(startIndex, endIndex);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-t-lg px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-4" style={{ backgroundColor: 'var(--primary-color)' }}>
        <h1 className="text-white text-xl font-bold">Delivery Boy Cash Collection List</h1>
         <button
          onClick={() => setShowModal(true)}
          className="bg-white text-[var(--primary-color)] px-4 py-2 rounded-lg text-sm font-bold shadow-sm hover:bg-neutral-50 transition-colors flex items-center gap-2"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="5" x2="12" y2="19"></line>
            <line x1="5" y1="12" x2="19" y2="12"></line>
          </svg>
          Add Cash Collection
        </button>
      </div>

      {/* Main Content */}
      <div className="bg-white rounded-lg shadow-sm border border-neutral-200">
        {/* Filters */}
        <div className="p-4 border-b border-neutral-200 space-y-4">
           <div className="flex flex-wrap items-center gap-4">
               {/* Date Range */}
              <div className="flex items-center gap-2">
                 <span className="text-sm font-medium text-neutral-600">From Date</span>
                 <input
                   type="date"
                   value={fromDate}
                   onChange={(e) => {setFromDate(e.target.value); setCurrentPage(1);}}
                   className="px-3 py-2 border border-neutral-300 rounded text-sm focus:outline-none focus:border-[var(--primary-color)]"
                 />
                 <span className="text-sm font-medium text-neutral-600">To Date</span>
                 <input
                   type="date"
                   value={toDate}
                   onChange={(e) => {setToDate(e.target.value); setCurrentPage(1);}}
                   className="px-3 py-2 border border-neutral-300 rounded text-sm focus:outline-none focus:border-[var(--primary-color)]"
                 />
              </div>
                <button
                    onClick={() => {setFromDate(''); setToDate('');}}
                    className="bg-neutral-800 text-white px-3 py-2 rounded text-sm hover:bg-neutral-700">
                    Clear
                </button>

                 {/* Delivery Boy Filter */}
                <select
                  value={selectedDeliveryBoy}
                  onChange={(e) => {setSelectedDeliveryBoy(e.target.value); setCurrentPage(1);}}
                  className="px-3 py-2 border border-neutral-300 rounded text-sm focus:outline-none focus:border-[var(--primary-color)] min-w-[150px]"
                >
                  <option value="all">All Delivery Boys</option>
                  {deliveryBoys.map(boy => (
                    <option key={boy._id} value={boy._id}>{boy.name}</option>
                  ))}
                </select>

           </div>

            <div className="flex flex-wrap items-center justify-between gap-4 mt-4">
                 <div className="flex items-center gap-2">
                    <span className="text-sm text-neutral-600">Per Page</span>
                    <select
                      value={entriesPerPage}
                      onChange={(e) => {setEntriesPerPage(Number(e.target.value)); setCurrentPage(1);}}
                      className="px-2 py-1 border border-neutral-300 rounded text-sm focus:outline-none focus:border-[var(--primary-color)]"
                    >
                      <option value={10}>10</option>
                      <option value={20}>20</option>
                      <option value={50}>50</option>
                    </select>
                 </div>

                 <div className="flex items-center gap-2">
                     <button
                      onClick={handleExport}
                      disabled={filteredCollections.length === 0}
                      className="text-white px-4 py-2 rounded text-sm flex items-center gap-2 transition-colors mr-2 disabled:opacity-50"
                      style={{ backgroundColor: 'var(--primary-color)' }}
                    >
                      Export
                       <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                        <polyline points="7 10 12 15 17 10"></polyline>
                        <line x1="12" y1="15" x2="12" y2="3"></line>
                      </svg>
                    </button>

                    <input
                      type="text"
                      placeholder="Search..."
                      value={searchTerm}
                      onChange={(e) => {setSearchTerm(e.target.value); setCurrentPage(1);}}
                      className="px-3 py-2 border border-neutral-300 rounded text-sm focus:outline-none focus:border-[var(--primary-color)]"
                    />
                 </div>
            </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px]">
            <thead className="bg-neutral-50 border-b border-neutral-200">
               <tr>
                {['Name', 'Order ID', 'Order Total', 'Amount', 'Remark', 'Collected By', 'Date Time'].map((header) => (
                  <th key={header} className="px-6 py-3 text-left text-xs font-bold text-neutral-600 uppercase tracking-wider">
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
             {displayedCollections.length > 0 ? (
                displayedCollections.map((item) => (
                  <tr key={item._id} className="hover:bg-neutral-50 transition-colors">
                     <td className="px-6 py-4 text-sm text-neutral-900 font-medium">{item.deliveryBoyName}</td>
                     <td className="px-6 py-4 text-sm text-neutral-600">{item.orderNumber || '-'}</td>
                     <td className="px-6 py-4 text-sm text-neutral-900 font-medium">₹{Number(item.total || 0).toFixed(2)}</td>
                     <td className="px-6 py-4 text-sm font-bold text-neutral-900">₹{Number(item.amount || 0).toFixed(2)}</td>
                     <td className="px-6 py-4 text-sm text-neutral-600 max-w-xs truncate">{item.remark || '-'}</td>
                     <td className="px-6 py-4 text-sm text-neutral-600">{item.collectedBy}</td>
                     <td className="px-6 py-4 text-sm text-neutral-600">{when(item.collectedAt)}</td>
                  </tr>
                ))
              ) : (
                <tr>
                   <td colSpan={7} className="px-6 py-8 text-center text-sm text-neutral-500">
                    {loading ? 'Loading...' : 'No cash collected yet'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Footer / Pagination */}
        <div className="px-6 py-4 border-t border-neutral-200 flex items-center justify-between">
           <div className="text-sm text-neutral-600">
             Showing {filteredCollections.length ? startIndex + 1 : 0} to {Math.min(endIndex, filteredCollections.length)} of {filteredCollections.length} entries
           </div>

           <div className="flex gap-2">
             <button
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="px-3 py-1 border border-neutral-300 rounded text-sm disabled:opacity-50 hover:bg-neutral-50"
             >
               Previous
             </button>
             <button
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages || totalPages === 0}
                className="px-3 py-1 border border-neutral-300 rounded text-sm disabled:opacity-50 hover:bg-neutral-50"
             >
               Next
             </button>
           </div>
        </div>
      </div>

       {/* Add Cash Collection Modal */}
       {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
           <div className="bg-white rounded-lg shadow-xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in duration-200">
              {/* Modal Header */}
              <div className="px-6 py-4 border-b border-neutral-100 flex items-center justify-between" style={{ backgroundColor: 'var(--primary-color)' }}>
                  <h3 className="font-bold text-white">Add Cash Collection</h3>
                  <button onClick={() => setShowModal(false)} className="text-white hover:bg-white/20 rounded-full p-1 transition-colors">
                     <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                       <line x1="18" y1="6" x2="6" y2="18"></line>
                       <line x1="6" y1="6" x2="18" y2="18"></line>
                     </svg>
                  </button>
              </div>

               {/* Modal Body */}
               <form onSubmit={handleAddCollection} className="p-6 space-y-4">
                   <div>
                       <label className="block text-sm font-bold text-neutral-700 mb-1">Select Delivery Boy <span className="text-red-500">*</span></label>
                       <select
                          value={newCollection.deliveryBoyId}
                          onChange={(e) => setNewCollection({...newCollection, deliveryBoyId: e.target.value})}
                          className="w-full px-3 py-2 border border-neutral-300 rounded focus:outline-none focus:border-[var(--primary-color)]"
                          required
                       >
                         <option value="">Select Delivery Boy</option>
                         {deliveryBoys.map(boy => (
                            <option key={boy._id} value={boy._id}>{boy.name} (holds ₹{boy.cashCollected || 0})</option>
                         ))}
                       </select>
                    </div>

                    <div>
                       <label className="block text-sm font-bold text-neutral-700 mb-1">Order ID <span className="text-red-500">*</span></label>
                       <input
                          type="text"
                          value={newCollection.orderId}
                          onChange={(e) => setNewCollection({...newCollection, orderId: e.target.value})}
                          className="w-full px-3 py-2 border border-neutral-300 rounded focus:outline-none focus:border-[var(--primary-color)]"
                          placeholder="ORD..."
                          required
                       />
                    </div>

                    <div>
                       <label className="block text-sm font-bold text-neutral-700 mb-1">Collected Amount <span className="text-red-500">*</span></label>
                       <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          max={chosenRider ? chosenRider.cashCollected || 0 : undefined}
                          value={newCollection.amount}
                          onChange={(e) => setNewCollection({...newCollection, amount: e.target.value})}
                          className="w-full px-3 py-2 border border-neutral-300 rounded focus:outline-none focus:border-[var(--primary-color)]"
                          required
                       />
                       {chosenRider && (
                         <p className="text-xs text-neutral-500 mt-1">{chosenRider.name} holds ₹{chosenRider.cashCollected || 0} in cash</p>
                       )}
                    </div>

                    <div>
                       <label className="block text-sm font-bold text-neutral-700 mb-1">Remark</label>
                       <textarea
                          value={newCollection.remark}
                          onChange={(e) => setNewCollection({...newCollection, remark: e.target.value})}
                          className="w-full px-3 py-2 border border-neutral-300 rounded focus:outline-none focus:border-[var(--primary-color)]"
                          rows={2}
                          placeholder="Optional remark"
                       />
                    </div>

                    <div className="flex justify-end gap-3 pt-4">
                       <button
                         type="button"
                         onClick={() => setShowModal(false)}
                         className="px-4 py-2 text-sm font-medium text-neutral-600 bg-neutral-100 hover:bg-neutral-200 rounded transition-colors"
                       >
                         Cancel
                       </button>
                       <button
                         type="submit"
                         disabled={saving}
                         className="px-4 py-2 text-sm font-bold text-white rounded shadow-md transition-colors"
                         style={{ backgroundColor: 'var(--primary-color)' }}
                       >
                         {saving ? 'Saving...' : 'Submit'}
                       </button>
                    </div>
               </form>
           </div>
        </div>
       )}

    </div>
  );
}
