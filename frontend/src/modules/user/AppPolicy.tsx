import { useNavigate } from 'react-router-dom';
import { useAppPolicy } from '../../services/api/appPagesService';

/** The customer policy saved in the admin (Customer App Policy) */
export default function AppPolicy() {
  const navigate = useNavigate();
  const { policy, loading } = useAppPolicy('customer');

  return (
    <div className="pb-24 md:pb-8 bg-[var(--brand-cream,#FDF9F2)] text-[var(--brand-ink,#1C2B20)] min-h-screen">
      <div className="bg-gradient-to-b from-[var(--brand-leaf-tint,#EAF5E0)] to-[var(--brand-cream,#FDF9F2)] pb-6 pt-4 border-b border-[var(--brand-border,#E9E2D3)]">
        <div className="px-4 md:px-6 lg:px-8 flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-white transition-colors" aria-label="Back">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path d="M15 18L9 12L15 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <h1 className="font-display text-xl font-bold text-[var(--brand-green-deep,#14401F)]">Terms &amp; Privacy</h1>
        </div>
      </div>
      <div className="px-4 md:px-6 lg:px-8 py-6 max-w-3xl mx-auto">
        <div className="bg-white rounded-2xl border border-[var(--brand-border,#E9E2D3)] p-5 whitespace-pre-wrap break-words text-sm leading-relaxed">
          {policy?.content || (loading ? 'Loading...' : 'The policy has not been published yet.')}
        </div>
      </div>
    </div>
  );
}
