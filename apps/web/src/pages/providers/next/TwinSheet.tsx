/**
 * One vendor, whole. Four tabs, so a person meets one subject at a time and
 * each register is read only when its tab opens:
 *
 *   How they did   five measured lines from this house's records, then the mail
 *   Terms          the money they bill in, cutoffs, minimums, payment
 *   People         the record, who to call, where they are
 *   Learned        what the platform has read about them
 */

import { Suspense, lazy, useState } from 'react';
import type { Provider } from '../../../services/api/providers';
import { Sheet } from '../../../components/mudavym/Sheet';
import { SlidingPill } from '../../../components/mudavym/SlidingPill';
import { EM, SANS, fmtDays, fmtLastContact } from './pv-format';
import { TermsSection } from './TermsSection';
import { UsualCurrencySection } from './UsualCurrencySection';
import { ContactsSection } from './ContactsSection';
import { BranchesSection } from './BranchesSection';
import { VendorRecordEdit, businessTypeLabel } from './VendorRecordEdit';
import { LedgerCard } from './scorecard/LedgerCard';
import { MailTone } from './scorecard/MailTone';
import { useAuth } from '../../../contexts/AuthContext';
import { RemoveVendor } from './RemoveVendor';
import './vendors.css';

const ProviderIntelligencePanel = lazy(() =>
  import('../../../components/providers/ProviderIntelligencePanel').then((m) => ({
    default: m.ProviderIntelligencePanel,
  })),
);

interface Props {
  provider: Provider;
  onClose: () => void;
  /**
   * True when this sheet was opened from the currency prompt — the coverage
   * panel's link or `?vendor=` — in which case the usual-currency section
   * scrolls itself into view and takes focus. The panel's whole point is to
   * bring a person to that field; landing them at the top of a sheet whose
   * fifth section holds it is a link that only looks like it worked.
   */
  focusUsualCurrency?: boolean;
  /**
   * The record was edited here (founder answer 12, 2026-09-21: the rebuilt
   * sheet gets an edit path, type first). The page refreshes its cards.
   */
  onProviderSaved?: (updated: Provider) => void;
  /** What this vendor supplies, when the list knew: "9 wines on your menu · priced, ordered". */
  supplies?: string | null;
}

type TwinTab = 'did' | 'terms' | 'people' | 'learned';
const TABS: { value: TwinTab; label: string }[] = [
  { value: 'did', label: 'How they did' },
  { value: 'terms', label: 'Terms' },
  { value: 'people', label: 'People' },
  { value: 'learned', label: 'Learned' },
];

function FactRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4" style={{ padding: '8px 0', fontSize: 14 }}>
      <span style={{ color: 'var(--ink-4)' }}>{label}</span>
      <span style={{ color: 'var(--ink-1)', textAlign: 'right', overflowWrap: 'anywhere' }}>{value}</span>
    </div>
  );
}

export function TwinSheet({ provider, onClose, focusUsualCurrency, onProviderSaved, supplies }: Props) {
  const [tab, setTab] = useState<TwinTab>(focusUsualCurrency ? 'terms' : 'did');
  const regions = provider.regionsCovered ?? provider.statesOrRegionsServed ?? [];
  // "How their mail reads" is for owners and managers only (the founder,
  // 2026-09-21: staff never see it). The gateway refuses anyone else with 403;
  // this only keeps staff from asking.
  const { user, activeRole } = useAuth();
  const role = activeRole ?? user?.role ?? null;
  const readsMail = role === 'owner' || role === 'manager';

  return (
    <Sheet
      open
      onClose={onClose}
      label={`${provider.name} — details`}
      eyebrow={businessTypeLabel(provider.primaryBusinessType)}
      title={provider.name}
    >
      <div className="pv-sheet" style={{ fontFamily: SANS, fontSize: 14, padding: '16px 16px 24px' }}>
        <SlidingPill<TwinTab> role="tablist" ariaLabel="About this vendor" value={tab} onChange={setTab} options={TABS} />

        {tab === 'did' && (
          <>
            {supplies && <p style={{ margin: '16px 0 0', color: 'var(--ink-2)' }}>{supplies}</p>}
            <LedgerCard providerId={provider.id} providerName={provider.name} />
            {readsMail && <MailTone providerId={provider.id} />}
          </>
        )}

        {tab === 'terms' && (
          <>
            <UsualCurrencySection
              providerId={provider.id}
              providerName={provider.name}
              takeFocus={focusUsualCurrency}
            />
            <div style={{ margin: '16px 0 0' }}>
              <FactRow label="Payment terms" value={provider.paymentTerms || EM} />
              <FactRow
                label="Minimum order"
                value={typeof provider.minimumOrder === 'number' ? provider.minimumOrder.toLocaleString() : EM}
              />
              <FactRow label="Lead time" value={fmtDays(provider.leadTimeDays)} />
            </div>
            <TermsSection providerId={provider.id} providerName={provider.name} />
          </>
        )}

        {tab === 'people' && (
          <>
            <div style={{ margin: '16px 0 0' }}>
              <VendorRecordEdit provider={provider} onSaved={(p) => onProviderSaved?.(p)} />
              <FactRow label="Email" value={provider.email || EM} />
              <FactRow label="Phone" value={provider.phone || EM} />
              <FactRow label="Regions" value={regions.length ? regions.join(', ') : EM} />
              <FactRow label="Last contact" value={fmtLastContact(provider.lastContactDate)} />
            </div>
            <ContactsSection providerId={provider.id} providerName={provider.name} />
            <BranchesSection providerId={provider.id} providerName={provider.name} />
            <RemoveVendor provider={provider} onRemoved={onClose} />
          </>
        )}

        {/* `data-ground="paper"`: the panel is hard-coded light and would sit as a
            white card on charcoal (ADR 0104 D9 is the decided escape). */}
        {tab === 'learned' && (
          <div className="mudavym" data-ground="paper" style={{ marginTop: 16 }}>
            <Suspense fallback={<p style={{ color: 'var(--ink-4)' }}>Opening the vendor’s record…</p>}>
              <ProviderIntelligencePanel providerId={provider.id} providerName={provider.name} />
            </Suspense>
          </div>
        )}
      </div>
    </Sheet>
  );
}

export default TwinSheet;
