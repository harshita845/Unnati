import { ReactNode, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAppContext } from '../../context/AppContext';

/** Plain public page: no login, no location popup, works as a link from the Play Store */
export default function LegalLayout({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  const { config } = useAppContext();

  useEffect(() => {
    const before = document.title;
    document.title = `${title} | Unnati`;
    window.scrollTo(0, 0);
    return () => {
      document.title = before;
    };
  }, [title]);

  return (
    <div className="min-h-screen bg-[var(--brand-cream,#FDF9F2)] text-[var(--brand-ink,#1C2B20)]">
      <header className="border-b border-[var(--brand-border,#E9E2D3)] bg-white">
        <div className="mx-auto flex max-w-3xl items-center px-4 py-3">
          <Link to="/" aria-label="Unnati home">
            <img src={config?.appLogo || '/brand/unnati-logo.png'} alt="Unnati" className="h-10 w-auto object-contain" />
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6 md:py-10">
        <h1 className="font-display text-2xl font-bold text-[var(--brand-green-deep,#14401F)]">{title}</h1>
        {note && <p className="mt-1 text-sm text-[var(--brand-ink-muted,#5B6B60)]">{note}</p>}
        <div className="mt-6 space-y-6 text-sm leading-relaxed md:text-base">{children}</div>
      </main>
    </div>
  );
}

/** Email and phone from admin settings */
export function ContactLines() {
  const { config } = useAppContext();
  if (!config?.contactEmail && !config?.contactPhone) return null;
  const link = 'font-medium text-[var(--brand-green,#236B34)] underline break-all';
  return (
    <ul className="mt-2 list-disc space-y-1 pl-5">
      {config.contactEmail && <li>Email: <a className={link} href={`mailto:${config.contactEmail}`}>{config.contactEmail}</a></li>}
      {config.contactPhone && <li>Phone: <a className={link} href={`tel:${config.contactPhone}`}>{config.contactPhone}</a></li>}
    </ul>
  );
}

export const H2 = ({ children }: { children: ReactNode }) => (
  <h2 className="text-base font-bold text-[var(--brand-green-deep,#14401F)] md:text-lg">{children}</h2>
);
