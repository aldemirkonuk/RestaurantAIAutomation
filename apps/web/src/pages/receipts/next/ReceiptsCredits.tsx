/**
 * ReceiptsCredits — the credit ledger as a lane of the rebuilt /receipts
 * (ADR 0149 row 22: "a credits lane in /receipts", one of the four capabilities
 * with no Mudavym home before the cutover). `/credits` lands here as
 * `?tab=credits`.
 *
 * WHAT THIS LANE KEEPS HONEST
 *   1. CLAIMED IS NOT RECOVERED (credit-ledger.ts). A claim counts as recovered
 *      only once the vendor's credit memo is filed against it, at the amount the
 *      vendor allowed. The settle form therefore asks for both, and picks the
 *      memo from the documents this house already holds instead of asking a
 *      person to type an id (the legacy tab's `window.prompt`).
 *   2. ASKING DRAFTS, IT NEVER SENDS (founder, 2026-09-25, round 5; ADR 0230).
 *      Moving a claim to `requested` stamps who and when and drafts a letter to
 *      the vendor in /communications carrying the claim's facts. The draft
 *      leaves only when someone sends it from the composer, so the lane says
 *      "drafted, not sent" until the letter book says otherwise, and names the
 *      honest reasons there is no letter (no vendor, no address, a failed read).
 *   3. NO SUM ACROSS CURRENCIES. The gateway's combined figures add every claim
 *      whatever its currency; this lane prints `byCurrency`, one group per code,
 *      and each claim in its own code. Nothing is converted.
 *   4. A WINDOW IS NOT A TOTAL (ADR 0051 clause 2). The list is the oldest 200
 *      and the figures are computed behind 50,000 rows; either at its cap is a
 *      floor and carries `≥`.
 *   5. ABSENCE IS NOT HEALTH. An unanswered list is "reaching the gateway", a
 *      failed one says which source failed and in whose words, and a refusal
 *      (ADR 0167: owner or manager only) says who the ledger is kept for.
 *
 * The ledger is offered to the owner and managers of this house only
 * (ADR 0167, founder 2026-09-19: "Refuse staff on all four"); ReceiptsNext
 * decides that from the role IN THIS HOUSE and never mounts this for staff.
 */

import { ActButton } from '../../../components/mudavym/ActButton';
import { Collapse } from '../../../components/mudavym/Collapse';
import { Figure } from '../../../components/mudavym/Figure';
import { Arriving, SkeletonHead, SkeletonRows } from '../../../components/mudavym/Skeletons';
import { useReflow } from '../../../lib/mudavym/pageMotion';
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Sheet } from '@/components/mudavym/Sheet';
import { Why } from '@/components/mudavym/Why';
import { useAuth } from '@/contexts/AuthContext';
import { useProviders } from '@/hooks/queries/useProviderQueries';
import { VENDOR_UNNAMED } from '@/lib/mudavym/vendor';
import type {
  CreditLetterOutcome,
  CreditLetterRef,
  CreditRecost,
  CreditState,
  ProcurementCredit,
  RecoveryFigures,
} from '../../../services/api/credits';
import type { ProcurementDocument } from '../../../services/api/documents';
import { REASON_WORDS, reasonWords, STATE_WORDS } from '@/services/api/credit-words';
import { EM, GE, SANS, fmtDate, fmtMoney, sentence, serverMessage } from './rc2-format';
import {
  CHASED_STATES,
  CREDIT_MOVES,
  RECEIPTS_SERVER_WINDOWS,
  useActiveRestaurantId,
  useCreditMove,
  useReceiptsCreditsData,
  type ReceiptsCreditsData,
} from './useReceiptsNextData';

/* ─────────────────────────────────────────────────────────────── words ── */

// The reason and state words live beside the claim type (services/api/credit-words)
// so /receiving's draft card says them too; re-exported here for this page's callers.
export { REASON_WORDS, reasonWords, STATE_WORDS };

