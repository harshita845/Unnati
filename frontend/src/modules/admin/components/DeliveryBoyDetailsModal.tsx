import { useEffect, useState } from 'react';
import {
    getDeliveryBoyById,
    updateDeliveryBoy,
    type DeliveryBoy,
} from '../../../services/api/admin/adminDeliveryService';

/**
 * View and edit one delivery boy's details from the admin panel.
 * Money (balance, cash collected), status and availability are shown here but changed from the
 * list's action buttons / Fund Transfer / Cash Collection screens.
 */

interface Props {
    deliveryBoyId: string;
    onClose: () => void;
    onSaved: (updated: DeliveryBoy) => void;
}

type Form = {
    name: string;
    mobile: string;
    email: string;
    dateOfBirth: string;
    address: string;
    city: string;
    pincode: string;
    vehicleType: string;
    vehicleNumber: string;
    bonusType: string;
    accountName: string;
    bankName: string;
    accountNumber: string;
    ifscCode: string;
};

const toForm = (d: any): Form => ({
    name: d.name || '',
    mobile: d.mobile || '',
    email: d.email || '',
    dateOfBirth: d.dateOfBirth ? String(d.dateOfBirth).slice(0, 10) : '',
    address: d.address || '',
    city: d.city || '',
    pincode: d.pincode || '',
    vehicleType: d.vehicleType || '',
    vehicleNumber: d.vehicleNumber || '',
    bonusType: d.bonusType || '',
    accountName: d.accountName || '',
    bankName: d.bankName || '',
    accountNumber: d.accountNumber || d.bankAccountNumber || '',
    ifscCode: d.ifscCode || '',
});

const inputClass =
    'w-full mt-1 px-3 py-2 border border-neutral-300 rounded text-sm focus:outline-none focus:ring-1 focus:ring-[var(--primary-color)] focus:border-[var(--primary-color)]';

