import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { useReloadOnReturnRequests } from "../../../utils/requestEvents";
import {
  getReturnRequests,
  processReturnRequest,
  ReturnRequest
} from "../../../services/api/admin/adminOrderService";
import { getDeliveryBoys, DeliveryBoy } from "../../../services/api/admin/adminDeliveryService";
import { useToast } from "../../../context/ToastContext";
import { useLiveReload, isLiveRefresh } from "../../../utils/liveData";

export default function AdminReturnRequests() {
  const { showToast } = useToast();
  // Reload quietly when another app changes this data
  useLiveReload(["returns"], () => fetchRequests());
  const [requests, setRequests] = useState<ReturnRequest[]>([]);
  const [deliveryBoys, setDeliveryBoys] = useState<DeliveryBoy[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [selectedDeliveryBoy, setSelectedDeliveryBoy] = useState("");
  // "approve" = first approval (rider optional: picked automatically); "reassign" = change the rider
  const [assignMode, setAssignMode] = useState<"approve" | "reassign">("approve");
  const [viewRequest, setViewRequest] = useState<ReturnRequest | null>(null);

  useEffect(() => {
    fetchRequests();
    fetchDeliveryBoys();
  }, []);
  // A customer just raised a request (or the admin came back to the tab): reload the list
  useReloadOnReturnRequests(() => fetchRequests());

  const fetchRequests = async () => {
    try {
      setLoading(!isLiveRefresh());
      const response = await getReturnRequests({ requestType: "Return", limit: 100 } as any);
      if (response.success) {
        setRequests(response.data);
      }
    } catch (error: any) {
      showToast(error.message || "Failed to fetch return requests", "error");
    } finally {
      setLoading(false);
    }
  };

  const fetchDeliveryBoys = async () => {
    try {
      const response = await getDeliveryBoys({ status: "Active" });
      if (response.success) {
        setDeliveryBoys(response.data);
      }
    } catch (error) {
      console.error("Failed to fetch delivery boys", error);
    }
  };

  const handleAcceptClick = (id: string, mode: "approve" | "reassign" = "approve") => {
    setSelectedRequestId(id);
    setSelectedDeliveryBoy("");
    setAssignMode(mode);
    setShowAssignModal(true);
  };

  const handleConfirmAccept = async () => {
    if (!selectedRequestId) return;
    if (assignMode === "reassign" && !selectedDeliveryBoy) {
      showToast("Choose the delivery partner to give this pickup to", "error");
      return;
    }

    try {
      const response = await processReturnRequest(selectedRequestId, {
        status: "Approved",
        ...(selectedDeliveryBoy ? { deliveryBoyId: selectedDeliveryBoy } : {})
      });

      if (response.success) {
        showToast(assignMode === "reassign" ? "Pickup given to the chosen delivery partner" : "Approved. The pickup was offered to a delivery partner and the customer was told.", "success");
        setShowAssignModal(false);
        setSelectedRequestId(null);
        setSelectedDeliveryBoy("");
        fetchRequests();
      }
    } catch (error: any) {
      showToast(error?.response?.data?.message || error.message || "Failed to process request", "error");
    }
  };

  const handleReject = async (id: string) => {
    const reason = prompt("Enter Rejection Reason:");
    if (!reason) return;

    try {
      const response = await processReturnRequest(id, {
        status: "Rejected",
        rejectionReason: reason
      });

      if (response.success) {
        showToast("Return request rejected", "success");
        fetchRequests();
      }
    } catch (error: any) {
      showToast(error?.response?.data?.message || error.message || "Failed to reject request", "error");
    }
  };

  const filteredRequests = requests.filter(r =>
    (r.orderNumber || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
    (r.userName || "").toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
        <div>
            <h1 className="text-2xl font-bold text-gray-800">Return Requests</h1>
            <p className="text-sm text-gray-500">Manage customer return requests</p>
        </div>

        <div className="flex gap-2">
           <input
             type="text"
             placeholder="Search Order ID or User..."
             className="border rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)]"
             value={searchTerm}
             onChange={(e) => setSearchTerm(e.target.value)}
           />
        </div>
      </div>

      {/* Content */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-gray-50 border-b border-gray-100">
              <tr>
                <th className="px-6 py-3 text-xs font-semibold text-gray-500 uppercase">Order ID</th>
                <th className="px-6 py-3 text-xs font-semibold text-gray-500 uppercase">User</th>
                <th className="px-6 py-3 text-xs font-semibold text-gray-500 uppercase">Product</th>
                <th className="px-6 py-3 text-xs font-semibold text-gray-500 uppercase">Qty</th>
                <th className="px-6 py-3 text-xs font-semibold text-gray-500 uppercase">Reason</th>
                <th className="px-6 py-3 text-xs font-semibold text-gray-500 uppercase">Status</th>
                <th className="px-6 py-3 text-xs font-semibold text-gray-500 uppercase">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-6 py-10 text-center text-gray-500">
                    Loading requests...
                  </td>
                </tr>
              ) : filteredRequests.map((request) => (
                <tr key={request._id} className="hover:bg-gray-50 transition-colors">
                  <td className="px-6 py-4 text-sm font-medium text-gray-900">{request.orderNumber}</td>
                  <td className="px-6 py-4 text-sm text-gray-600">{request.userName}</td>
                  <td className="px-6 py-4 text-sm text-gray-600 truncate max-w-[200px]">{request.productName}</td>
                  <td className="px-6 py-4 text-sm text-gray-600">{request.quantity}</td>
                  <td className="px-6 py-4 text-sm text-gray-600">
                    {request.reason}
                    {request.description && <div className="text-xs text-gray-400 mt-0.5">{request.description}</div>}
                    {request.images && request.images.length > 0 && (
                      <div className="flex gap-1 mt-1">
                        {request.images.map((img) => (
                          <a key={img} href={img} target="_blank" rel="noreferrer" title="Open photo">
                            <img src={img} alt="Customer photo" className="h-10 w-10 rounded border object-cover hover:scale-105 transition-transform" />
                          </a>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-6 py-4">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                        request.status === "Approved" || request.status === "Completed"
                          ? "bg-[var(--primary-alpha-20)] text-[var(--primary-darker)]"
                          : request.status === "Rejected"
                          ? "bg-red-100 text-red-800"
                          : "bg-yellow-100 text-yellow-800"
                      }`}
                    >
                      {request.status}
                    </span>
                    {request.status !== 'Pending' && request.status !== 'Rejected' && request.status !== 'Completed' && (
                      <div className="text-[11px] text-gray-500 mt-1">
                        {request.status === 'Picked Up'
                          ? `Picked up${request.riderName ? ` by ${request.riderName}` : ''}, going to store`
                          : request.riderName
                            ? `${request.status === 'Processing' ? 'Rider coming' : 'Offered to'}: ${request.riderName}`
                            : 'No rider yet — assign one'}
                      </div>
                    )}
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex gap-2">
                       {request.status === 'Pending' && (
                           <>
                             <button
                                onClick={() => handleAcceptClick(request._id)}
                                className="px-3 py-1 bg-[var(--primary-dark)] text-white text-xs rounded hover:bg-[var(--primary-darker)] transition-colors"
                             >
                               Accept
                             </button>
                             <button
                                onClick={() => handleReject(request._id)}
                                className="px-3 py-1 bg-red-600 text-white text-xs rounded hover:bg-red-700 transition-colors"
                             >
                               Reject
                             </button>
                           </>
                       )}
                       {(request.status === 'Approved' || request.status === 'Processing') && (
                           <button
                              onClick={() => handleAcceptClick(request._id, "reassign")}
                              className="px-3 py-1 bg-white border border-gray-300 text-gray-700 text-xs rounded hover:bg-gray-50 transition-colors"
                           >
                             Change rider
                           </button>
                       )}
                       {request.status !== 'Pending' && (
                           <button
                              onClick={() => setViewRequest(request)}
                              className="px-3 py-1 bg-gray-100 text-gray-600 text-xs rounded hover:bg-gray-200 transition-colors"
                           >
                            View
                           </button>
                       )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!loading && filteredRequests.length === 0 && (
              <div className="p-8 text-center text-gray-500">
                  No return requests found.
              </div>
          )}
        </div>
      </div>

      {/* Details Modal */}
      {viewRequest && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 p-4"
          onClick={() => setViewRequest(null)}
        >
          <div
            className="bg-white rounded-xl shadow-xl max-w-lg w-full max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between px-6 py-4 border-b border-gray-100">
              <div>
                <h3 className="text-lg font-bold text-gray-900">{viewRequest.requestType || "Return"} request</h3>
                <p className="text-xs text-gray-500">
                  Order {viewRequest.orderNumber}
                  {viewRequest.requestedAt && ` · ${new Date(viewRequest.requestedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`}
                </p>
              </div>
              <button onClick={() => setViewRequest(null)} className="text-gray-400 hover:text-gray-600 text-2xl leading-none" aria-label="Close">
                ×
              </button>
            </div>

            <div className="px-6 py-4 space-y-4 text-sm">
              <div className="flex gap-3 items-center">
                {viewRequest.productImage && (
                  <img src={viewRequest.productImage} alt="" className="h-14 w-14 rounded border object-cover" />
                )}
                <div>
                  <div className="font-medium text-gray-900">{viewRequest.productName}</div>
                  <div className="text-gray-500 text-xs">
                    {viewRequest.variant ? `${viewRequest.variant} · ` : ""}Qty {viewRequest.quantity}
                    {viewRequest.price ? ` × ₹${viewRequest.price}` : ""}
                    {viewRequest.total ? ` = ₹${viewRequest.total}` : ""}
                  </div>
                </div>
              </div>

              <dl className="grid grid-cols-3 gap-x-3 gap-y-2">
                <dt className="text-gray-500">Status</dt>
                <dd className="col-span-2 font-medium text-gray-900">{viewRequest.status}</dd>
                <dt className="text-gray-500">Customer</dt>
                <dd className="col-span-2 text-gray-900">
                  {viewRequest.userName}
                  {viewRequest.userPhone && (
                    <a href={`tel:${viewRequest.userPhone}`} className="block text-xs text-[var(--primary-dark)]">{viewRequest.userPhone}</a>
                  )}
                </dd>
                <dt className="text-gray-500">Reason</dt>
                <dd className="col-span-2 text-gray-900">{viewRequest.reason}</dd>
                {viewRequest.description && (
                  <>
                    <dt className="text-gray-500">Details</dt>
                    <dd className="col-span-2 text-gray-900 whitespace-pre-line">{viewRequest.description}</dd>
                  </>
                )}
                {viewRequest.riderName && (
                  <>
                    <dt className="text-gray-500">Pickup rider</dt>
                    <dd className="col-span-2 text-gray-900">
                      {viewRequest.riderName}
                      {viewRequest.riderPhone && (
                        <a href={`tel:${viewRequest.riderPhone}`} className="block text-xs text-[var(--primary-dark)]">{viewRequest.riderPhone}</a>
                      )}
                    </dd>
                  </>
                )}
                {viewRequest.rejectionReason && (
                  <>
                    <dt className="text-gray-500">Rejected because</dt>
                    <dd className="col-span-2 text-red-700">{viewRequest.rejectionReason}</dd>
                  </>
                )}
                {typeof viewRequest.refundAmount === "number" && viewRequest.refundAmount > 0 && (
                  <>
                    <dt className="text-gray-500">Refund</dt>
                    <dd className="col-span-2 text-gray-900">₹{viewRequest.refundAmount}</dd>
                  </>
                )}
                {viewRequest.processedAt && (
                  <>
                    <dt className="text-gray-500">Processed</dt>
                    <dd className="col-span-2 text-gray-900">
                      {new Date(viewRequest.processedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                    </dd>
                  </>
                )}
              </dl>

              {viewRequest.images && viewRequest.images.length > 0 && (
                <div>
                  <div className="text-gray-500 mb-1">Customer photos</div>
                  <div className="flex flex-wrap gap-2">
                    {viewRequest.images.map((img) => (
                      <a key={img} href={img} target="_blank" rel="noreferrer" title="Open photo">
                        <img src={img} alt="Customer photo" className="h-20 w-20 rounded border object-cover" />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex gap-3 px-6 py-4 border-t border-gray-100">
              {viewRequest.orderId && (
                <Link
                  to={`/admin/orders/${viewRequest.orderId}`}
                  className="flex-1 text-center px-4 py-2 border rounded-lg text-gray-700 hover:bg-gray-50 font-medium"
                >
                  Open order
                </Link>
              )}
              <button
                onClick={() => setViewRequest(null)}
                className="flex-1 px-4 py-2 bg-[var(--primary-dark)] text-white rounded-lg hover:bg-[var(--primary-darker)] font-medium"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Assign Modal */}
      {showAssignModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6">
            <h3 className="text-lg font-bold text-gray-900 mb-1">{assignMode === "reassign" ? "Change pickup rider" : "Approve & schedule pickup"}</h3>
            <p className="text-xs text-gray-500 mb-4">
              The rider gets a popup to accept or decline. The customer gets a pickup code to give the rider, and the store gets a handover code.
            </p>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Delivery partner</label>
                <select
                  className="w-full border rounded-lg px-3 py-2 focus:ring-2 focus:ring-[var(--primary-color)] outline-none"
                  value={selectedDeliveryBoy}
                  onChange={(e) => setSelectedDeliveryBoy(e.target.value)}
                >
                  <option value="">{assignMode === "reassign" ? "Select delivery partner" : "Automatic — rider who delivered it, else nearest online"}</option>
                  {deliveryBoys.map(db => (
                    <option key={db._id} value={db._id}>{db.name} ({db.city})</option>
                  ))}
                </select>
              </div>
              <div className="flex gap-3 mt-6">
                <button
                  onClick={() => setShowAssignModal(false)}
                  className="flex-1 px-4 py-2 border rounded-lg text-gray-600 hover:bg-gray-50 font-medium"
                >
                  Cancel
                </button>
                <button
                  onClick={handleConfirmAccept}
                  className="flex-1 px-4 py-2 bg-[var(--primary-dark)] text-white rounded-lg hover:bg-[var(--primary-darker)] font-medium disabled:opacity-50"
                  disabled={assignMode === "reassign" && !selectedDeliveryBoy}
                >
                  {assignMode === "reassign" ? "Give pickup" : "Confirm & Approve"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