/** The move buttons, and the sentence each one writes to the ledger. */
export const MOVE_WORDS: Record<CreditState, { verb: string; writes: string }> = {
  open: { verb: 'Reopen', writes: '' },
  requested: {
    verb: 'Ask the vendor',
    writes:
      'Records that this credit is asked for, with your name and today’s date, and drafts a letter to the vendor in Communications carrying the claim’s facts. Nothing is sent until someone opens the draft there and sends it.',
  },
  promised: {
    verb: 'The vendor promised it',
    writes:
      'Records the vendor’s yes. A promise is not money: it is not counted as recovered until the credit memo is filed.',
  },
  credited: {
    verb: 'Settle against a credit memo',
    writes: 'Records the amount the vendor allowed and the credit memo that proves it. This closes the claim for good.',
  },
  rejected: {
    verb: 'The vendor refused',
    writes: 'Records the vendor’s refusal. The claim can still be asked again later.',
  },
  written_off: {
    verb: 'Write it off',
    writes: 'Stops chasing this claim. Nothing is recovered and it cannot be reopened.',
  },
};

/* ─────────────────────────────────────────────────────────────── style ── */

const CAP: CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: 'var(--ink-4, #665D50)',
};

const NOTE: CSSProperties = {
  fontFamily: SANS,
  fontSize: 14,
  color: 'var(--ink-4, #665D50)',
  margin: 0,
};

/* ────────────────────────────────────────────────────────────── helpers ── */

function ageDays(iso: string | null | undefined, now: number): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((now - t) / 86_400_000));
}

function fmtRate(r: number | null | undefined): string {
  if (r == null || !Number.isFinite(r)) return EM;
  return `${Math.round(r * 100)}%`;
}

function useVendorNames(): Map<string, string> {
  const rid = useActiveRestaurantId();
  const providers = useProviders(rid ?? '');
  return useMemo(() => {
    const out = new Map<string, string>();
    for (const p of providers.data ?? []) {
      const name = typeof p.name === 'string' ? p.name.trim() : '';
      if (p.id && name) out.set(p.id, name);
    }
    return out;
  }, [providers.data]);
}

/**
 * Which memos already settle other claims. A vendor may settle two claims on
 * one memo, so the server allows it; the picker says so rather than letting a
 * person file the same memo twice without noticing.
 */
function settledByMemo(claims: ProcurementCredit[] | null, except: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of claims ?? [])
    if (c.id !== except && c.credit_document_id)
      out.set(c.credit_document_id, (out.get(c.credit_document_id) ?? 0) + 1);
  return out;
}

function vendorOf(c: ProcurementCredit, names: Map<string, string>): string {
  return (c.provider_id && names.get(c.provider_id)) || VENDOR_UNNAMED;
}

/* ──────────────────────────────────────────────────────────── figures ── */