const formatDate = (v?: string) => {
    if (!v) return 'N/A';
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? 'N/A' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

export default function DeliveryBoyDetailsModal({ deliveryBoyId, onClose, onSaved }: Props) {
    const [rider, setRider] = useState<any>(null);
    const [form, setForm] = useState<Form | null>(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const res = await getDeliveryBoyById(deliveryBoyId);
                if (cancelled) return;
                if (res.success && res.data) {
                    setRider(res.data);
                    setForm(toForm(res.data));
                } else {
                    setMessage({ type: 'error', text: res.message || 'Could not load delivery boy' });
                }
            } catch (err: any) {
                if (!cancelled) setMessage({ type: 'error', text: err?.response?.data?.message || 'Could not load delivery boy' });
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [deliveryBoyId]);

    const set = (field: keyof Form, value: string) => setForm((f) => (f ? { ...f, [field]: value } : f));

    const save = async () => {
        if (!form) return;
        const problem =
            !form.name.trim() ? 'Name is required' :
            !/^[0-9]{10}$/.test(form.mobile) ? 'Mobile number must be 10 digits' :
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()) ? 'Please enter a valid email address' :
            !form.address.trim() ? 'Address is required' :
            !form.city.trim() ? 'City is required' :
            null;
        if (problem) {
            setMessage({ type: 'error', text: problem });
            return;
        }
        try {
            setSaving(true);
            setMessage(null);
            const res = await updateDeliveryBoy(deliveryBoyId, form as any);
            if (res.success && res.data) {
                setRider(res.data);
                setForm(toForm(res.data));
                onSaved(res.data);
                setMessage({ type: 'success', text: 'Details saved' });
            } else {
                setMessage({ type: 'error', text: res.message || 'Could not save details' });
            }
        } catch (err: any) {
            setMessage({ type: 'error', text: err?.response?.data?.message || 'Could not save details' });
        } finally {
            setSaving(false);
        }
    };

    const field = (label: string, key: keyof Form, opts: { type?: string; span?: boolean; digits?: number; placeholder?: string } = {}) => (
        <div className={opts.span ? 'md:col-span-2' : ''}>
            <label className="text-xs text-neutral-500">{label}</label>
            <input
                type={opts.type || 'text'}
                value={form ? form[key] : ''}
                placeholder={opts.placeholder}
                inputMode={opts.digits ? 'numeric' : undefined}
                maxLength={opts.digits}
                onChange={(e) => set(key, opts.digits ? e.target.value.replace(/\D/g, '').slice(0, opts.digits) : e.target.value)}
                className={inputClass}
            />
        </div>
    );

    const docLink = (label: string, url?: string) => (
        <div>
            <label className="text-xs text-neutral-500">{label}</label>
            {url ? (
                <a href={url} target="_blank" rel="noreferrer" className="block text-sm font-medium text-[var(--primary-color)] underline mt-1">
                    View document
                </a>
            ) : (
                <p className="text-sm text-neutral-400 mt-1">Not uploaded</p>
            )}
        </div>
    );

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50" onClick={onClose}>
            <div className="bg-white rounded-lg shadow-xl max-w-3xl w-full mx-4 max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
                <div className="bg-[var(--primary-color)] text-white px-6 py-4 rounded-t-lg flex items-center justify-between">
                    <div>
                        <h3 className="text-lg font-semibold">Delivery Boy - {rider?.name || '...'}</h3>
                        <p className="text-sm text-white/80 mt-1">Edit the details and click "Save Changes"</p>
                    </div>
                    <button onClick={onClose} className="text-white hover:opacity-80 p-1" aria-label="Close">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <line x1="18" y1="6" x2="6" y2="18"></line>
                            <line x1="6" y1="6" x2="18" y2="18"></line>
                        </svg>
                    </button>
                </div>

                <div className="p-6 overflow-y-auto flex-1">
                    {loading ? (
                        <div className="flex items-center justify-center py-12 text-sm text-neutral-500">
                            <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-[var(--primary-color)] mr-2"></div>
                            Loading...
                        </div>
                    ) : !form ? (
                        <p className="text-sm text-red-600">{message?.text || 'Could not load delivery boy'}</p>
                    ) : (
                        <div className="space-y-6">
                            {/* Summary (read only) */}
                            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                                {[
                                    ['Status', rider.status],
                                    ['Availability', rider.isOnline ? 'Available' : 'Not Available'],
                                    ['Balance', `₹${Number(rider.balance || 0).toFixed(2)}`],
                                    ['Cash Collected', `₹${Number(rider.cashCollected || 0).toFixed(2)}`],
                                    ['Joined', formatDate(rider.createdAt)],
                                ].map(([label, value]) => (
                                    <div key={label} className="bg-neutral-50 rounded-lg p-3">
                                        <p className="text-xs text-neutral-500">{label}</p>
                                        <p className="text-sm font-semibold text-neutral-900 mt-1">{value}</p>
                                    </div>
                                ))}
                            </div>

                            <div className="bg-neutral-50 rounded-lg p-4">
                                <h4 className="text-sm font-semibold text-neutral-700 mb-3">Personal Information</h4>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {field('Name', 'name')}
                                    {field('Mobile', 'mobile', { type: 'tel', digits: 10 })}
                                    {field('Email', 'email', { type: 'email' })}
                                    {field('Date of Birth', 'dateOfBirth', { type: 'date' })}
                                    {field('Address', 'address', { span: true })}
                                    {field('City', 'city')}
                                    {field('Pincode', 'pincode', { digits: 6 })}
                                </div>
                            </div>

                            <div className="bg-neutral-50 rounded-lg p-4">
                                <h4 className="text-sm font-semibold text-neutral-700 mb-3">Vehicle & Payment</h4>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {field('Vehicle Type', 'vehicleType', { placeholder: 'e.g. Bike, Scooter' })}
                                    {field('Vehicle Number', 'vehicleNumber', { placeholder: 'e.g. TS09AB1234' })}
                                    <div>
                                        <label className="text-xs text-neutral-500">Payment Type</label>
                                        <select value={form.bonusType} onChange={(e) => set('bonusType', e.target.value)} className={inputClass}>
                                            <option value="">Not set</option>
                                            <option value="Fixed">Fixed</option>
                                            <option value="Salaried">Salaried</option>
                                            <option value="Commission Based">Commission Based</option>
                                        </select>
                                    </div>
                                </div>
                            </div>

                            <div className="bg-neutral-50 rounded-lg p-4">
                                <h4 className="text-sm font-semibold text-neutral-700 mb-3">Bank Information</h4>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {field('Account Name', 'accountName')}
                                    {field('Bank Name', 'bankName')}
                                    {field('Account Number', 'accountNumber', { digits: 20 })}
                                    {field('IFSC Code', 'ifscCode')}
                                </div>
                            </div>

                            <div className="bg-neutral-50 rounded-lg p-4">
                                <h4 className="text-sm font-semibold text-neutral-700 mb-3">Documents</h4>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {docLink('Driving License', rider.drivingLicense)}
                                    {docLink('National ID Card', rider.nationalIdentityCard)}
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                <div className="px-6 py-4 border-t border-neutral-200 flex items-center justify-end gap-2">
                    {message && form && (
                        <p className={`mr-auto text-sm ${message.type === 'error' ? 'text-red-600' : 'text-[var(--primary-color)]'}`}>{message.text}</p>
                    )}
                    <button
                        onClick={save}
                        disabled={saving || !form}
                        className="px-4 py-2 bg-[var(--primary-color)] hover:bg-[var(--primary-dark)] text-white rounded text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        {saving ? 'Saving...' : 'Save Changes'}
                    </button>
                    <button onClick={onClose} className="px-4 py-2 bg-neutral-200 hover:bg-neutral-300 text-neutral-700 rounded text-sm font-medium transition-colors">
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
}
