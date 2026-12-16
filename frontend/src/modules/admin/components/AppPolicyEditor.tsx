import { useEffect, useState } from 'react';
import { useToast } from '../../../context/ToastContext';
import { createPolicy, getPolicies, Policy, updatePolicy } from '../../../services/api/admin/adminContentService';

interface Props {
  type: 'customer' | 'delivery';
  title: string;
  draft: string;
}

/** Edit the policy shown inside the customer or delivery app */
export default function AppPolicyEditor({ type, title, draft }: Props) {
  const { showToast } = useToast();
  const [saved, setSaved] = useState<Policy | null>(null);
  const [policyContent, setPolicyContent] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Loaded once: a live reload would wipe text being typed
  useEffect(() => {
    getPolicies({ type, isActive: true, sortBy: 'updatedAt', sortOrder: 'desc' } as any)
      .then((res) => {
        const current = res.data?.[0] || null;
        setSaved(current);
        setPolicyContent(current?.content || draft);
        setLoading(false);
      })
      // Saving stays off: without the saved text on screen it could be overwritten by accident
      .catch(() => showToast('Could not load the policy. Please refresh the page.', 'error'));
  }, [type]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const res = saved
        ? await updatePolicy(saved._id, { content: policyContent })
        : await createPolicy({ type, title, content: policyContent, version: '1.0' });
      setSaved(res.data);
      showToast(`${title} saved. The app shows it now.`, 'success');
    } catch (error: any) {
      showToast(error?.response?.data?.message || 'Could not save the policy', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="bg-white px-4 sm:px-6 py-4 border-b border-neutral-200">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-neutral-900">{title}</h1>
          </div>
          <div className="text-sm text-neutral-600">
            <span className="text-[var(--primary-color)]">Home</span> / <span className="text-neutral-900">{title}</span>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-neutral-50">
        <div className="max-w-4xl mx-auto">
          <form onSubmit={handleSubmit} className="space-y-6">
            <p className={`rounded-lg border px-4 py-3 text-sm ${saved ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
              {loading
                ? 'Loading...'
                : saved
                  ? `Live in the ${type} app. Last saved ${new Date(saved.updatedAt || '').toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}.`
                  : `Not published yet. The text below is a draft: check it, then press Update Policy to show it in the ${type} app.`}
            </p>
            {/* Policy Content Section */}
            <div className="bg-white rounded-lg shadow-sm border border-neutral-200 overflow-hidden">
              <div className="bg-[var(--primary-color)] px-4 sm:px-6 py-3">
                <h2 className="text-white text-lg font-semibold">Policy Content</h2>
              </div>
              <div className="p-4 sm:p-6">
                <div>
                  <label className="block text-sm font-bold text-neutral-800 mb-2">
                    Policy Text <span className="text-red-500">*</span>
                  </label>
                  <textarea
                    name="policyContent"
                    value={policyContent}
                    onChange={(e) => setPolicyContent(e.target.value)}
                    placeholder={`Enter ${title} content...`}
                    rows={25}
                    required
                    className="w-full px-4 py-3 border border-neutral-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)] focus:border-[var(--primary-color)] resize-y font-mono"
                  />
                  <p className="mt-2 text-xs text-neutral-500">
                    You can format the policy content using plain text. Use line breaks and spacing to organize the content.
                  </p>
                </div>
              </div>
            </div>

            {/* Preview Section */}
            <div className="bg-white rounded-lg shadow-sm border border-neutral-200 overflow-hidden">
              <div className="bg-[var(--primary-color)] px-4 sm:px-6 py-3">
                <h2 className="text-white text-lg font-semibold">Preview</h2>
              </div>
              <div className="p-4 sm:p-6">
                <div className="prose max-w-none">
                  <div className="whitespace-pre-wrap text-sm text-neutral-700 bg-neutral-50 p-4 rounded border border-neutral-200 min-h-[200px] max-h-[400px] overflow-y-auto">
                    {policyContent || 'Policy content will appear here...'}
                  </div>
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex justify-end gap-4">
              <button
                type="button"
                onClick={() => setPolicyContent('')}
                className="px-6 py-2.5 border border-neutral-300 rounded-lg text-sm font-medium text-neutral-700 hover:bg-neutral-50 transition-colors"
              >
                Clear
              </button>
              <button
                type="submit"
                disabled={loading || saving}
                className="disabled:opacity-60 bg-[var(--primary-color)] hover:bg-[var(--primary-dark)] text-white px-8 py-2.5 rounded-lg text-base font-medium transition-colors"
              >
                {saving ? 'Saving...' : 'Update Policy'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

