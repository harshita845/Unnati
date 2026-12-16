import { useNavigate } from 'react-router-dom';
import { useCallback, useEffect, useState } from 'react';
import DeliveryHeader from '../components/DeliveryHeader';
import DeliveryBottomNav from '../components/DeliveryBottomNav';
import {
  getReturnTasks,
  rejectReturnTask,
  ReturnTask,
  updateReturnTaskStatus,
} from '../../../services/api/delivery/deliveryService';
import { useToast } from '../../../context/ToastContext';
import { RETURN_TASKS_CHANGED_EVENT } from '../hooks/useDeliveryReturnTaskAlerts';
import { useLiveReload, isLiveRefresh } from '../../../utils/liveData';

/**
 * A return / replacement pickup, step by step:
 *   Assigned  → Accept or Decline
 *   Accepted  → go to the customer, enter the 4-digit pickup code the customer shows you
 *   Picked Up → take the item to the store, enter the store's 4-digit handover code
 */

const mapsLink = (lat?: number, lng?: number, text?: string) =>
  lat && lng
    ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
    : text
      ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(text)}`
      : '';

const stepLabel = (task: ReturnTask) => {
  if (task.status === 'Assigned') return 'New — accept or decline';
  if (task.requestType === 'Replacement') {
    if (task.status === 'Accepted') return 'Collect new item at store';
    if (task.status === 'In Transit') return 'Swap at customer';
    return 'Return old item to store';
  }
  return task.status === 'Accepted' ? 'Go to customer' : 'Take to store';
};

function CodeEntry({
  label,
  hint,
  buttonText,
  onSubmit,
}: {
  label: string;
  hint: string;
  buttonText: string;
  onSubmit: (code: string) => Promise<void>;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="w-full">
      <label className="block text-xs font-semibold text-neutral-700 mb-1">{label}</label>
      <p className="text-[11px] text-neutral-500 mb-2">{hint}</p>
      <div className="flex gap-2">
        <input
          inputMode="numeric"
          maxLength={4}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
          placeholder="• • • •"
          className="w-28 text-center tracking-[0.4em] text-lg font-bold border border-neutral-300 rounded-lg py-2 focus:outline-none focus:ring-2 focus:ring-orange-400"
        />
        <button
          disabled={code.length !== 4 || busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onSubmit(code);
              setCode('');
            } finally {
              setBusy(false);
            }
          }}
          className="flex-1 py-2 bg-neutral-900 text-white rounded-lg text-sm font-semibold disabled:opacity-40"
        >
          {busy ? 'Checking…' : buttonText}
        </button>
      </div>
    </div>
  );
}

export default function DeliveryReturnOrders() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  // Reload quietly when another app changes this data
  useLiveReload(['returns'], () => fetchTasks(true));
  const [tasks, setTasks] = useState<ReturnTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'Return' | 'Replacement'>('Return');

  const fetchTasks = useCallback(async (quiet = false) => {
    try {
      if (!quiet) setLoading(!isLiveRefresh());
      const data = await getReturnTasks();
      setTasks(data);
      setError('');
    } catch (err: any) {
      if (!quiet) setError(err.message || 'Failed to load return tasks');
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchTasks();
    // A new pickup was offered (popup), or one was accepted from the popup
    const refresh = () => void fetchTasks(true);
    window.addEventListener(RETURN_TASKS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(RETURN_TASKS_CHANGED_EVENT, refresh);
  }, [fetchTasks]);

  const run = async (taskId: string, action: () => Promise<any>) => {
    setBusyId(taskId);
    try {
      const response = await action();
      showToast(response?.message || 'Updated', 'success');
      await fetchTasks(true);
      window.dispatchEvent(new CustomEvent(RETURN_TASKS_CHANGED_EVENT));
    } catch (err: any) {
      showToast(err.message || 'Failed to update', 'error');
      throw err;
    } finally {
      setBusyId(null);
    }
  };

  const filteredTasks = tasks.filter((t) => t.requestType === activeTab);
  const count = (type: string) => tasks.filter((t) => t.requestType === type).length;

  if (loading) {
    return (
      <div className="min-h-screen bg-neutral-100 flex items-center justify-center pb-20">
        <p className="text-neutral-500 font-medium">Loading tasks...</p>
        <DeliveryBottomNav />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-neutral-100 pb-20">
      <DeliveryHeader />
      <div className="px-4 py-4">
        <div className="flex items-center mb-4">
          <button onClick={() => navigate(-1)} className="mr-3 p-2 hover:bg-neutral-200 rounded-full transition-colors" aria-label="Back">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <path d="M15 18L9 12L15 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <h2 className="text-neutral-900 text-xl font-semibold">Return pickups</h2>
        </div>

        <div className="flex p-1 bg-white rounded-xl mb-4 border border-neutral-200">
          {(['Return', 'Replacement'] as const).map((tab) => (
            <button
              key={tab}
              className={`flex-1 py-2 text-sm font-medium rounded-lg transition-all ${activeTab === tab ? 'bg-orange-100 text-orange-700 shadow-sm' : 'text-neutral-500'}`}
              onClick={() => setActiveTab(tab)}
            >
              {tab === 'Return' ? 'Returns' : 'Replacements'}
              {count(tab) > 0 && <span className="ml-1 text-[11px] font-bold">({count(tab)})</span>}
            </button>
          ))}
        </div>

        {error ? (
          <div className="bg-red-50 text-red-600 p-4 rounded-xl text-center mb-4">
            {error}
            <button onClick={() => fetchTasks()} className="block w-full mt-2 text-sm underline">Retry</button>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredTasks.map((task) => {
              const customerAddress = [task.address?.address, task.address?.landmark, task.address?.city, task.address?.pincode].filter(Boolean).join(', ');
              const toCustomer = mapsLink(task.address?.latitude, task.address?.longitude, customerAddress);
              const toStore = mapsLink(task.store?.latitude, task.store?.longitude, task.store?.address);
              const busy = busyId === task.id;
              return (
                <div key={task.id} className="bg-white rounded-xl p-4 shadow-sm border border-neutral-200">
                  <div className="flex justify-between items-start mb-3 gap-2">
                    <div className="min-w-0">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded uppercase bg-orange-50 text-orange-600">{task.requestType}</span>
                      <h3 className="font-semibold text-gray-900 mt-1">#{task.orderNumber}</h3>
                      {task.createdAt && (
                        <p className="text-xs text-gray-500">
                          Assigned {new Date(task.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                        </p>
                      )}
                      <p className="text-sm text-gray-700 font-medium">{task.quantity} × {task.productName}</p>
                    </div>
                    <span className="text-[10px] bg-neutral-100 text-neutral-700 px-2 py-1 rounded font-semibold whitespace-nowrap">
                      {stepLabel(task)}
                    </span>
                  </div>

                  {task.images?.length > 0 && (
                    <div className="flex gap-2 mb-3 overflow-x-auto">
                      {task.images.map((src) => (
                        <a key={src} href={src} target="_blank" rel="noreferrer">
                          <img src={src} alt="Item photo from customer" className="h-14 w-14 rounded-lg object-cover border border-neutral-200" />
                        </a>
                      ))}
                    </div>
                  )}

                  <div className="text-xs text-gray-600 space-y-2 mb-3">
                    {(() => {
                      const isRep = task.requestType === 'Replacement';
                      const atCustomer = isRep ? task.status === 'In Transit' : task.status === 'Accepted';
                      const atStoreFirst = isRep && task.status === 'Accepted';
                      const backToStore = task.status === 'Picked Up';
                      const customerBlock = (n: number) => (
                        <div key="c" className={`rounded-lg p-2 ${atCustomer ? 'bg-orange-50 border border-orange-200' : 'bg-neutral-50'}`}>
                          <p className="font-semibold text-gray-800 mb-0.5">
                            {n}. {isRep ? 'Swap at customer: give new item, take old one' : 'Collect from customer'}
                          </p>
                          <p>{task.customerName}{task.customerPhone ? ` · ${task.customerPhone}` : ''}</p>
                          <p>{customerAddress || 'Address not available'}</p>
                          <div className="flex gap-3 mt-1">
                            {task.customerPhone && <a href={`tel:${task.customerPhone}`} className="text-orange-700 font-semibold">Call</a>}
                            {toCustomer && <a href={toCustomer} target="_blank" rel="noreferrer" className="text-orange-700 font-semibold">Navigate</a>}
                          </div>
                        </div>
                      );
                      const storeBlock = (key: string, n: number, title: string, highlight: boolean) => (
                        <div key={key} className={`rounded-lg p-2 ${highlight ? 'bg-orange-50 border border-orange-200' : 'bg-neutral-50'}`}>
                          <p className="font-semibold text-gray-800 mb-0.5">{n}. {title}</p>
                          <p>{task.store?.name || 'Store'}{task.store?.phone ? ` · ${task.store.phone}` : ''}</p>
                          <p>{task.store?.address || 'Address not available'}</p>
                          <div className="flex gap-3 mt-1">
                            {task.store?.phone && <a href={`tel:${task.store.phone}`} className="text-orange-700 font-semibold">Call</a>}
                            {toStore && <a href={toStore} target="_blank" rel="noreferrer" className="text-orange-700 font-semibold">Navigate</a>}
                          </div>
                        </div>
                      );
                      return isRep
                        ? [
                            storeBlock('s1', 1, 'Collect the new item at store', atStoreFirst),
                            customerBlock(2),
                            storeBlock('s2', 3, 'Return the old item to store', backToStore),
                          ]
                        : [customerBlock(1), storeBlock('s2', 2, 'Hand over at store', backToStore)];
                    })()}
                    <p><span className="font-medium text-gray-700">Reason:</span> {task.reason}{task.description ? ` — ${task.description}` : ''}</p>
                  </div>

                  {task.status === 'Assigned' && (
                    <div className="flex gap-2">
                      <button
                        disabled={busy}
                        onClick={() => run(task.id, () => rejectReturnTask(task.id)).catch(() => undefined)}
                        className="flex-1 py-2 border border-neutral-300 text-neutral-700 rounded-lg text-sm font-semibold disabled:opacity-50"
                      >
                        Decline
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => run(task.id, () => updateReturnTaskStatus(task.id, 'Accepted')).catch(() => undefined)}
                        className="flex-1 py-2 bg-neutral-900 text-white rounded-lg text-sm font-semibold disabled:opacity-50"
                      >
                        Accept pickup
                      </button>
                    </div>
                  )}

                  {task.status === 'Accepted' && task.requestType === 'Replacement' && (
                    <div className="space-y-2">
                      <CodeEntry
                        label="Store's collect code"
                        hint="Take the new item from the store and ask for the 4-digit collect code on their Replace Requests page."
                        buttonText="Collected new item"
                        onSubmit={(code) => run(task.id, () => updateReturnTaskStatus(task.id, 'In Transit', code))}
                      />
                      <button
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm('Give this replacement to another delivery partner?')) {
                            run(task.id, () => rejectReturnTask(task.id)).catch(() => undefined);
                          }
                        }}
                        className="text-xs text-neutral-500 underline"
                      >
                        Can't do this pickup
                      </button>
                    </div>
                  )}

                  {task.status === 'In Transit' && task.requestType === 'Replacement' && (
                    <CodeEntry
                      label="Customer's code"
                      hint="Give the customer the new item and take the old one. Once they've checked the new item, ask for the 4-digit code on their order page."
                      buttonText="Exchange done"
                      onSubmit={(code) => run(task.id, () => updateReturnTaskStatus(task.id, 'Picked Up', code))}
                    />
                  )}

                  {task.status === 'Accepted' && task.requestType !== 'Replacement' && (
                    <div className="space-y-2">
                      <CodeEntry
                        label="Customer's pickup code"
                        hint="Check the item, then ask the customer for the 4-digit code on their order page."
                        buttonText="Confirm pickup"
                        onSubmit={(code) => run(task.id, () => updateReturnTaskStatus(task.id, 'Picked Up', code))}
                      />
                      <button
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm('Give this pickup to another delivery partner?')) {
                            run(task.id, () => rejectReturnTask(task.id)).catch(() => undefined);
                          }
                        }}
                        className="text-xs text-neutral-500 underline"
                      >
                        Can't do this pickup
                      </button>
                    </div>
                  )}

                  {task.status === 'Picked Up' && (
                    <CodeEntry
                      label="Store's handover code"
                      hint="Give the item to the store. They check it, mark it Good or Damaged, and then see the 4-digit code to give you."
                      buttonText="Handed over"
                      onSubmit={(code) => run(task.id, () => updateReturnTaskStatus(task.id, 'Delivered', code))}
                    />
                  )}
                </div>
              );
            })}

            {filteredTasks.length === 0 && (
              <div className="py-20 text-center">
                <p className="text-neutral-500 font-medium">No active {activeTab.toLowerCase()} pickups</p>
              </div>
            )}
          </div>
        )}
      </div>
      <DeliveryBottomNav />
    </div>
  );
}
