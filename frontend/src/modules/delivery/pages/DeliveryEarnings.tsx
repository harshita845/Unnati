import { useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import DeliveryHeader from '../components/DeliveryHeader';
import DeliveryBottomNav from '../components/DeliveryBottomNav';
import {
  getDashboardStats,
  getEarningsHistory,
  getMyWithdrawals,
  requestWithdrawal,
  RiderWithdrawalInfo,
} from '../../../services/api/delivery/deliveryService';
import { useLiveTick } from '../../../utils/liveData';

const STATUS_STYLES: Record<string, string> = {
  Pending: 'bg-yellow-100 text-yellow-800',
  Approved: 'bg-blue-100 text-blue-800',
  Completed: 'bg-green-100 text-green-800',
  Rejected: 'bg-red-100 text-red-700',
};

export default function DeliveryEarnings() {
  const navigate = useNavigate();
  // Reload quietly when another app changes this data
  const liveTick = useLiveTick(['orders', 'wallet', 'riders'], { minIntervalMs: 5000 });
  const [stats, setStats] = useState<any>(null);
  const [earningsHistory, setEarningsHistory] = useState<any[]>([]);
  const [withdrawals, setWithdrawals] = useState<RiderWithdrawalInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Withdrawal form
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'Bank Transfer' | 'UPI'>('UPI');
  const [accountDetails, setAccountDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const loadWithdrawals = async () => {
    try {
      setWithdrawals(await getMyWithdrawals());
    } catch {
      // the rest of the page still works without it
    }
  };

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [statsData, historyData] = await Promise.all([
          getDashboardStats(),
          getEarningsHistory()
        ]);
        setStats(statsData);
        setEarningsHistory(historyData);
      } catch (err: any) {
        setError(err.message || 'Failed to load earnings data');
      } finally {
        setLoading(false);
      }
    };

    fetchData();
    loadWithdrawals();
  }, [liveTick]);

  // Number(undefined) is NaN, not null, so `??` never fell through to 0: pick the first real number
  const available = [withdrawals?.availableBalance, stats?.availableBalance]
    .map((v) => Number(v))
    .find((v) => Number.isFinite(v)) ?? 0;
  // The withdrawal service couldn't be reached (e.g. the backend hasn't been restarted with it yet)
  const withdrawalsUnavailable = !withdrawals;
  const minWithdrawal = withdrawals?.minWithdrawal ?? 100;

  const openWithdraw = () => {
    setFormError('');
    setSuccessMessage('');
    setAmount(available >= minWithdrawal ? String(Math.floor(available)) : '');
    // Pre-fill the bank account saved on the rider's profile
    const saved = withdrawals?.savedAccount;
    if (saved?.accountNumber && !accountDetails) {
      setMethod('Bank Transfer');
      setAccountDetails(
        [saved.accountName && `Name: ${saved.accountName}`, saved.bankName && `Bank: ${saved.bankName}`, `A/C: ${saved.accountNumber}`, saved.ifsc && `IFSC: ${saved.ifsc}`]
          .filter(Boolean)
          .join(', ')
      );
    }
    setShowWithdraw(true);
  };

  const submitWithdraw = async () => {
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) return setFormError('Enter a valid amount');
    if (value < minWithdrawal) return setFormError(`The minimum withdrawal is ₹${minWithdrawal}`);
    if (value > available) return setFormError(`You can withdraw up to ₹${available}`);
    if (!accountDetails.trim()) {
      return setFormError(method === 'UPI' ? 'Enter your UPI ID' : 'Enter your bank account details');
    }
    if (method === 'UPI' && !/^[\w.-]+@[\w.-]+$/.test(accountDetails.trim())) {
      return setFormError('Enter a valid UPI ID, e.g. name@okbank');
    }

    setSubmitting(true);
    setFormError('');
    try {
      await requestWithdrawal({ amount: value, paymentMethod: method, accountDetails: accountDetails.trim() });
      setShowWithdraw(false);
      setSuccessMessage(`Withdrawal of ₹${value} requested. The admin will review and pay it out.`);
      await loadWithdrawals();
    } catch (err: any) {
      setFormError(err.message || 'Could not send the request. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-neutral-100 flex items-center justify-center pb-20">
        <p className="text-neutral-500">Loading earnings...</p>
        <DeliveryBottomNav />
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-neutral-100 flex items-center justify-center pb-20">
        <p className="text-red-500">{error}</p>
        <DeliveryBottomNav />
      </div>
    );
  }

  const totalDeliveries = earningsHistory.reduce((sum, day) => sum + day.deliveries, 0);
  const lifetimeDeliveries = Number(stats?.totalDeliveredCount) || 0;
  const canWithdraw = !withdrawalsUnavailable && available >= minWithdrawal;
  const pendingTotal = (withdrawals?.requests || [])
    .filter((r) => r.status === 'Pending' || r.status === 'Approved')
    .reduce((sum, r) => sum + r.amount, 0);

  return (
    <div className="min-h-screen bg-neutral-100 pb-20">
      <DeliveryHeader />
      <div className="px-4 py-4">
        <div className="flex items-center mb-4">
          <button
            onClick={() => navigate(-1)}
            className="mr-3 p-2 hover:bg-neutral-200 rounded-full transition-colors"
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path
                d="M15 18L9 12L15 6"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <h2 className="text-neutral-900 text-xl font-semibold">Earnings</h2>
        </div>

        {/* Total Earnings Card */}
        <div className="bg-gradient-to-br from-orange-400 to-orange-600 rounded-xl p-6 text-white mb-4 shadow-sm">
          <p className="text-orange-100 text-sm mb-2">Total Earnings</p>
          <p className="text-3xl font-bold mb-1">₹ {stats?.totalEarning?.toFixed(2) || '0.00'}</p>
          <p className="text-orange-100 text-xs">From {totalDeliveries} deliveries (Past 30 days)</p>
          <div className="mt-4 pt-3 border-t border-white/25 flex items-end justify-between">
            <div>
              <p className="text-orange-100 text-xs">Available to withdraw</p>
              <p className="text-2xl font-bold">₹ {available.toFixed(2)}</p>
            </div>
            {pendingTotal > 0 && (
              <p className="text-orange-100 text-xs text-right">₹ {pendingTotal} waiting<br />for payout</p>
            )}
          </div>
        </div>

        {successMessage && (
          <div className="mb-4 rounded-xl bg-green-50 border border-green-200 p-3 text-sm text-green-800">{successMessage}</div>
        )}

        {/* Today's Earnings */}
        <div className="bg-white rounded-xl p-4 shadow-sm border border-neutral-200 mb-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-neutral-500 text-xs mb-1">Today's Earnings</p>
              <p className="text-neutral-900 text-2xl font-bold">₹ {stats?.todayEarning || 0}</p>
            </div>
            <div className="text-right">
              <p className="text-neutral-500 text-xs mb-1">Deliveries Today</p>
              <p className="text-neutral-900 text-2xl font-bold">{stats?.todayDeliveredCount || 0}</p>
            </div>
          </div>
        </div>

        {/* Earnings History */}
        <div className="bg-white rounded-xl shadow-sm border border-neutral-200 overflow-hidden">
          <div className="p-4 border-b border-neutral-200">
            <h3 className="text-neutral-900 font-semibold">Recent Earnings</h3>
          </div>
          <div className="divide-y divide-neutral-200">
            {earningsHistory.length > 0 ? (
              earningsHistory.map((day, index) => (
                <div key={index} className="p-4 flex justify-between items-center">
                  <div>
                    <p className="text-neutral-900 text-sm font-medium">{day.date}</p>
                    <p className="text-neutral-500 text-xs mt-1">{day.deliveries} deliveries</p>
                  </div>
                  <p className="text-neutral-900 text-lg font-bold">₹ {day.amount}</p>
                </div>
              ))
            ) : (
              <div className="p-4 text-center text-neutral-500 text-sm">No recent earnings</div>
            )}
          </div>
        </div>

        {/* Summary Card */}
        <div className="bg-white rounded-xl shadow-sm border border-neutral-200 mt-4 p-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="text-center">
              <p className="text-neutral-500 text-xs mb-1">Total (Lifetime)</p>
              <p className="text-neutral-900 text-xl font-bold">₹ {stats?.totalEarning || 0}</p>
            </div>
            <div className="text-center">
              <p className="text-neutral-500 text-xs mb-1">Avg per Delivery</p>
              <p className="text-neutral-900 text-xl font-bold">
                ₹ {lifetimeDeliveries > 0 ? Math.round((stats?.totalEarning || 0) / lifetimeDeliveries) : 0}
              </p>
            </div>
          </div>
        </div>

        {/* Withdraw Button */}
        <button
          onClick={openWithdraw}
          disabled={!canWithdraw}
          className="w-full mt-4 bg-orange-500 text-white rounded-xl py-3 font-semibold hover:bg-orange-600 transition-colors disabled:bg-neutral-300 disabled:text-neutral-500 disabled:cursor-not-allowed"
        >
          Withdraw Earnings
        </button>
        {!canWithdraw && (
          <p className="mt-2 text-center text-xs text-neutral-500">
            {withdrawalsUnavailable
              ? 'Withdrawals are unavailable right now. Please try again later.'
              : `You can withdraw once you have at least ₹${minWithdrawal} available.`}
          </p>
        )}

        {/* Withdrawal history */}
        {(withdrawals?.requests?.length || 0) > 0 && (
          <div className="bg-white rounded-xl shadow-sm border border-neutral-200 overflow-hidden mt-4">
            <div className="p-4 border-b border-neutral-200">
              <h3 className="text-neutral-900 font-semibold">Withdrawals</h3>
            </div>
            <div className="divide-y divide-neutral-200">
              {withdrawals!.requests.map((r) => (
                <div key={r._id} className="p-4 flex justify-between items-center gap-3">
                  <div className="min-w-0">
                    <p className="text-neutral-900 text-sm font-medium">₹ {r.amount} · {r.paymentMethod}</p>
                    <p className="text-neutral-500 text-xs mt-1">
                      {new Date(r.createdAt).toLocaleDateString()}
                      {r.status === 'Rejected' && r.remarks ? ` · ${r.remarks}` : ''}
                    </p>
                  </div>
                  <span className={`shrink-0 px-2 py-1 rounded text-xs font-semibold ${STATUS_STYLES[r.status] || 'bg-neutral-100 text-neutral-700'}`}>
                    {r.status === 'Approved' ? 'Approved, paying' : r.status === 'Completed' ? 'Paid' : r.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Withdrawal form */}
      {showWithdraw && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50" onClick={() => !submitting && setShowWithdraw(false)}>
          <div className="w-full max-w-md rounded-t-2xl bg-white p-5 pb-8" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-1">
              <h3 className="text-lg font-semibold text-neutral-900">Withdraw earnings</h3>
              <button onClick={() => setShowWithdraw(false)} disabled={submitting} className="p-1 text-neutral-500" aria-label="Close">✕</button>
            </div>
            <p className="text-sm text-neutral-500 mb-4">Available: <span className="font-semibold text-neutral-900">₹ {available.toFixed(2)}</span></p>

            <label className="block text-xs font-medium text-neutral-600 mb-1">Amount (₹)</label>
            <input
              type="number"
              inputMode="decimal"
              min={minWithdrawal}
              max={available}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full rounded-lg border border-neutral-300 px-3 py-2.5 text-base mb-1 focus:outline-none focus:border-orange-500"
              placeholder={`Minimum ₹${minWithdrawal}`}
            />
            <button type="button" onClick={() => setAmount(String(Math.floor(available)))} className="text-xs font-semibold text-orange-600 mb-4">
              Withdraw all
            </button>

            <label className="block text-xs font-medium text-neutral-600 mb-1">Pay to</label>
            <div className="grid grid-cols-2 gap-2 mb-3">
              {(['UPI', 'Bank Transfer'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => { setMethod(m); setAccountDetails(''); }}
                  className={`rounded-lg border py-2 text-sm font-medium ${method === m ? 'border-orange-500 bg-orange-50 text-orange-700' : 'border-neutral-300 text-neutral-700'}`}
                >
                  {m}
                </button>
              ))}
            </div>
            {method === 'UPI' ? (
              <input
                value={accountDetails}
                onChange={(e) => setAccountDetails(e.target.value)}
                className="w-full rounded-lg border border-neutral-300 px-3 py-2.5 text-base mb-3 focus:outline-none focus:border-orange-500"
                placeholder="UPI ID, e.g. name@okbank"
                autoCapitalize="none"
              />
            ) : (
              <textarea
                value={accountDetails}
                onChange={(e) => setAccountDetails(e.target.value)}
                rows={3}
                className="w-full rounded-lg border border-neutral-300 px-3 py-2.5 text-base mb-3 focus:outline-none focus:border-orange-500"
                placeholder="Account holder name, bank, account number, IFSC"
              />
            )}

            {formError && <p className="text-sm text-red-600 mb-3">{formError}</p>}

            <button
              onClick={submitWithdraw}
              disabled={submitting}
              className="w-full bg-orange-500 text-white rounded-xl py-3 font-semibold hover:bg-orange-600 transition-colors disabled:opacity-60"
            >
              {submitting ? 'Sending…' : 'Request withdrawal'}
            </button>
            <p className="mt-2 text-center text-xs text-neutral-500">The admin reviews requests and sends the money to this account.</p>
          </div>
        </div>
      )}

      <DeliveryBottomNav />
    </div>
  );
}
