import { Link, useSearchParams } from 'react-router-dom';
import { getModuleAuthToken } from '../../utils/moduleAuth';
import LegalLayout, { ContactLines, H2 } from './LegalLayout';
import { LEGAL_APPS, LegalApp } from './legalContent';

const MODULE = { customer: 'user', seller: 'seller', delivery: 'delivery' } as const;

const DELETED: Record<LegalApp, string> = {
  customer: 'Your profile, mobile number, email, saved addresses and location, wishlist and notification token.',
  seller: 'Your login, profile, store page, products, uploaded documents, bank details and notification token.',
  delivery: 'Your login, profile, licence and ID documents, bank details, location and notification token.',
};
const FIRST: Record<LegalApp, string> = {
  customer: 'Wait for open orders and refunds to finish. Any wallet balance or credit is lost once the account is deleted.',
  seller: 'Complete open orders and withdraw your wallet balance. Any remaining subscription time ends with the account.',
  delivery: 'Complete your deliveries, deposit the cash you collected and withdraw your earnings.',
};

/**
 * Public account deletion page (required by the Play Store). The request is a support ticket raised
 * from the person's own login, so the team knows that the account is really theirs.
 */
export default function DeleteAccount() {
  const [params, setParams] = useSearchParams();
  const asked = params.get('app');
  const app: LegalApp = asked === 'seller' || asked === 'delivery' ? asked : 'customer';
  const { login, support } = LEGAL_APPS[app];
  const form = `${support}?new=1&topic=delete-account`;
  const loggedIn = !!getModuleAuthToken(MODULE[app]);

  return (
    <LegalLayout title="Delete your Unnati account" note="For the Unnati customer, seller and delivery apps">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Which app do you use?">
        {(Object.keys(LEGAL_APPS) as LegalApp[]).map((a) => (
          <button
            key={a}
            type="button"
            aria-pressed={a === app}
            onClick={() => setParams({ app: a }, { replace: true })}
            className={`rounded-full border px-4 py-2 text-sm font-semibold ${a === app ? 'border-transparent bg-[var(--brand-green,#236B34)] text-white' : 'border-[var(--brand-border,#E9E2D3)] bg-white'}`}
          >
            {LEGAL_APPS[a].label}
          </button>
        ))}
      </div>

      <section>
        <H2>Send a deletion request</H2>
        <p className="mt-2">
          {loggedIn ? 'You are logged in. Open the form and send it.' : 'Log in with your registered mobile number, then send the form that opens.'}
        </p>
        <Link
          to={loggedIn ? form : login}
          state={loggedIn ? undefined : { from: form }}
          className="mt-3 inline-block rounded-xl bg-[var(--brand-green,#236B34)] px-5 py-3 text-sm font-semibold text-white hover:bg-[var(--brand-green-dark,#1B5128)]"
        >
          {loggedIn ? 'Open the deletion form' : 'Log in and request deletion'}
        </Link>
      </section>

      <section>
        <H2>Can't log in?</H2>
        <p className="mt-2">Contact us with your registered mobile number and the app you use. We will check that the account is yours before we delete it.</p>
        <ContactLines />
      </section>

      <section>
        <H2>Before you ask</H2>
        <p className="mt-2">{FIRST[app]}</p>
      </section>

      <section>
        <H2>What happens next</H2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>We delete the account within 30 days of confirming your request. This cannot be undone.</li>
          <li><strong>Deleted:</strong> {DELETED[app]}</li>
          <li><strong>Kept:</strong> order, invoice and payment records, only for as long as needed for tax, legal or dispute reasons.</li>
        </ul>
      </section>
    </LegalLayout>
  );
}