function CurrencyFigures({
  code,
  figures,
  floor,
}: {
  code: string | null;
  figures: RecoveryFigures;
  floor: string;
}) {
  const money = (n: number) => `${floor}${fmtMoney(n, code)}`;
  const rest: Array<[string, number, string]> = [
    ['Promised', figures.promised, 'The vendor said yes — not money yet'],
    ['Recovered', figures.recovered, 'Settled by a credit memo, at the amount allowed'],
    ['Refused', figures.rejected, 'Asked for and turned down'],
  ];
  return (
    <div className="rc-owed">
      <div title="Opened or asked, not yet answered">
        <p className="rc-owed-label">Outstanding</p>
        <p className="rc-owed-sum">
          <Figure value={figures.outstanding} format={money} />
        </p>
        <p className="bk-sub" style={{ margin: 0 }}>
          {floor}
          {figures.openClaims} open {figures.openClaims === 1 ? 'claim' : 'claims'}
          {figures.oldestOpenDays == null
            ? ''
            : ` · oldest ${floor}${figures.oldestOpenDays} ${figures.oldestOpenDays === 1 ? 'day' : 'days'}`}
          {figures.settlementRate == null ? '' : ` · ${fmtRate(figures.settlementRate)} of answered claims credited`}
        </p>
      </div>
      <dl className="rc-owed-rest">
        {rest.map(([label, value, hint]) => (
          <div key={label} title={hint}>
            <dt className="bk-sub">{label}</dt>
            <dd className="bk-sum">
              <Figure value={value} format={money} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Figures({ data }: { data: ReceiptsCreditsData }) {
  const { stats } = data;
  if (stats === null) return null;
  const floor = data.statsFloor ? GE : '';
  const groups = stats.byCurrency ? Object.entries(stats.byCurrency) : null;

  return (
    <section aria-label="Recovery figures" style={{ display: 'grid', gap: 12 }}>
      {data.statsFloor && (
        <p style={NOTE}>
          {stats.capped
            ? `These figures come from the first ${RECEIPTS_SERVER_WINDOWS.RECOVERY_STATS.toLocaleString()} claims only, so each one is a floor (${GE}).`
            : `Mudavym did not say whether it read every claim (it reads at most ${RECEIPTS_SERVER_WINDOWS.RECOVERY_STATS.toLocaleString()}), so each figure is shown as a floor (${GE}).`}
        </p>
      )}
      {groups === null ? (
        // An older gateway with no per-currency figures: the combined ones are
        // all there is, and their currency is not stated.
        <CurrencyFigures code={null} figures={stats} floor={floor} />
      ) : groups.length === 0 ? (
        <p className="rc-quiet">
          No credit claim has been opened at this house. When an invoice bills more than was
          agreed or arrived, the claim opens here.
        </p>
      ) : (
        groups.map(([code, figures]) => (
          <div key={code}>
            {groups.length > 1 && (
              <p style={{ ...CAP, marginBottom: 6 }}>
                Claims in {code}, kept apart
              </p>
            )}
            <CurrencyFigures code={code} figures={figures} floor={floor} />
          </div>
        ))
      )}
    </section>
  );
}

/* ──────────────────────────────────────────────────────────── the list ── */

function ClaimRow({
  claim,
  vendor,
  now,
  selected,
  onOpen,
}: {
  claim: ProcurementCredit;
  vendor: string;
  now: number;
  selected: boolean;
  onOpen: () => void;
}) {
  const age = ageDays(claim.opened_at, now);
  const [short] = (STATE_WORDS[claim.state] ?? claim.state).split(' — ');
  return (
    <button type="button" onClick={onOpen} aria-pressed={selected} className="bk-row">
      <span className="bk-main">
        <span className="bk-name" title={vendor}>{vendor}</span>
        <span className="bk-sub">
          {reasonWords(claim.reason)}
          {age == null ? '' : ` · ${age === 0 ? 'today' : `${age} ${age === 1 ? 'day' : 'days'} ago`}`}
        </span>
      </span>
      <span className="bk-end">
        <span className="bk-sum">{fmtMoney(claim.claimed_amount, claim.currency)}</span>
        <span className="bk-chip" data-tone={claim.self_evidenced ? 'ok' : undefined} title={STATE_WORDS[claim.state]}>
          {short}
          {claim.self_evidenced && <span title={`Provable from the vendor’s own paperwork${CHASED_STATES.includes(claim.state) ? ': worth a phone call first' : ''}`}> · Provable</span>}
        </span>
      </span>
    </button>
  );
}

/* ────────────────────────────────────────────────────────── the sheet ── */

function SettleForm({
  claim,
  memos,
  memosCapped,
  memosFailed,
  settledBy,
  pending,
  refused,
  onSettle,
  onCancel,
}: {
  claim: ProcurementCredit;
  memos: ProcurementDocument[] | null;
  /** Memo id → how many OTHER claims it already settles (from the loaded list). */
  settledBy: Map<string, number>;
  memosCapped: boolean;
  memosFailed: boolean;
  pending: boolean;
  refused: boolean;
  onSettle: (amount: number, memoId: string) => void;
  onCancel: () => void;
}) {
  const [memoId, setMemoId] = useState<string | null>(null);
  const [amountRaw, setAmountRaw] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  // The claim's own vendor first: a memo from another vendor settles nothing
  // here, but the house may file memos without a vendor, so none is hidden.
  const ordered = useMemo(() => {
    if (!memos) return null;
    const same = memos.filter((m) => claim.provider_id && m.provider_id === claim.provider_id);
    const rest = memos.filter((m) => !(claim.provider_id && m.provider_id === claim.provider_id));
    return [...same, ...rest];
  }, [memos, claim.provider_id]);

  const submit = () => {
    const amount = Number(amountRaw.trim());
    if (!memoId) {
      setProblem('Choose the credit memo that settles this claim.');
      return;
    }
    if (amountRaw.trim() === '' || !Number.isFinite(amount) || amount < 0) {
      setProblem('Enter the amount the vendor allowed, as a number of zero or more.');
      return;
    }
    setProblem(null);
    onSettle(amount, memoId);
  };

  return (
    <div
      style={{
        border: '1px solid var(--paper-2, #EAE4D8)',
        borderRadius: 12,
        padding: 16,
        display: 'grid',
        gap: 12,
      }}
    >
      <p style={{ ...NOTE, color: 'var(--ink-2, #4F473C)' }}>{MOVE_WORDS.credited.writes}</p>

      <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
        <legend style={{ ...CAP, marginBottom: 6 }}>The credit memo</legend>
        {ordered === null ? (
          <p style={NOTE}>
            {memosFailed
              ? 'The credit memos on file could not be read, so none can be chosen. Try again from the ledger.'
              : 'Reading the credit memos on file…'}
          </p>
        ) : ordered.length === 0 ? (
          <p style={NOTE}>
            No credit memo is on file at this house. When the vendor sends it, it lands in Receipts;
            the claim can be settled then. Until then it stays unrecovered, however firm the promise.
          </p>
        ) : (
          <div style={{ display: 'grid', gap: 4 }}>
            {memosCapped && (
              <p style={NOTE}>
                Showing the newest {GE}
                {RECEIPTS_SERVER_WINDOWS.CREDIT_MEMOS} credit memos; an older one is not listed here.
              </p>
            )}
            {ordered.map((m) => {
              const sameVendor = !!claim.provider_id && m.provider_id === claim.provider_id;
              const otherCurrency =
                !!m.currency && !!claim.currency && m.currency !== claim.currency;
              return (
                <label
                  key={m.id}
                  style={{
                    display: 'flex',
                    gap: 12,
                    alignItems: 'center',
                    minHeight: 44,
                    fontFamily: SANS,
                    fontSize: 14,
                    color: 'var(--ink-1, #211C16)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="radio"
                    name={`memo-${claim.id}`}
                    value={m.id}
                    checked={memoId === m.id}
                    onChange={() => setMemoId(m.id)}
                  />
                  <span>
                    Credit memo {m.doc_number || EM} · {fmtDate(m.doc_date)} ·{' '}
                    {fmtMoney(m.total, m.currency)}
                    {sameVendor ? ' · this claim’s vendor' : ''}
                    {m.status !== 'verified' ? ' · not yet verified' : ''}
                    {otherCurrency ? ` · in ${m.currency}, the claim is in ${claim.currency}` : ''}
                    {settledBy.get(m.id)
                      ? ` · already settles ${settledBy.get(m.id)} other ${settledBy.get(m.id) === 1 ? 'claim' : 'claims'}`
                      : ''}
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </fieldset>

      <label style={{ display: 'grid', gap: 4, fontFamily: SANS, fontSize: 14 }}>
        <span style={CAP}>What the vendor allowed</span>
        <input className="bk-field"
          inputMode="decimal"
          value={amountRaw}
          onChange={(e) => setAmountRaw(e.target.value)}
          placeholder={`claimed ${fmtMoney(claim.claimed_amount, claim.currency)}`}
          aria-describedby={`allowed-hint-${claim.id}`}
          style={{ maxWidth: 200 }}
        />
        <span id={`allowed-hint-${claim.id}`} style={{ ...NOTE, fontSize: 12 }}>
          The memo’s figure, not the claim’s: vendors often allow part of what was asked.
        </span>
      </label>

      {problem && (
        <p role="alert" style={{ ...NOTE, color: 'var(--ink-1, #211C16)' }}>
          {problem}
        </p>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <ActButton
          tone="none"
          className="bk-btn bk-btn--main"
          state={pending ? 'busy' : refused ? 'failed' : 'idle'}
          busyLabel="Recording…"
          doneLabel=""
          failedLabel=""
          onClick={submit}
          disabled={!ordered || ordered.length === 0}
        >
          Record the settlement
        </ActButton>
        <button className="bk-btn" type="button" onClick={onCancel}  disabled={pending}>
          Not now
        </button>
      </div>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '104px minmax(0,1fr)', gap: 16, padding: '8px 0' }}>
      <dt style={CAP}>{label}</dt>
      <dd style={{ margin: 0, fontFamily: SANS, fontSize: 14, color: 'var(--ink-1, #211C16)' }}>{children}</dd>
    </div>
  );
}

/**
 * The claim's letter (ADR 0230), in the letter book's own words. A draft links
 * to itself in /communications, where sending it is the approval. Every "no
 * letter" says which kind: no vendor to write to, no address, a read that
 * failed, or a claim asked for before letters were drafted.
 */
export function letterWords(l: CreditLetterRef): string {
  switch (l.status) {
    case 'HOUSE_DRAFT':
      return l.to ? `Drafted to ${l.to} — not sent` : 'Drafted — not sent; the vendor has no address in the book yet';
    case 'HOUSE_QUEUED':
      return `Queued to ${l.to ?? 'the vendor'} — inside its undo window, not sent yet`;
    case 'SENDING':
      return 'Being handed to the mailbox — not confirmed sent yet';
    case 'SENT':
      return `Sent to ${l.to ?? 'the vendor'}${l.sentAt ? ` on ${fmtDate(l.sentAt)}` : ''}`;
    case 'HOUSE_CANCELLED':
      return 'Discarded — never sent';
    case 'HOUSE_FAILED':
      return 'Not sent — the mailbox refused it';
    default:
      return l.status.toLowerCase();
  }
}

function ClaimLetter({ claim, outcome }: { claim: ProcurementCredit; outcome: CreditLetterOutcome | null }) {
  const latest = claim.letters?.[0] ?? null;
  // The move's own answer first: it is newer than the list the sheet opened on.
  if (outcome && outcome.state !== 'existing') {
    return (
      <span>
        {outcome.says}
        {outcome.id && (
          <>
            {' '}
            <Link to={`/communications?draft=${outcome.id}`} className="bk-link">
              Open the draft
            </Link>
          </>
        )}
      </span>
    );
  }
  if (claim.letters === null) {
    return (
      <span>
        Unknown — this claim’s letters could not be confirmed. Either the read failed, or Mudavym, which
        reads at most {RECEIPTS_SERVER_WINDOWS.CREDIT_LETTERS} letters across these claims, left this
        one out; whether one was drafted is not known either way.
      </span>
    );
  }
  if (!latest) {
    return claim.provider_id ? (
      <span>No letter was drafted for this claim.</span>
    ) : (
      <span>This claim names no vendor, so there is nobody to write to.</span>
    );
  }
  return (
    <span>
      {letterWords(latest)}
      {latest.status === 'HOUSE_DRAFT' && (
        <>
          {' '}
          <Link to={`/communications?draft=${latest.id}`} className="bk-link">
            Open the draft
          </Link>
        </>
      )}
    </span>
  );
}

/**
 * r110 (DD-r109-29): ONE sentence on what a recorded credit did to the cost of
 * the bottles it covers, in the house's words. Nothing when the gateway said
 * nothing; a failure is said as a failure, never as "unchanged".
 */
export function recostWords(r: CreditRecost | undefined): string {
  if (!r) return '';
  if (!r.ok) return `The credit is recorded, but the cost of its bottles could not be changed: ${sentence(r.error)}`;
  if (!r.costField) return r.note ? `The cost of its bottles does not change: ${sentence(r.note)}` : '';
  const recosted = r.deliveries.reduce((n, d) => n + d.recosted.length, 0);
  const sales = r.deliveries.reduce((n, d) => n + d.salesRestated, 0);
  const kept = r.deliveries.flatMap((d) => d.kept);
  if (kept.length) return `The cost of its bottles is held, not lowered: ${sentence(kept[0].reason)}`;
  if (recosted === 0) {
    const waiting = r.deliveries.find((d) => d.note);
    if (waiting) return 'Its delivery is not checked yet; checking it costs the credited price.';
    // F10 (r110 walk): a checked delivery with no lot left for the line moved
    // nothing. Said, not left silent; with no delivery at all nothing is claimed.
    return r.deliveries.length > 0 ? 'No bottle of this line is on the shelf, so no cost changed.' : '';
  }
  return sales > 0
    ? `Its bottles now cost the credited price, and ${sales === 1 ? 'one sale' : `${sales} sales`} already made from them ${sales === 1 ? 'was' : 'were'} re-costed.`
    : 'Its bottles now cost the credited price.';
}

function ClaimSheet({
  claim,
  vendor,
  data,
  onClose,
}: {
  claim: ProcurementCredit;
  vendor: string;
  data: ReceiptsCreditsData;
  onClose: () => void;
}) {
  const move = useCreditMove();
  const [letter, setLetter] = useState<CreditLetterOutcome | null>(null);
  const [armed, setArmed] = useState<CreditState | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const moves = CREDIT_MOVES[claim.state] ?? [];
  const memo = claim.credit_document_id
    ? data.memos?.find((m) => m.id === claim.credit_document_id) ?? null
    : null;

  const run = (to: CreditState, extra: { creditedAmount?: number; creditDocumentId?: string } = {}) => {
    setRefusal(null);
    setDone(null);
    move.mutate(
      { id: claim.id, to, ...extra },
      {
        onSuccess: (saved) => {
          setArmed(null);
          if (saved?.letter) setLetter(saved.letter);
          setDone(`Recorded: ${STATE_WORDS[to]}. ${recostWords(saved?.recost)}`.trim());
        },
        onError: (e) =>
          setRefusal(
            `${sentence(serverMessage(e, 'Nothing was recorded.'))} The claim is unchanged.`,
          ),
      },
    );
  };

  return (
    <Sheet
      open
      onClose={onClose}
      label="One vendor credit claim. Each move below writes the claim's new state to the ledger; closing writes nothing."
      eyebrow="Credit claim"
      title={reasonWords(claim.reason)}
      closeLabel="Close"
    >
      <dl style={{ margin: 0 }}>
        <Fact label="Vendor">{vendor}</Fact>
        <Fact label="Claimed">
          {fmtMoney(claim.claimed_amount, claim.currency)}
          {/* "btl" was a wine word; a claim can be for anything the house buys (W38). */}
          {claim.claimed_qty != null ? ` · quantity ${claim.claimed_qty}` : ''}
        </Fact>
        <Fact label="What happened">{claim.summary?.trim() || EM}</Fact>
        <Fact label="State">{STATE_WORDS[claim.state] ?? claim.state}</Fact>
        <Fact label="Evidence">
          {claim.self_evidenced
            ? `Provable from the vendor’s own paperwork${CHASED_STATES.includes(claim.state) ? ': worth a phone call first' : ''}`
            : 'Our count or our price against their invoice'}
        </Fact>
        <Fact label="Opened">{fmtDate(claim.opened_at)}</Fact>
        <Fact label="Asked">{claim.requested_at ? fmtDate(claim.requested_at) : 'Not recorded'}</Fact>
        {claim.promised_at && <Fact label="Promised">{fmtDate(claim.promised_at)}</Fact>}
        {claim.settled_at && <Fact label="Closed">{fmtDate(claim.settled_at)}</Fact>}
        {claim.state === 'credited' && (
          <Fact label="Allowed">{fmtMoney(claim.credited_amount, claim.currency)}</Fact>
        )}
        <Fact label="Invoice">
          {claim.document_id ? (
            <Link className="bk-link" to={`/documents/${claim.document_id}`}>
              Open the invoice this claim was raised on
            </Link>
          ) : (
            'No invoice is attached to this claim'
          )}
        </Fact>
        {claim.credit_document_id && (
          <Fact label="Credit memo">
            <Link className="bk-link" to={`/documents/${claim.credit_document_id}`}>
              {memo?.doc_number ? `Open credit memo ${memo.doc_number}` : 'Open the credit memo'}
            </Link>
          </Fact>
        )}
        {claim.notes?.trim() && <Fact label="Notes">{claim.notes.trim()}</Fact>}
        {(claim.state !== 'open' || letter) && (
          <Fact label="Letter">
            <ClaimLetter claim={claim} outcome={letter} />
          </Fact>
        )}
      </dl>

      <div style={{ marginTop: 16, display: 'grid', gap: 12 }}>
        {moves.length === 0 ? (
          <p style={NOTE}>
            {claim.state === 'credited'
              ? 'Settled. A recovered claim cannot be reopened, so the same money is never counted twice.'
              : 'Written off. This claim is closed and cannot be reopened.'}
          </p>
        ) : armed === 'credited' ? (
          <SettleForm
            claim={claim}
            memos={data.memos}
            memosCapped={data.memosCapped}
            memosFailed={data.memos === null && data.failures.some((f) => f.startsWith('the credit memos'))}
            settledBy={settledByMemo(data.claims, claim.id)}
            pending={move.isPending}
            refused={refusal !== null}
            onSettle={(amount, memoId) => run('credited', { creditedAmount: amount, creditDocumentId: memoId })}
            onCancel={() => setArmed(null)}
          />
        ) : armed ? (
          <div
            style={{
              border: '1px solid var(--paper-2, #EAE4D8)',
              borderRadius: 12,
              padding: 16,
              display: 'grid',
              gap: 12,
            }}
          >
            <p style={{ ...NOTE, color: 'var(--ink-2, #4F473C)' }}>{MOVE_WORDS[armed].writes}</p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <ActButton
                tone="none"
                className="bk-btn bk-btn--main"
                state={move.isPending ? 'busy' : refusal ? 'failed' : 'idle'}
                busyLabel="Recording…"
                doneLabel=""
                failedLabel=""
                onClick={() => run(armed)}
              >
                {`Record: ${MOVE_WORDS[armed].verb.toLowerCase()}`}
              </ActButton>
              <button className="bk-btn" type="button" onClick={() => setArmed(null)}  disabled={move.isPending}>
                Not now
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 8 }}>
            <span style={CAP}>What happened next</span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {moves.map((to) => (
                <button className="bk-btn" key={to} type="button" onClick={() => setArmed(to)} >
                  {claim.state === 'rejected' && to === 'requested' ? 'Ask the vendor again' : MOVE_WORDS[to].verb}
                </button>
              ))}
            </div>
            {claim.state === 'open' && (
              <p style={NOTE}>
                Asking drafts a letter to the vendor in Communications. Nothing is sent until someone there sends it.
              </p>
            )}
          </div>
        )}

        {refusal && (
          <p role="alert" className="mdv-arrive" style={{ ...NOTE, color: 'var(--ink-1, #211C16)' }}>
            {refusal}
          </p>
        )}
        {done && (
          <p role="status" className="mdv-arrive" style={{ ...NOTE, color: 'var(--seal-deep, #14515C)' }}>
            {done}
          </p>
        )}
      </div>
    </Sheet>
  );
}

/* ──────────────────────────────────────────────────────────── the lane ── */

export function ReceiptsCredits() {
  const data = useReceiptsCreditsData(true);
  const names = useVendorNames();
  const { activeRole, user } = useAuth();
  /*
   * THE URL IS THE SELECTION, as `?doc=` is on Receipts (walk-through W20,
   * 2026-10-01). The house counter's "Credits promised" act links here as
   * `?tab=credits&credit=<procurement_credits id>` (DASH-W16e); until now the
   * id was ignored and the reader landed on the list with nothing chosen.
   * Opening a claim writes `credit`; closing its sheet removes it.
   */
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get('credit');
  const setSelectedId = (id: string | null) => {
    const params = new URLSearchParams(searchParams);
    if (id) params.set('credit', id);
    else params.delete('credit');
    setSearchParams(params);
  };
  const [showClosed, setShowClosed] = useState(false);
  // One clock per render of the list, so every row ages against the same now.
  const now = Date.now();

  const chased = (data.claims ?? []).filter((c) => CHASED_STATES.includes(c.state));
  // A claim that leaves the list takes its place with it, where the eye can follow.
  const chasedRows = useReflow<HTMLDivElement>(chased.map((c) => c.id).join());
  const closed = (data.claims ?? []).filter((c) => !CHASED_STATES.includes(c.state));
  const selected = data.claims?.find((c) => c.id === selectedId) ?? null;
  const listFloor = data.claimsCapped ? GE : '';
  // Exactly when <Figures> prints "No credit claim has been opened at this house."
  const saidNoClaim =
    data.claims !== null &&
    data.claims.length === 0 &&
    data.stats?.byCurrency != null &&
    Object.keys(data.stats.byCurrency).length === 0;
  // A linked claim that is already closed lives in the folded list: unfold it.
  const selectedClosed = selected !== null && !CHASED_STATES.includes(selected.state);
  // In the same render, not an effect: an effect lands after the sheet's first
  // paint, so the list showed folded for a frame and then jumped open, and a
  // check could land in that frame (audit of #586, walk-through RECEIPTS-W50).
  const [unfoldedFor, setUnfoldedFor] = useState(false);
  if (selectedClosed !== unfoldedFor) {
    setUnfoldedFor(selectedClosed);
    if (selectedClosed) setShowClosed(true);
  }

  if (data.noRestaurant) {
    return (
      <p role="alert" style={{ ...NOTE, color: 'var(--ink-2, #4F473C)' }}>
        No restaurant is selected, so this house’s credit ledger was never requested. Nothing here is
        claimed — this is not an empty ledger.
      </p>
    );
  }

  if (data.refused) {
    const role = activeRole ?? user?.role ?? null;
    return (
      <p role="alert" style={{ ...NOTE, color: 'var(--ink-2, #4F473C)' }}>
        The credit ledger is kept for the owner and managers of this house, and Mudavym refused
        it to this session
        {role ? ` (signed in as ${role} here)` : ''}. Nothing below is claimed.
      </p>
    );
  }

  return (
    <div className="rc-credits">
      {data.failures.length > 0 && (
        <div
          role="alert"
          className="rc-note"
        >
          <span style={{ flex: '1 1 320px' }}>
            Could not read {data.failures.join('; ')}. What is not shown is unknown, not empty.
          </span>
          <button className="bk-btn" type="button" onClick={data.refetch}>
            Try again
          </button>
        </div>
      )}

      {data.stats === null && !data.failures.some((f) => f.startsWith('the recovery')) && (
        <Arriving ready={false} label="Reading the recovery figures…" shape={<div style={{ minHeight: 172 }}><SkeletonHead /></div>}>
          {null}
        </Arriving>
      )}
      <Figures data={data} />

      {selectedId && data.claims !== null && !selected && (
        <div
          data-testid="credit-not-here"
          className="rc-note"
        >
          <p style={{ margin: 0, flex: '1 1 320px' }}>
            The link asked for a credit claim that is not in this house&apos;s ledger. It may belong to
            another house
            {data.claimsCapped
              ? `, or be newer than the oldest ${RECEIPTS_SERVER_WINDOWS.CREDITS_LIST} claims shown here`
              : ''}
            .
          </p>
          <button className="bk-btn" type="button" onClick={() => setSelectedId(null)}>
            Clear the link
          </button>
        </div>
      )}

      {/* SAID ONCE (walk-through W24, 2026-10-01): when the figures above
          already say no claim was ever opened, an empty "Being chased"
          section only says it again. */}
      {!saidNoClaim && (
        <section aria-label="Claims being chased">
          <h2 className="bk-head">
            Being chased{' '}
            {data.claims !== null && (
              <span className="bk-count">
                {listFloor}
                {chased.length} · oldest first
              </span>
            )}
          </h2>
          {data.claimsCapped && (
            <p style={{ ...NOTE, marginBottom: 6 }}>
              Mudavym shows the oldest {RECEIPTS_SERVER_WINDOWS.CREDITS_LIST} claims, and this
              list is full — newer claims exist that are not shown here, and every count is a floor (
              {GE}).
            </p>
          )}
          {data.claims === null ? (
            // Never an empty heading (walk-through W26): a failed read says so here too.
            data.failures.some((f) => f.startsWith('the claims')) ? (
              <p style={NOTE}>Not read: see the note above.</p>
            ) : (
              <Arriving ready={false} label="Reading the claims…" shape={<SkeletonRows rows={5} rowHeight={72} />}>
                {null}
              </Arriving>
            )
          ) : chased.length === 0 ? (
            // An empty last answer is not a present "none" while its refresh
            // is failing (audit of #586, walk-through RECEIPTS-W50b).
            <p style={NOTE}>
              {data.failures.some((f) => f.startsWith('the claims'))
                ? 'Not read: see the note above.'
                : 'No claim is being chased right now.'}
            </p>
          ) : (
            <div className="bk-list mdv-handed" ref={chasedRows}>
              {chased.map((c) => (
                <div key={c.id} data-key={c.id}>
                <ClaimRow
                  claim={c}
                  vendor={vendorOf(c, names)}
                  now={now}
                  selected={c.id === selectedId}
                  onOpen={() => setSelectedId(c.id)}
                />
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {data.claims !== null && closed.length > 0 && (
        <section aria-label="Closed claims">
          <button
            type="button"
            onClick={() => setShowClosed((v) => !v)}
            aria-expanded={showClosed}
            className="bk-row"
          >
            <span className="bk-main bk-name">Closed</span>
            <span className="bk-end bk-count">
              {listFloor}
              {closed.length}
            </span>
            <span className="bk-chevron" aria-hidden="true" />
          </button>
          <Collapse open={showClosed} unmountWhenClosed>
            <div className="bk-list">
              {closed.map((c) => (
                <ClaimRow
                  key={c.id}
                  claim={c}
                  vendor={vendorOf(c, names)}
                  now={now}
                  selected={c.id === selectedId}
                  onOpen={() => setSelectedId(c.id)}
                />
              ))}
            </div>
          </Collapse>
        </section>
      )}

      {!saidNoClaim && (
        <Why label="How a claim counts">
          A claim counts as recovered only when the vendor’s credit memo is filed against it. Mudavym does not send these
          claims; when someone asks the vendor, they record it here. Provable means the vendor’s own paperwork shows
          it{(data.stats?.selfEvidencedOpen ?? 0) > 0 ? `: ${data.statsFloor ? GE : ''}${data.stats?.selfEvidencedOpen} open now, worth a phone call first` : ''}.
        </Why>
      )}

      {selected && (
        <ClaimSheet
          key={selected.id}
          claim={selected}
          vendor={vendorOf(selected, names)}
          data={data}
          onClose={() => setSelectedId(null)}
        />
      )}
    </div>
  );
}

export default ReceiptsCredits;
