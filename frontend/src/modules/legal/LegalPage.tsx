import { Link } from 'react-router-dom';
import { useAppPolicy } from '../../services/api/appPagesService';
import LegalLayout, { ContactLines, H2 } from './LegalLayout';
import { LEGAL_APPS, LEGAL_UPDATED, LegalApp, privacySections, termsSections } from './legalContent';

/** Privacy Policy or Terms of one app. Terms saved in the admin (App Policy pages) replace the built-in terms. */
export default function LegalPage({ app, kind }: { app: LegalApp; kind: 'privacy' | 'terms' }) {
  const { policy, loading } = useAppPolicy(app === 'delivery' ? 'delivery' : 'customer');
  const saved = kind === 'terms' && app !== 'seller' ? policy : null;
  const waiting = kind === 'terms' && app !== 'seller' && loading;
  const { label, privacy, terms } = LEGAL_APPS[app];
  const updated = saved
    ? new Date(saved.updatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
    : LEGAL_UPDATED;
  const link = 'font-medium text-[var(--brand-green,#236B34)] underline';

  return (
    <LegalLayout
      title={kind === 'privacy' ? 'Privacy Policy' : 'Terms of Service'}
      note={waiting ? `Unnati ${label}` : `Unnati ${label} · Last updated ${updated}`}
    >
      {waiting ? (
        <p>Loading…</p>
      ) : saved ? (
        <div className="whitespace-pre-wrap break-words">{saved.content}</div>
      ) : (
        (kind === 'privacy' ? privacySections(app) : termsSections(app)).map((s) => (
          <section key={s.heading}>
            <H2>{s.heading}</H2>
            {s.text && <p className="mt-2">{s.text}</p>}
            {s.points && (
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {s.points.map((p) => <li key={p}>{p}</li>)}
              </ul>
            )}
          </section>
        ))
      )}
      <section>
        <H2>Contact us</H2>
        <ContactLines />
      </section>
      <p className="flex flex-wrap gap-x-5 gap-y-2 border-t border-[var(--brand-border,#E9E2D3)] pt-4">
        {kind === 'privacy' ? <Link className={link} to={terms}>Terms of Service</Link> : <Link className={link} to={privacy}>Privacy Policy</Link>}
        <Link className={link} to={`/delete-account?app=${app}`}>Delete your account</Link>
      </p>
    </LegalLayout>
  );
}
