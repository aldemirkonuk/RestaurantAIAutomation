/**
 * ReceiptsNext — the Mudavym redesign of `/receipts` (ADR 0045 §5 wave,
 * MAKEOVER-VERDICTS: KEEP+, "the most demanding brief in the set").
 *
 * The founder's four requirements, built:
 * 1. Everything from the orders is compressed into this surface — the
 *    review queue and the deliveries still WITHOUT paperwork share it.
 * 2. Backend integrated without overcrowding: one queue, one selected
 *    document, detail on demand.
 * 3. "Make sure it is the right invoice": THE SCAN ITSELF sits beside the
 *    lines — a screen that asks a human to certify a transcription must show
 *    them the page it was transcribed from — the linked order rides above
 *    them, and the matcher's pairings are shown with their reasons and their
 *    confidences.
 *
 *    Correction: this docblock previously said the matcher's pairings are
 *    "never auto-written". That was false. `POST :id/match` WRITES every
 *    unambiguous vendor-SKU pairing before it answers (line-matcher.ts:282-296,
 *    documents.controller.ts:209-224) and returns them under `applied`; only
 *    `suggested` is withheld pending a human. The page now names the applied
 *    ones, shows their confidence, and offers Unlink for each — a comment that
 *    misdescribes the code is worse than no comment.
 * 4. "We can edit, and we can just confirm it right away": qty / unit price
 *    / line total are editable in place (pre-verification only), the
 *    recomputed tie-out lands with the response, and confirmation is the
 *    swipe-up ceremony the founder named, asserting exactly what verify
 *    asserts: the transcription is faithful. Nothing here applies stock.
 *
 * Motions (06-pages/receipts.md §1b): swipe-up confirm (pour-rate fill,
 * tuck on early release); row settle for the doc open; ink micro-states.
 */

import { invalidateItemReads } from '../../inventory/next/item-queries';
import { Fragment, lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMudavymDesign } from '../../../lib/mudavym/useMudavymDesign';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HoldToApprove, Wordmark } from '@/components/mudavym';
import {
  documentsApi,
  type DocumentLineMatch,
  type LinePart,
  type ProcurementDocument,
  type ProcurementDocumentLine,
} from '../../../services/api/documents';
import { getOrder } from '../../../services/api/orders';
import { canonicalApi } from '../../../services/api/canonical';
import { useAuth } from '@/contexts/AuthContext';
import { ReceiptsCloseMonth } from './ReceiptsCloseMonth';
import { ReceiptsPriceMovers } from './ReceiptsPriceMovers';
// The ONE ISO 4217 list, shared with the sign-up currency step. A second list
// here is how `TL` becomes a fourth kind of lira.
import {
  CURRENCY_CODES,
  CURRENCY_NOT_RECORDED,
  currencyLabel,
} from '@/lib/currency';
import { ink, settle } from '../../../lib/mudavym/motion';
import { vendorClause } from '../../../lib/mudavym/vendor';
import {
  EM,
  GE,
  MONO,
  SANS,
  SERIF,
  certaintyState,
  fmtDate,
  fmtMoney,
  isSignedUrlExpired,
  moneyName,
  parseCell,
  sentence,
  serverMessage,
} from './rc2-format';
import { DOC_TYPE_LABELS, nameCarriesYear, unitWord } from '../../../components/documents/canonical-format';
import { qtyUnitWord, takesPackSize } from './lineUnits';
import { SwipeToConfirm } from './SwipeToConfirm';
import { ReceiptsSalesReport } from './ReceiptsSalesReport';
import { SplitPaperAction } from './SplitSheet';
import { SealedChangesPart } from './ReceiptsSealedChanges';
import { RecipeImpactNote, recipeImpactKey } from './ReceiptsRecipeImpact';
import { ReceiptsCoverage } from './ReceiptsCoverage';
import { ReceiptsUnderCost } from './ReceiptsUnderCost';
import { PurchasesByCategoryRow } from './ReceiptsPurchasesByCategory';
import { DepositsHeldRow } from './ReceiptsDepositsHeld';
import { BillsForBooksRow } from './ReceiptsBills';
import { readLaneRows, writeLaneRows } from './laneMemory';
import { ReceiptsStatementTieout } from './ReceiptsStatementTieout';
import { DoorWorklist } from './DoorWorklist';
import { LineSplitRow, splittable } from './LineSplit';
import {
  RECEIPTS_SERVER_WINDOWS,
  useActiveRestaurantId,
  useReceiptsNextData,
  useWarmReceiptsCredits,
} from './useReceiptsNextData';
import { ReceiptsIntake } from './ReceiptsIntake';

// The credit ledger is this page's second lane (ADR 0149 row 22). `/credits`
// lands here as `?tab=credits`. Until 2026-09-25 that tab lazy-loaded the
// LEGACY `ReceiptsPage`, so a live Mudavym route still rendered the old design
// for one tab; it now renders `ReceiptsCredits`, and nothing on a live route
// imports the legacy page (its only importer is App.tsx's `legacy` slot, which
// `receipts` being in LIVE_PAGES never reaches outside a QA override).
/** 'filed at 1 TRY = ...' reads 'Costed at 1 TRY = ...' (r106: never 'Costed filed at'). */
function costedAt(sentence: string): string {
  return `Costed at ${sentence.replace(/^filed at /, '')}`;
}

const ReceiptsCredits = lazy(() =>
  import('./ReceiptsCredits').then((m) => ({ default: m.ReceiptsCredits })),
);
// The chunk is fetched with the reads when the Credits tab is hovered, focused or touched.
const warmCreditsChunk = () => void import('./ReceiptsCredits');

/**
 * Whether this person is offered the credit ledger. ADR 0167 (founder
 * 2026-09-19, "Refuse staff on all four"; RolesGuard exact since ADR 0164):
 * the gateway answers the list, the figures and every move only for the
 * owner or a manager of the house in the token — `admin` is refused there
 * too, the same as staff. The role read is the one IN THIS HOUSE,
 * `activeRole`; `user.role` is the global `users.role` and only the fallback
 * while no house is active. An unrecognised role is treated as staff, as the
 * server does.
 *
 * Fixed in the PR #476 audit (round 1): this had reintroduced admin, the
 * exact bug PR #395's audit already found and fixed on the legacy
 * `ReceiptsPage.tsx` (`canSeeCredits`, which admits owner/manager only).
 */
export function canSeeCreditLedger(
  activeRole: string | null | undefined,
  globalRole: string | null | undefined,
): boolean {
  const role = (activeRole ?? globalRole ?? '').toLowerCase();
  return role === 'owner' || role === 'manager';
}
const CanonicalDocumentPage = lazy(() =>
  import('../../documents/next/CanonicalDocumentPage').then((m) => ({
    default: m.CanonicalDocumentPage,
  })),
);

/*
 * ONE WORD MAP, THE SHEET'S (walk-through RECEIPTS-W44, 2026-10-01). This page
 * kept its own copy with seven of the twelve types, so an irsaliye listed
 * among the clean papers read "delivery_note". A type outside the map is
 * "Document", never its stored code.
 */
const TYPE_LABELS: Record<string, string> = DOC_TYPE_LABELS;
const typeLabel = (t: string) => TYPE_LABELS[t] ?? TYPE_LABELS.unknown;

function TieOutLine({ doc, seesAmounts = true }: { doc: ProcurementDocument; seesAmounts?: boolean }) {
  // In words, not as a meter reading (walk-through W23, 2026-10-01).
  if (doc.ties_out === null)
    return (
      <span style={{ fontSize: 12, color: 'var(--ink-4, #665D50)' }}>
        No stated total to test the lines against.
      </span>
    );
  if (doc.ties_out)
    return (
      <span style={{ fontSize: 12, color: 'var(--seal-deep, #14515C)' }}>
        The lines add up to the stated total.
      </span>
    );
  // B4 verify: by how much is the house's money; staff are told only that it
  // does not add up (the gateway withholds the figure from them).
  if (!seesAmounts)
    return (
      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-1, #211C16)' }}>
        The total does not match the lines.
      </span>
    );
  return (
    <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-1, #211C16)' }}>
      The total is off by{' '}
      {doc.tie_out_delta == null ? EM : fmtMoney(Math.abs(doc.tie_out_delta), doc.currency)} from the lines.
    </span>
  );
}

/**
 * A paper whose cost is held because the house has not said how it treats tax
 * says so (r107, DD-r106-23): the lots stay provisional and nothing else on the
 * page told the reader why. Shown only to who may read it (the gateway refuses
 * anyone else). A FAILED read says it could not read, never "nothing held".
 */
function HeldCostNote({ docId }: { docId: string }) {
  const { activeRole, user } = useAuth();
  const mayRead = canSeeCreditLedger(activeRole, user?.role);
  // The gateway scopes this read by the active house through a header, so the
  // key names the house, as PriceMovesNote's does (ADR 0051).
  const rid = useActiveRestaurantId();
  const q = useQuery({
    queryKey: ['receipts-next', 'held-costs', rid, docId],
    queryFn: () => documentsApi.heldCosts(docId),
    enabled: mayRead,
    staleTime: 60_000,
    retry: false,
  });
  if (!mayRead) return null;
  if (q.isError)
    return (
      <p role="status" style={{ fontSize: 11.5, color: 'var(--ink-2, #4F473C)', margin: '8px 0 0' }}>
        Whether this paper&rsquo;s cost is held could not be read.
      </p>
    );
  if (!q.data || q.data.held.length === 0) return null;
  // The tax sentence is for a hold that IS the tax basis (r108): a paper held
  // for a missing exchange rate or an unreadable line says the server's own reason.
  const taxHolds = q.data.held.filter((h) => h.cause === 'tax_basis');
  const others = q.data.held.filter((h) => h.cause !== 'tax_basis');
  const sentences: string[] = [];
  // The gateway marks a hold `tax_basis` only once the house HAS answered (the
  // hold is then the paper's: it shows tax and does not say if prices include
  // it), so this is never gated on `taxBasisKnown`, which is true on every one.
  if (taxHolds.length > 0)
    sentences.push(
      `Tax basis unknown \u2014 ${
        taxHolds.length === 1
          ? 'one item on this paper keeps a provisional cost'
          : `${taxHolds.length} items on this paper keep a provisional cost`
      }: the paper shows tax but does not say whether its prices include it.`,
    );
  if (others.length > 0) {
    const why = others[0].why.replace(/\s*The lot stays provisional\.?$/, '').trim();
    sentences.push(
      `${why.charAt(0).toUpperCase()}${why.slice(1)}${/[.!?]$/.test(why) ? '' : '.'}${
        others.length > 1 ? ` ${others.length - 1} more ${others.length - 1 === 1 ? 'item is' : 'items are'} held too.` : ''
      }`,
    );
  }
  if (sentences.length === 0) return null;
  return (
    <p role="status" style={{ fontSize: 11.5, color: 'var(--ink-2, #4F473C)', margin: '8px 0 0' }}>
      {sentences.join(' ')}
    </p>
  );
}

/**
 * The verified book as one CSV, in the header row beside Older papers (r108,
 * DD-r107-37 / DD-r108-22). Shown only on the gateway's own money-role answer
 * (`holdsHouseMoney`, through `export/verified.csv/allowed`): the web keeps no
 * role list of its own, staff get no link, and an unanswered or failed check
 * shows none. A refusal or a failed export says so in words, on its own line
 * under the row. The visible label is short so the row stays one 44px line at
 * 375px; the accessible name says the whole act. No animation.
 */
function VerifiedCsvLink() {
  // Keyed on the house: a person can own one house and work staff at another.
  const rid = useActiveRestaurantId();
  const allowedQ = useQuery<boolean>({
    queryKey: ['receipts-next', 'verified-csv-allowed', rid],
    queryFn: () => documentsApi.verifiedCsvAllowed(),
    enabled: rid !== null,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (allowedQ.data !== true) return null;
  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = await documentsApi.verifiedCsv();
      const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'verified-papers.csv';
      // WebKit cancels a blob download whose anchor is detached or whose URL is
      // revoked in the same task: attach, click, remove, revoke on a timer.
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(serverMessage(e, 'The file could not be made, so nothing was downloaded.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button
        type="button"
        onClick={() => void download()}
        disabled={busy}
        aria-label="Export verified papers (CSV)"
        data-testid="verified-csv"
        className="rc-ink"
        style={{ minHeight: 44, minWidth: 44, display: 'inline-flex', alignItems: 'center', fontSize: 12, fontWeight: 600, border: 'none', background: 'transparent', color: 'var(--seal-deep, #14515C)', textDecoration: 'underline', cursor: 'pointer' }}
      >
        {busy ? 'Making the file' : 'Export CSV'}
      </button>
      <PurchasesByCategoryRow allowed />
      <DepositsHeldRow allowed />
      <BillsForBooksRow rid={rid} />
      {error && (
        <span role="alert" data-testid="verified-csv-error" style={{ flexBasis: '100%', fontSize: 11.5, color: 'var(--ink-1, #211C16)' }}>
          {error}
        </span>
      )}
    </>
  );
}

/**
 * RULE 3 — what money this invoice is in, and the house's deliberate change.
 *
 * Founder, 2026-09-06 (batch 63): *"take the houses own currency, but AI needs
 * to or otherwise house delibaretly chnage it to other currency if the invoice
 * is other than their default"*.
 *
 * WHAT THIS BLOCK SHOWS, IN ORDER
 *   1. What the money is filed under, and WHERE that came from — the vendor's
 *      own statement or this house's row. Those two are the whole difference
 *      between a bill and an assumption, and the page said neither before.
 *   2. The HOLD, when there is one. `notes` carries the server's sentence,
 *      which names which currency the file would take, which the model saw and
 *      where. It is rendered VERBATIM: it contains figures and a location this
 *      client does not have and could not paraphrase without inventing them.
 *   3. The control. Managers and owners pick a code; STAFF SEE IT DISABLED with
 *      the sentence, never hidden — a control that vanishes teaches a person
 *      the feature does not exist, and the next thing they do is retype the
 *      invoice somewhere else.
 *
 * The picker is `CURRENCY_CODES` — the same ISO 4217 list the sign-up step
 * offers — so "TL" and "$" cannot be typed in at all. There is no free-text
 * box, because a `varchar(3)` that accepts three spellings of one currency
 * holds three currencies.
 */
function CurrencyBlock({
  doc,
  onChanged,
}: {
  doc: ProcurementDocument;
  onChanged: () => void;
}) {
  const { activeRole, user } = useAuth();
  const role = activeRole ?? user?.role ?? null;
  const canManage = role === 'owner' || role === 'manager';

  const [choice, setChoice] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [moved, setMoved] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  // r104 g1 — a paper in another currency than the house's can be COSTED at a
  // rate the manager gives, instead of only relabelled.
  const [rate, setRate] = useState('');
  const [rateDate, setRateDate] = useState(() => new Date().toISOString().slice(0, 10));
  // The house's money is the active house's: the key names it, so a switch
  // never costs a paper at the last house's currency (check_windowed_figures W6).
  const rid = useActiveRestaurantId();
  const house = useQuery({
    queryKey: ['house-currency-for-papers', rid],
    queryFn: () => documentsApi.houseCurrency(),
    staleTime: 5 * 60_000,
  });
  const houseCode = house.data ?? null;
  const rateNumber = Number(rate);
  const converting =
    !!houseCode && !!choice && choice !== houseCode && rate.trim() !== '' && rateNumber > 0;
  // The currency the paper ends up filed in: the house's when costed, the
  // chosen one when only relabelled.
  const target = converting ? (houseCode as string) : choice;

  /*
   * FOCUS FOLLOWS THE FOLD (walk-through W12, 2026-10-01). Opening or keeping
   * removes the button that was pressed, so focus fell to the page body and a
   * keyboard reader lost their place. Opening now lands on the currency
   * picker (or "Keep" when the role cannot pick); keeping lands back on
   * "Change the currency". Only a press moves focus, never the first render.
   */
  const changeRef = useRef<HTMLButtonElement>(null);
  const pickRef = useRef<HTMLSelectElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    if (open) (pickRef.current && !pickRef.current.disabled ? pickRef.current : keepRef.current)?.focus();
    else changeRef.current?.focus();
  }, [open]);

  const restate = useMutation({
    /**
     * The restatement carries the seal minted when the hold began (founder,
     * 2026-09-06, batch 64). The gateway refuses without one, in words, and the
     * gate is still role FIRST: staff never reach the hold at all.
     */
    mutationFn: (challenge?: string | null) =>
      converting
        ? documentsApi.restateCurrency(doc.id, target, reason || undefined, challenge, {
            fromCurrency: choice,
            rate: rateNumber,
            rateDate,
          })
        : documentsApi.restateCurrency(doc.id, target, reason || undefined, challenge),
    onSuccess: (res) => {
      setError(null);
      // The SERVER'S sentence, not ours. It names the figures that moved and
      // this component holds none of them.
      setMoved(
        res.lineFailures.length
          ? `${res.sentence} ${res.lineFailures.length} line(s) could NOT be re-filed: ${res.lineFailures.join('; ')}.`
          : res.sentence,
      );
      setChoice('');
      setReason('');
      setRate('');
      onChanged();
    },
    onError: (e) => {
      setMoved(null);
      setError(serverMessage(e, 'The currency was not changed.'));
    },
  });

  // The hold and the provenance both live in `notes`, which is where
  // `document-intake.service.ts` joins every warning. A held document is the
  // one case where the sentence is load-bearing rather than informative.
  const held = (doc.notes ?? '')
    .split('\n')
    .filter((l) => l.includes('MONEY HELD') || l.includes('money on this document was REFUSED'));

  const filed = doc.currency && /^[A-Z]{3}$/.test(doc.currency) ? doc.currency : null;

  /*
   * SETTLED MONEY IS ONE LINE (walk-through W9, 2026-10-01). A filed currency
   * with no hold is the usual case, and the full changer sat between the
   * verdict and the lines on every review. It folds to a sentence and a
   * "Change the currency" button, which every role sees, so the act is never
   * hidden. A hold, a result or an error always opens it.
   */
  const settled =
    !!filed && held.length === 0 && !moved && !error && !restate.isPending && !doc.filedAtReason;
  if (settled && !open)
    return (
      <p
        aria-label="What money this invoice is in"
        style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: 0 }}
      >
        This invoice&rsquo;s money is filed in {moneyName(filed)}.
        {doc.filedAt?.sentence ? ` ${costedAt(doc.filedAt.sentence)}.` : ''}{' '}
        <button
          ref={changeRef}
          type="button"
          onClick={() => {
            pressed.current = true;
            setOpen(true);
          }}
          aria-expanded={false}
          className="rc-ink"
          style={{
            fontSize: 11.5,
            fontWeight: 600,
            border: 'none',
            background: 'transparent',
            padding: 0,
            color: 'var(--seal-deep, #14515C)',
            textDecoration: 'underline',
            cursor: 'pointer',
          }}
        >
          Change the currency
        </button>
      </p>
    );

  return (
    <section
      aria-label="What money this invoice is in"
      style={{
        border: '1px solid var(--paper-2, #EAE4D8)',
        borderRadius: 10,
        padding: '10px 12px',
        background: held.length ? 'var(--paper-2, #EAE4D8)' : undefined,
      }}
    >
      {/* W10: the card names this part "The money", so the box no longer
          repeats it as a label of its own. */}
      <p style={{ fontSize: 12.5, color: 'var(--ink-1, #211C16)', margin: 0 }}>
        {filed
          ? `Filed in ${moneyName(filed)}.`
          : `${CURRENCY_NOT_RECORDED} — nothing on this document is priced.`}
      </p>

      {doc.filedAt?.sentence && (
        <p data-testid="filed-at" style={{ fontSize: 11.5, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}>
          {`${costedAt(doc.filedAt.sentence)}.`}
        </p>
      )}
      {doc.filedAtReason && (
        <p role="alert" style={{ fontSize: 11.5, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}>
          {doc.filedAtReason}
        </p>
      )}

      {held.map((sentence, i) => (
        <p
          key={i}
          role="alert"
          style={{ fontSize: 11.5, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}
        >
          {sentence}
        </p>
      ))}

      {moved && (
        <p role="status" style={{ fontSize: 11.5, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}>
          {moved}
        </p>
      )}
      {error && (
        <p role="alert" style={{ fontSize: 11.5, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}>
          {error}
        </p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label style={{ fontSize: 11.5, color: 'var(--ink-2, #4F473C)' }}>
          Change it to{' '}
          <select
            ref={pickRef}
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
            disabled={!canManage || restate.isPending}
            aria-label="Currency this invoice is denominated in"
            style={{
              fontSize: 11.5,
              padding: '3px 6px',
              borderRadius: 6,
              border: '1px solid var(--line-control, #8F8674)', // W39: a control's edge at 3:1
              background: 'var(--paper-0, #FBF8F1)',
            }}
          >
            <option value="">select a currency</option>
            {/* The code already filed stays on offer when it is not the house's: a paper
                  filed in a foreign money is costed FROM that money, so it has to be
                  nameable as the paper's own (r104 g1, walk finding). */}
            {CURRENCY_CODES.filter((c) => c !== filed || (!!houseCode && filed !== houseCode)).map((c) => (
              <option key={c} value={c}>
                {currencyLabel(c)}
              </option>
            ))}
          </select>
        </label>
        <input
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          disabled={!canManage || restate.isPending}
          placeholder="why (optional)"
          aria-label="Why this invoice's currency is being changed"
          style={{
            fontSize: 11.5,
            padding: '3px 6px',
            borderRadius: 6,
            border: '1px solid var(--line-control, #8F8674)', // W39: a control's edge at 3:1
            background: 'var(--paper-0, #FBF8F1)',
            minWidth: 180,
          }}
        />
      </div>

      {houseCode && choice && choice !== houseCode && (
        <div className="mt-2 flex flex-wrap items-center gap-2" style={{ fontSize: 11.5, color: 'var(--ink-2, #4F473C)' }}>
          <label>
            Cost it in {houseCode}: 1 {choice} ={' '}
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              disabled={!canManage || restate.isPending}
              aria-label={`How many ${houseCode} one ${choice} is worth`}
              style={{ width: 90, fontSize: 11.5, padding: '3px 6px', borderRadius: 6, border: '1px solid var(--line-control, #8F8674)', background: 'var(--paper-0, #FBF8F1)' }}
            />{' '}
            {houseCode}
          </label>
          <label>
            on{' '}
            <input
              type="date"
              value={rateDate}
              onChange={(e) => setRateDate(e.target.value)}
              disabled={!canManage || restate.isPending}
              aria-label="The day that rate is from"
              style={{ fontSize: 11.5, padding: '3px 6px', borderRadius: 6, border: '1px solid var(--line-control, #8F8674)', background: 'var(--paper-0, #FBF8F1)' }}
            />
          </label>
          <span>{rate.trim() === '' ? 'Leave the rate empty to only relabel it.' : null}</span>
        </div>
      )}

      {/*
        THE HOLD, not a button. Founder, 2026-09-06 (batch 64): "Decide as a
        module: seal all three." A restatement re-files a whole invoice's money,
        and its gate was role plus an append-only log — which answers "may this
        role" and cannot answer "did a person". The seal is minted when the hold
        STARTS, bound to this document and to the pair of codes, and a mint that
        fails says so and sends nothing.

        Disabled until a code is chosen, because a seal is minted OVER the code
        and there is nothing to mint one for yet.
      */}
      <div style={{ maxWidth: 300, marginTop: 8 }}>
        <HoldToApprove
          key={`restate-${choice}-${converting}-${restate.failureCount}`}
          label={
            choice
              ? converting
                ? `Hold to file this invoice in ${target} at 1 ${choice} = ${rateNumber} ${target}`
                : `Hold to file this invoice in ${choice}`
              : 'Choose a currency first'
          }
          approvedLabel="Sealed"
          disabled={!canManage || !choice || restate.isPending}
          onChallenge={() => documentsApi.mintCurrencySeal(doc.id, target)}
          onApprove={(challenge) => restate.mutate(challenge)}
        />
      </div>

      {/*
        DISABLED WITH THE SENTENCE, NEVER HIDDEN. The person can see that the
        act exists, that it is somebody else's, and whose — which is what turns
        a dead end into an errand.
      */}
      {!canManage && (
        <p style={{ fontSize: 11, color: 'var(--ink-2, #4F473C)', margin: '5px 0 0' }}>
          Restating an invoice&rsquo;s currency re-files its money, so it is a manager&rsquo;s or an
          owner&rsquo;s decision.{' '}
          {role
            ? `You are signed in as ${role} at this house.`
            : 'This session could not be shown to hold any role at this house.'}{' '}
          Ask a manager or an owner.
        </p>
      )}
      <p style={{ fontSize: 10.5, color: 'var(--ink-4, #665D50)', margin: '5px 0 0' }}>
        Without a rate nothing is converted: the vendor&rsquo;s own figures stay as they are and
        only the money they are stated in changes. With a rate you give, each line and charge is
        converted to the cent and the rate and its day are kept. Who changed it, when, and what it
        was before are recorded.
      </p>
      {settled && (
        <button
          ref={keepRef}
          type="button"
          onClick={() => {
            pressed.current = true;
            setOpen(false);
            setChoice('');
            setReason('');
          }}
          aria-expanded
          className="rc-ink"
          style={{
            fontSize: 11.5,
            fontWeight: 600,
            border: 'none',
            background: 'transparent',
            padding: 0,
            marginTop: 6,
            color: 'var(--seal-deep, #14515C)',
            cursor: 'pointer',
          }}
        >
          Keep {filed}
        </button>
      )}
    </section>
  );
}

/**
 * One editable money/number cell. Commits on blur or Enter; Escape reverts.
 * A non-nullable cell (qty) treats an emptied input as INVALID — silently
 * showing the unknown dash over a value the record still holds was the exact
 * false-unknown opus-honesty BLOCKER 1 describes. Locked cells are readOnly,
 * not disabled, so assistive tech can still reach the figures.
 */
function EditCell({
  value,
  ariaLabel,
  locked,
  nullable = true,
  validate,
  onCommit,
}: {
  value: number | null;
  ariaLabel: string;
  locked: boolean;
  nullable?: boolean;
  /** Refuses a figure the field cannot hold (a pack of 0.5), in place. */
  validate?: (n: number) => boolean;
  onCommit: (next: number | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const shown = draft ?? (value == null ? '' : String(value));
  // The draft holds until the server round-trip moves `value` — clearing it
  // at commit time flashed the stale figure mid-flight (receipts-audit.md).
  useEffect(() => {
    setDraft(null);
  }, [value]);
  const commit = () => {
    if (draft === null) return;
    const parsed = parseCell(draft);
    if (
      parsed === 'invalid' ||
      (parsed === null && !nullable) ||
      (parsed !== null && validate && !validate(parsed))
    ) {
      setBad(true);
      return;
    }
    setBad(false);
    if (parsed !== value) onCommit(parsed);
    else setDraft(null);
  };
  return (
    <input
      aria-label={ariaLabel}
      aria-invalid={bad || undefined}
      value={shown}
      placeholder={EM}
      readOnly={locked}
      aria-readonly={locked || undefined}
      onChange={(e) => {
        setBad(false);
        setDraft(e.target.value);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setDraft(null);
          setBad(false);
        }
      }}
      style={{
        width: 72,
        fontFamily: MONO,
        fontSize: 11.5,
        textAlign: 'right',
        padding: '3px 6px',
        borderRadius: 6,
        /*
         * AN EDGE YOU CAN SEE (walk-through RECEIPTS-W39, 2026-10-01). The box
         * was edged in paper-2: 1.3:1 against its own white and 1.1:1 against
         * the card, where a control's edge needs 3:1. `--line-control` is the
         * house-wide colour COLOR-CONTRAST-REPORT B2 proposes; it does not
         * exist yet (shared queue), so its stand-in #8F8674 applies until it
         * lands: 3.6:1 / 3.1:1 on paper, 5.2:1 on charcoal. The same holds for
         * every other box and picker on this page and its correction form.
         */
        border: bad
          ? '1px solid var(--ink-1, #211C16)'
          : '1px solid var(--line-control, #8F8674)',
        background: locked ? 'transparent' : 'var(--paper-0, #FAF7F1)',
        color: 'var(--ink-1, #211C16)',
      }}
    />
  );
}

const PAPER_NOTE: CSSProperties = {
  fontSize: 11.5,
  color: 'var(--ink-2, #4F473C)',
  textAlign: 'center',
  padding: '0 10px',
  margin: 0,
};

/**
 * THE PAPER, beside the lines.
 *
 * This is the page's reason to exist. Before this, `imageUrl` was read off the
 * LIST row — where the gateway never sets it, because only the detail handler
 * signs one — so the "Open the paper ↗" link never rendered at all, and the
 * screen asked a person to certify that a transcription matched a page it
 * never showed them. The legacy page it replaces did show it inline
 * (ReceiptsPage.tsx:337-340); an adjudication surface must not regress on the
 * one thing being adjudicated.
 *
 * Every not-shown state says WHICH not-shown state it is. "This document has
 * no stored file" (an EDI or text-only channel keeps its content in the
 * payload), "the file exists but could not be signed", and "the link has aged
 * out" are three different facts, and only the first means the manager should
 * stop looking for a scan.
 */
export function PaperPane({
  doc,
  detailKnown,
  fetchedAt,
  onRefresh,
  refreshing,
}: {
  doc: ProcurementDocument;
  detailKnown: boolean;
  fetchedAt: number;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  // A ticking clock, so a link that ages out while the tab sits open turns
  // into the expiry notice instead of quietly becoming a broken image.
  const [now, setNow] = useState(() => Date.now());
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    setLoadFailed(false);
  }, [doc.imageUrl]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const expired = !!doc.imageUrl && isSignedUrlExpired(fetchedAt, now);
  const isPdf = /\.pdf$/i.test(doc.filename ?? '') || /\.pdf$/i.test(doc.storage_path ?? '');

  const frame = (children: ReactNode) => (
    <div
      style={{
        border: '1px solid var(--paper-2, #EAE4D8)',
        borderRadius: 10,
        background: 'var(--paper-0, #FAF7F1)',
        minHeight: 260,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        padding: 10,
        overflow: 'hidden',
      }}
    >
      {children}
    </div>
  );

  const again = (label: string) => (
    <button
      type="button"
      onClick={onRefresh}
      disabled={refreshing}
      className="rc-ink"
      style={{
        fontSize: 11.5,
        fontWeight: 600,
        padding: '4px 11px',
        borderRadius: 7,
        border: '1px solid var(--seal-ring, rgba(26,94,107,.32))',
        background: 'transparent',
        color: 'var(--seal-deep, #14515C)',
        cursor: refreshing ? 'progress' : 'pointer',
      }}
    >
      {refreshing ? 'Fetching a fresh link…' : label}
    </button>
  );

  let body: ReactNode;
  if (!detailKnown) {
    body = <p style={PAPER_NOTE}>Reading the stored document…</p>;
  } else if (!doc.storage_path) {
    body = (
      <p style={PAPER_NOTE}>
        No file was stored for this document — it arrived by {doc.source_channel || 'an unrecorded channel'},
        and that channel keeps its content in the payload rather than as a scan.
      </p>
    );
  } else if (!doc.imageUrl) {
    body = (
      <>
        <p style={PAPER_NOTE}>
          A file is stored for this document, but a viewing link could not be created. The paper
          exists — this screen cannot reach it.
        </p>
        {again('Try again')}
      </>
    );
  } else if (expired) {
    body = (
      <>
        <p style={PAPER_NOTE}>
          The viewing link has aged out (they last an hour). The document has not changed.
        </p>
        {again('Fetch a fresh link')}
      </>
    );
  } else if (loadFailed) {
    body = (
      <>
        <p style={PAPER_NOTE}>The stored file did not load. This is the link failing, not the paper missing.</p>
        {again('Try again')}
      </>
    );
  } else if (isPdf) {
    body = (
      <object
        data={doc.imageUrl}
        type="application/pdf"
        aria-label="Stored document"
        style={{ width: '100%', height: '60vh', minHeight: 260, borderRadius: 8 }}
      >
        <p style={PAPER_NOTE}>
          This browser will not display the PDF inline. Open it in a new tab with the link below.
        </p>
      </object>
    );
  } else {
    body = (
      <img
        src={doc.imageUrl}
        alt="Stored document"
        onError={() => setLoadFailed(true)}
        style={{ maxWidth: '100%', maxHeight: '60vh', objectFit: 'contain', borderRadius: 8 }}
      />
    );
  }

  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span
          style={{
            fontFamily: MONO,
            fontSize: 9,
            fontWeight: 600,
            letterSpacing: '0.14em',
            textTransform: 'uppercase',
            color: 'var(--ink-4, #665D50)',
          }}
        >
          The paper
        </span>
        {doc.imageUrl && !expired && (
          <a
            href={doc.imageUrl}
            target="_blank"
            rel="noreferrer"
            style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}
          >
            Open the paper ↗
          </a>
        )}
      </div>
      {frame(body)}
    </div>
  );
}

/** Money/number fields the editor can move, and how they are labelled. */
const EDITABLE_FIELDS = [
  // `head` is the column's word, which a phone prints above each figure (W35).
  { key: 'qty', patch: 'qty', label: 'Quantity', head: 'Qty', nullable: false },
  // Only on a line counted in cases, packs or split cases (`takesPackSize`).
  { key: 'pack_size', patch: 'packSize', label: 'Bottles per case', head: 'Per', nullable: false },
  { key: 'unit_price', patch: 'unitPrice', label: 'Unit price', head: 'Unit', nullable: true },
  { key: 'line_total', patch: 'lineTotal', label: 'Line total', head: 'Total', nullable: true },
] as const;

type EditableKey = (typeof EDITABLE_FIELDS)[number]['key'];

/**
 * The place a lane holds while its read is on the way (r41 invoices gap P8).
 * Rows are the height of a queue row (two lines in 9px padding) and a heading
 * the height of a lane heading, so a lane that lands fills the place and the
 * lane under it stays where it was. Drawn for the eye only: the header line
 * already says "Reading the queue…", and a read that failed draws none of this
 * (the failure sentence stands in its place).
 */
function LaneOutline({ rows, heading = false, slot }: { rows: number; heading?: boolean; slot: string }) {
  const bar = { background: 'var(--paper-2, #EAE4D8)', borderRadius: 2 } as const;
  return (
    <div aria-hidden="true" data-lane-outline="" data-testid={`lane-slot-${slot}`}>
      {heading && <div style={{ ...bar, width: 120, height: 14, margin: '4px 0' }} />}
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          style={{
            height: 52,
            boxSizing: 'border-box',
            padding: '9px 8px',
            borderBottom: '1px solid var(--paper-2, #EAE4D8)',
          }}
        >
          <div style={{ ...bar, width: '55%', height: 12 }} />
          <div style={{ ...bar, width: '35%', height: 10, marginTop: 8, opacity: 0.6 }} />
        </div>
      ))}
    </div>
  );
}

/** The vendor the list endpoint names for a row (walk-through W8), if any. */
function vendorOf(d: ProcurementDocument): string | null {
  const name = (d as ProcurementDocument & { vendorName?: string | null }).vendorName;
  return name?.trim() ? name.trim() : null;
}

/**
 * What the pairing badge means.
 *
 * The old column printed `paired` or `—` with no referent — so a reader could
 * not tell WHAT a line was paired to, and `—` did double duty for "not paired"
 * and "pairing unknown". These are three separate facts and get three separate
 * sentences.
 *
 * The named target is as specific as the live data allows. An order in this
 * system is one wine (`Order.wineId/quantity`, services/api/types.ts:251-268)
 * and the gateway exposes no per-order-line list, so the honest label is the
 * ordered wine, the ordered quantity, and the order-line reference — not an
 * invented line description. When the order query has not answered, the badge
 * says the target is unread rather than naming nothing.
 *
 * Walk-through W6 (2026-10-01): the sheet above pairs a line with a SHELF; this
 * card pairs it with an ORDER LINE. Both said "paired", so the column now names
 * what it holds, and the method reads as a sentence, not the stored code. The
 * words cover every value `procurement_document_lines_match_method_check`
 * allows (baseline migration); an unknown code is printed as-is, never hidden.
 */
const MATCH_METHOD_WORDS: Record<string, string> = {
  vendor_sku: "matched by the supplier's code",
  description: 'matched by the description',
  qty_price: 'matched by quantity and price',
  manual: 'confirmed by hand',
  edi_reference: "matched by the supplier's reference",
};

function PairedCell({
  line,
  order,
  orderUnread,
}: {
  line: ProcurementDocumentLine;
  order: { wineName?: string; quantity?: number } | undefined;
  orderUnread: boolean;
}) {
  if (!line.order_line_id)
    return (
      <span style={{ color: 'var(--ink-4, #665D50)' }}>
        no order line yet
      </span>
    );
  /*
   * IN THE HOUSE'S WORDS, FOR ANY ITEM (walk-through RECEIPTS-W37, 2026-10-01).
   * This said "the wine is unnamed" — the house buys every drink and then food —
   * printed the first eight characters of the order line's database id, and a
   * bare "confidence 94%". The id is gone (the order's own number already heads
   * the card), the item is just "the item", and the certainty reads as a
   * sentence, as the reader's does since W23. `wineName` is the gateway's
   * field name, not a word on screen.
   */
  const certainty = certaintyState(line.match_confidence);
  const how = line.match_method
    ? MATCH_METHOD_WORDS[line.match_method] ?? line.match_method
    : 'how it was matched is not recorded';
  // Words, and only where they change what a person does (ADR 0104 D4).
  const sure =
    certainty === 'unrecorded'
      ? ' · certainty not recorded'
      : certainty === 'weak'
        ? ' · a weak match, check it'
        : '';
  return (
    <span style={{ color: 'var(--seal-deep, #14515C)' }}>
      {orderUnread
        ? 'paired with the order, which could not be read to name the item'
        : `${order?.wineName ?? 'the order does not name the item'} · ${
            order?.quantity == null ? EM : order.quantity
          } ordered`}
      {` · ${how}${sure}`}
    </span>
  );
}

/**
 * ONE PART OF THE CARD, NAMED (walk-through W10, 2026-10-01). The founder:
 * "every component and detail can be read easily … clear divisions". The card
 * stacked the verdict, the order, the money, the lines and the confirm with no
 * line between them; each now sits under its own label and a rule.
 */
/**
 * A line whose price moved against the good's last other paper, said in words
 * (r104 g4). Information only. A line with no earlier cost, or priced in a
 * different unit, says nothing; a failed read says it failed rather than
 * reading as "nothing moved".
 */
function PriceMovesNote({ docId }: { docId: string }) {
  // "was 11.20" is the house's landed cost: desk work, asked of and shown to
  // owners and managers only (the gateway refuses anyone else in words).
  const { activeRole, user } = useAuth();
  const mayRead = canSeeCreditLedger(activeRole, user?.role);
  // The gateway scopes this read by the active house through a header, so the
  // key names the house: after a switch it never serves the last house's costs.
  const rid = useActiveRestaurantId();
  // The server refuses this route to anyone but an owner or a manager
  // (RolesGuard, PR 2981 seam gate), so staff are never sent: asking would be
  // refused and then read here as "could not be read", a failure that did not
  // happen. `mayRead` above is that rule; an unknown role is staff.
  const q = useQuery({
    queryKey: ['receipts-next', 'price-moves', rid, docId],
    queryFn: () => documentsApi.priceMoves(docId),
    enabled: mayRead,
    staleTime: 60_000,
    retry: false,
  });
  if (!mayRead) return null;
  if (q.isError)
    return (
      <p role="status" style={{ fontSize: 11.5, color: 'var(--ink-2, #4F473C)', margin: '8px 0 0' }}>
        The goods&rsquo; earlier papers could not be read, so no price was compared with them.
      </p>
    );
  const all = q.data?.lines ?? [];
  // r106/r108: a paper in another money is not compared, and the verdict above
  // already says so, with both codes (CanonicalDocumentPage). The money card does
  // not say it a second time on the same paper.
  if (
    all.length > 0 &&
    all.every((l) => !l.compared && l.reason === 'currency_differs') &&
    q.data?.paperCurrency &&
    q.data?.houseCurrency
  )
    return null;
  const moved = all.flatMap((l) => (l.compared && l.moved && l.sentence ? [l] : []));
  if (!moved.length) return null;
  return (
    <ul aria-label="Costs that moved" style={{ margin: '8px 0 0', paddingLeft: 16, fontSize: 11.5, color: 'var(--ink-1, #211C16)' }}>
      {moved.map((l) => (
        <li key={l.lineId}>
          Line {l.lineNo}
          {l.description ? `, ${l.description}` : ''}: {l.sentence}, against its last paper.
        </li>
      ))}
    </ul>
  );
}

/**
 * Another vendor's lower price for the same good (r108 g14): one quiet line per
 * paired line, only when the other price is lower. A text swap, no motion. The
 * line's height is reserved while it loads and stays, so nothing under it moves.
 * Owners and managers only: the gateway refuses anyone else, so staff never ask.
 */
function VendorPricesNote({ docId }: { docId: string }) {
  const { activeRole, user } = useAuth();
  const allowed = canSeeCreditLedger(activeRole, user?.role);
  // The gateway scopes this read by the active house, so the key names it, as
  // the price-moves note's does: after a switch it never serves the last
  // house's vendor prices (check_windowed_figures.py W6).
  const rid = useActiveRestaurantId();
  const q = useQuery({
    queryKey: ['receipts-next', 'vendor-prices', rid, docId],
    queryFn: () => documentsApi.vendorPrices(docId),
    staleTime: 60_000,
    retry: false,
    enabled: allowed,
  });
  if (!allowed) return null;
  const cheaper = (q.data?.lines ?? []).flatMap((l) => (l.compared && l.cheaper && l.sentence ? [l] : []));
  return (
    <div data-testid="vendor-prices" style={{ minHeight: 16, margin: '8px 0 0', fontSize: 11.5, color: 'var(--ink-2, #4F473C)' }}>
      {q.isError ? (
        <p role="status" style={{ margin: 0 }}>
          Other vendors&rsquo; prices could not be read, so none were compared.
        </p>
      ) : (
        cheaper.length > 0 && (
          <ul aria-label="Cheaper from another vendor" style={{ margin: 0, paddingLeft: 16 }}>
            {cheaper.map((l) => (
              <li key={l.lineId}>
                Line {l.lineNo}
                {l.description ? `, ${l.description}` : ''}: {l.sentence}.
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}

/** r109 g5: a statement against the house's papers, owners and managers only; staff never ask. */
function StatementTieoutPart({ docId }: { docId: string }) {
  const { activeRole, user } = useAuth();
  if (!canSeeCreditLedger(activeRole, user?.role)) return null;
  return (
    <CardPart label="Against your papers">
      <ReceiptsStatementTieout docId={docId} />
    </CardPart>
  );
}

/**
 * r114 invoices-5: a paper read as the till's report brings its day in. Owners
 * and managers only, like the route; staff never see it.
 */
function SalesReportPart({ doc, ready, failed }: { doc: ProcurementDocument; ready: boolean; failed: boolean }) {
  const { activeRole, activeRestaurantId, user } = useAuth();
  if (!canSeeCreditLedger(activeRole, user?.role)) return null;
  return (
    <CardPart label="Till report">
      <ReceiptsSalesReport
        docId={doc.id}
        extracted={(doc as { extracted?: unknown }).extracted}
        restaurantId={activeRestaurantId ?? null}
        ready={ready}
        failed={failed}
      />
    </CardPart>
  );
}

function CardPart({ label, first = false, children }: { label: string; first?: boolean; children: ReactNode }) {
  return (
    <div
      style={{
        borderTop: first ? 'none' : '1px solid var(--paper-2, #EAE4D8)',
        marginTop: first ? 0 : 14,
        paddingTop: first ? 0 : 12,
      }}
    >
      <h3
        style={{
          fontFamily: MONO,
          fontSize: 8.5,
          fontWeight: 600,
          letterSpacing: '0.13em',
          textTransform: 'uppercase',
          color: 'var(--ink-4, #665D50)',
          margin: '0 0 6px',
        }}
      >
        {label}
      </h3>
      {children}
    </div>
  );
}

/**
 * ROOM FOR THE LINES BEFORE THEY ARRIVE (r109 g6). The card used to be one
 * sentence tall and grew to its lines when they came, pushing the seal and the
 * money down under the reader (CLS 0.095 / 0.114 at 375, r108 walk finding 2).
 * The list read now carries `line_count`, so the card holds min(count, 8)
 * static rows in the paper tone until the real table replaces them in the same
 * geometry. No sheen, no pulse, no fade, in any mode (ADR 0112): the rows are
 * simply there. A count of 0 or null (unknown) holds one row. The words stay
 * for a screen reader, and the container says it is busy.
 *
 * The row heights are measured, not guessed: the real table's rows at 1440 and
 * at 375 (where a row is the phone grid block), read in a real browser by
 * e2e/receipts-lines-reserve.spec.ts, which also fails if they drift.
 */
// Measured: 1440 wide -> 21.5 px header + 36.25 px a row; 375 -> 118.25 px a row, no header.
export const LINES_WAIT_ROW_PX = { wide: 36.25, phone: 118.25 } as const;
/**
 * A row the reader may split from (r111 g5: an owner or manager on a paper still
 * open to edits) carries one more line under the order line, held whether or not
 * its button has shown yet. Measured the same way as the plain row: 1440 wide ->
 * 42 px a row (same 21.5 px header); 375 -> 134.25 px a row.
 */
export const LINE_ACTION_SLOT_PX = 14;
export const LINES_WAIT_ROW_ACT_PX = { wide: 42, phone: 134.25 } as const;
export const LINES_WAIT_HEAD_PX = 21.5;
export const LINES_WAIT_MAX_ROWS = 8;

export function LinesWait({ count, actions = false }: { count: number | null | undefined; actions?: boolean }) {
  const rows = count && count > 0 ? Math.min(count, LINES_WAIT_MAX_ROWS) : 1;
  return (
    <div className="rc-lines-wait" aria-busy="true">
      <p
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          margin: -1,
          overflow: 'hidden',
          clip: 'rect(0 0 0 0)',
          whiteSpace: 'nowrap',
        }}
      >
        Reading the lines…
      </p>
      <div className="rc-lines-wait-head" aria-hidden="true" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={actions ? 'rc-lines-wait-row rc-lines-wait-act' : 'rc-lines-wait-row'} data-testid="lines-wait-row" aria-hidden="true" />
      ))}
    </div>
  );
}

/**
 * The formatted sheet's place, held while the next paper's sheet is read (r110
 * F1). Sealing a paper opens the next one at once, but its sheet answers a
 * moment later, and until then the sheet is a one-line "Reading the document…":
 * the review card with its swipe handle rode up by the sheet's whole height (761
 * px in the walk, CLS 0.86) and down again when it landed. The outgoing sheet's
 * height stays as a floor until the next one has an answer (a figure or a
 * failure), so the swap itself is still instant (ADR 0112) and nothing under it
 * moves. The query is DocView's own (same key), so this is no second request.
 */
function HeldSheet({ docId, still = false, children }: { docId: string; still?: boolean; children: ReactNode }) {
  const rid = useActiveRestaurantId();
  const q = useQuery({
    queryKey: ['canonical-document', rid, docId],
    queryFn: () => canonicalApi.document(docId),
    staleTime: 30_000,
  });
  const box = useRef<HTMLDivElement>(null);
  const seen = useRef(0);
  const answered = q.data !== undefined || q.isError;
  const answeredNow = useRef(answered);
  answeredNow.current = answered;
  // The sheet is a lazy chunk and grows after the query answers, so its height
  // is followed, not read once. Only an answered sheet sets the floor.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (answeredNow.current) seen.current = el.offsetHeight;
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (answeredNow.current) seen.current = el.offsetHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  /*
   * HELD STILL UNDER A SEAL (B5 ci1). While the swipe below is being held, and
   * until its write answers, the sheet keeps the height it had when the gesture
   * began: a sheet that answered mid-seal (its lazy chunk, its refused read's
   * retry a second later) grew 48 -> 210 px and carried the card and the handle
   * down under the reader (CLS 0.17 at 375 on CI). What lands meanwhile is
   * clipped, not lost: an abandoned or failed seal lets go, and a sealed paper
   * leaves. Measured before paint, so the hold itself moves nothing.
   */
  const [stillH, setStillH] = useState<number | null>(null);
  useLayoutEffect(() => {
    setStillH(still && box.current ? box.current.offsetHeight : null);
  }, [still]);
  return (
    <div
      ref={box}
      aria-label="Formatted document"
      className="mb-6 rc-fmt-hold"
      style={
        still && stillH !== null
          ? { height: stillH, overflow: 'hidden' }
          : answered || !seen.current
            ? undefined
            : { minHeight: seen.current }
      }
    >
      {children}
    </div>
  );
}

function DocView({
  doc,
  onVerified,
  onSealing,
}: {
  doc: ProcurementDocument;
  onVerified: (viaKeyboard: boolean) => void;
  /** A seal gesture began (true), or it ended without a seal (false). See HeldSheet. */
  onSealing?: (on: boolean) => void;
}) {
  const qc = useQueryClient();
  const rid = useActiveRestaurantId();
  const { activeRole, user } = useAuth();
  const detailKey = ['receipts-next', 'doc', rid, doc.id];
  /**
   * The formatted sheet above this card reads the same rows under its own keys
   * (founder walk-through, 2026-10-01, W2). A correction or a pairing saved
   * here left it showing the old figures until a reload — two faces of one
   * document disagreeing on screen. Every write that touches lines refreshes it.
   */
  const refreshSheet = () => {
    // The price-move note reads the same lines and the paper's money, so it is
    // stale after any write here too: a restated money kept saying "none were
    // compared" and a newly paired line kept its old "no earlier cost" (r105).
    // Keyed house first, then paper, as the note reads it (3f320b037, B1).
    void qc.invalidateQueries({ queryKey: ['receipts-next', 'price-moves', rid, doc.id] });
    // The drink preview prices the same lines (r114 invoices-r114-4).
    void qc.invalidateQueries({ queryKey: recipeImpactKey(rid, doc.id) });
    for (const k of ['canonical-document', 'canonical-document-mappings']) {
      void qc.invalidateQueries({ queryKey: [k, rid, doc.id] });
    }
    // The goods list is the house's, shared by every paper (r41 gap 1).
    void qc.invalidateQueries({ queryKey: ['canonical-document-items', rid] });
  };
  const detailQ = useQuery({
    queryKey: detailKey,
    queryFn: () => documentsApi.detail(doc.id),
    staleTime: 30_000,
  });
  /**
   * THE LINKED ORDER COMES FROM THE LINKS, NOT THE ROW (walk-through W4,
   * 2026-10-01). `procurement_documents` has no `order_id` column — a document
   * pairs with its orders through `procurement_document_links`, many-to-many,
   * and the matcher reads exactly that table. This card read `doc.order_id`,
   * which the gateway can never send, so every document said "No order is
   * linked" and the pairing check was disabled for good. `undefined` while the
   * detail is still loading: an unread link is not an absent one.
   */
  const linkedOrderIds: string[] | undefined = useMemo(() => {
    if (doc.order_id) return [doc.order_id];
    const links = detailQ.data?.links as Array<{ order_id?: string | null }> | undefined;
    if (!links) return undefined;
    return [...new Set(links.map((l) => l.order_id).filter((x): x is string => !!x))];
  }, [doc.order_id, detailQ.data]);
  const orderId = linkedOrderIds?.[0] ?? null;
  const orderQ = useQuery({
    queryKey: ['receipts-next', 'order', rid, orderId],
    queryFn: () => getOrder(orderId!),
    enabled: !!orderId,
    staleTime: 60_000,
  });
  const [matchResult, setMatchResult] = useState<Awaited<ReturnType<typeof documentsApi.match>> | null>(null);
  const [tieOut, setTieOut] = useState<{ tiesOut: boolean | null; tieOutDelta: number | null } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [collision, setCollision] = useState<string | null>(null);
  /**
   * What the extraction said BEFORE a human touched it, per line and field.
   *
   * The pre-edit value used to vanish the instant the PATCH succeeded, so the
   * person about to swear the transcription is faithful could no longer see
   * what they had changed it from. It is kept until verify (this component
   * unmounts on verify) and drives Undo.
   */
  const [originals, setOriginals] = useState<Record<string, number | null>>({});
  /**
   * The correction a person has typed and not yet sealed.
   *
   * One at a time, deliberately: a seal approves one act, and a queue of pending
   * edits behind a single gesture would be one hold standing for several
   * decisions. Typing in a second cell replaces this one, and the strip says
   * which correction is waiting.
   */
  const [pending, setPending] = useState<{
    lineId: string;
    lineNo: number;
    field: EditableKey;
    label: string;
    from: number | null;
    to: number | null;
    patch: Record<string, number | null>;
  } | null>(null);

  // The lines this view believes in, and the document as the DETAIL endpoint
  // returned it — the list row never carries `imageUrl`, `storage_path` or a
  // signed link, which is why the paper was invisible before.
  const detailDoc = detailQ.data?.document;
  const lines = detailQ.data?.lines;
  const shownDoc: ProcurementDocument = detailDoc ? { ...doc, ...detailDoc } : doc;
  const readCertainty = certaintyState(shownDoc.extraction_confidence);

  const editable = doc.status === 'needs_review' || doc.status === 'received';
  /*
   * SPLIT INTO GOODS (r111 invoices-r111-g5). The parts carry money onto order
   * lines, so the read and the act are the owner's and manager's, the same gate
   * the gateway holds (`line_split`). A failed read of the parts is said, never
   * shown as a paper with no splits: a split line would otherwise look paired
   * with nothing.
   */
  const splitOffered = canSeeCreditLedger(activeRole, user?.role);
  const [splitting, setSplitting] = useState<string | null>(null);
  const partsKey = ['receipts-next', 'parts', rid, doc.id];
  const partsQ = useQuery({
    queryKey: partsKey,
    queryFn: () => documentsApi.lineParts(doc.id),
    enabled: splitOffered,
    staleTime: 30_000,
  });
  const partsByLine = useMemo(() => {
    const m = new Map<number, LinePart[]>();
    for (const p of partsQ.data?.parts ?? []) m.set(p.lineNo, [...(m.get(p.lineNo) ?? []), p]);
    return m;
  }, [partsQ.data]);
  const choicesQ = useQuery({
    queryKey: ['receipts-next', 'split-choices', rid, doc.id],
    queryFn: () => documentsApi.splitChoices(doc.id),
    enabled: splitOffered && (splitting !== null || partsByLine.size > 0),
    staleTime: 60_000,
  });
  const splitSaved = () => {
    setSplitting(null);
    void qc.invalidateQueries({ queryKey: partsKey });
    void qc.invalidateQueries({ queryKey: detailKey });
    refreshSheet();
  };
  // The canonical page's own gate, read here so the affordance and the route
  // can never disagree about who may see it.
  const canonicalOn = useMudavymDesign('document');

  const edit = useMutation({
    /**
     * The correction carries the seal minted when the hold began (founder,
     * 2026-09-06, batch 64). `challenge` never comes from here — it comes from
     * `HoldToApprove`'s `onChallenge`, which runs at the START of the gesture.
     */
    mutationFn: (p: {
      lineId: string;
      field: EditableKey;
      patch: Record<string, number | null>;
      challenge?: string | null;
    }) => documentsApi.editLine(doc.id, p.lineId, p.patch, p.challenge),
    onSuccess: (res, vars) => {
      setEditError(null);
      setPending(null);
      setTieOut(res.tieOut);
      // Pairing suggestions were computed against the pre-edit lines — a
      // stale reason must not invite a stale confirmation.
      setMatchResult(null);
      /**
       * Last-write-wins is unavoidable here (the table has no `updated_at` to
       * precondition on — see documents.ts), but it does not have to be
       * SILENT. One field goes out per PATCH, so every OTHER field the server
       * echoes back should still equal what this tab last saw. If one moved,
       * somebody else edited this document, and the reviewer is told before
       * they certify a transcription that includes a stranger's correction.
       */
      const before = (qc.getQueryData(detailKey) as
        | { lines: ProcurementDocumentLine[] }
        | undefined)?.lines?.find((l) => l.id === res.line.id);
      if (before) {
        const moved = EDITABLE_FIELDS.filter(
          (f) => f.key !== vars.field && before[f.key] !== res.line[f.key],
        ).map((f) => f.label.toLowerCase());
        setCollision(
          moved.length
            ? `Someone else changed the ${moved.join(' and ')} on line ${res.line.line_no} while this was open. The figures below are the server's, not yours.`
            : null,
        );
      }
      qc.setQueryData(
        detailKey,
        (cur: { document: ProcurementDocument; lines: ProcurementDocumentLine[]; links: unknown[] } | undefined) =>
          cur
            ? { ...cur, lines: cur.lines.map((l) => (l.id === res.line.id ? { ...l, ...res.line } : l)) }
            : cur,
      );
      refreshSheet();
    },
    onError: (e) => setEditError(serverMessage(e, 'The correction did not save.')),
  });

  /**
   * STAGE the correction. It is not written until the hold completes.
   *
   * Before 2026-09-06 this fired the PATCH on blur. The founder then sealed the
   * three document acts as a module, and a seal has to be minted when the
   * gesture BEGINS — which means there has to be a gesture. So a moved cell now
   * produces a PENDING correction, stated in words, and the hold below is what
   * sends it. Typing a figure is no longer a write.
   *
   * The extraction's own figure is captured HERE rather than at the write, so
   * "extracted 12 · undo" survives a correction the person then abandons.
   */
  const commitEdit = (line: ProcurementDocumentLine, field: EditableKey, patchKey: string, next: number | null) => {
    const k = `${line.id}:${field}`;
    setOriginals((cur) => (k in cur ? cur : { ...cur, [k]: line[field] }));
    setEditError(null);
    setPending({
      lineId: line.id,
      lineNo: line.line_no,
      field,
      label: EDITABLE_FIELDS.find((f) => f.key === field)?.label ?? field,
      from: line[field],
      to: next,
      patch: { [patchKey]: next },
    });
  };

  const runMatch = useMutation({
    mutationFn: () => documentsApi.match(doc.id),
    onSuccess: (res) => {
      setMatchResult(res);
      // `applied` was WRITTEN by that call. The rows on screen are now stale.
      void qc.invalidateQueries({ queryKey: detailKey });
      refreshSheet();
    },
  });

  const link = useMutation({
    mutationFn: (p: { lineId: string; orderLineId: string | null }) =>
      documentsApi.linkLine(doc.id, p.lineId, p.orderLineId),
    onSuccess: (_res, p) => {
      setMatchResult((cur) =>
        cur
          ? {
              ...cur,
              suggested: cur.suggested.filter((s) => s.documentLineId !== p.lineId),
              applied: cur.applied.filter((s) => s.documentLineId !== p.lineId),
            }
          : cur,
      );
      void qc.invalidateQueries({ queryKey: detailKey });
      refreshSheet();
    },
    onError: (e) => setEditError(serverMessage(e, 'The pairing change did not save.')),
  });

  const verify = useMutation({
    /**
     * The seal is REDEEMED, not asserted (founder, 2026-09-06, batch 64).
     *
     * `challenge` arrives from `SwipeToConfirm`, which mints it when the gesture
     * BEGINS — never here, because a token this request fetched for itself is
     * the assertion model with extra steps. A mint that fails never reaches this
     * mutation at all: the control says so and sends nothing.
     */
    mutationFn: (challenge?: string | null) => documentsApi.verify(doc.id, challenge),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['receipts-next'] });
      // A verified paper settles costs: a warm good's figures must not predate it.
      invalidateItemReads(qc, rid);
      // The house's setup counts a checked invoice as a step (and the waiting
      // one as the step before it). The rail keeps the setup it read until the
      // window is next focused, so it went on saying the invoice was waiting.
      void qc.invalidateQueries({ queryKey: ['onboarding-progress'] });
      onVerified(sealByKeyboard.current);
    },
    // The paper stays: the sheet above it may move again.
    onError: () => onSealing?.(false),
  });
  // r109: a keyboard seal hands its focus on (the swipe unmounts, and focus
  // would fall to BODY). The gesture itself says it was a keyboard hold; the
  // handle is already disabled by the time onConfirm runs, so focus is no
  // witness. A pointer seal never moves focus.
  const sealByKeyboard = useRef(false);

  /**
   * ONE VERDICT ON ONE SCREEN (walk-through W6, 2026-10-01). The sheet above
   * recomputes the tie-out from the rows on every read; this card printed the
   * verdict SAVED at intake. Once the VAT-breakdown rule was fixed (W5) the two
   * disagreed a few centimetres apart — "adds up" over "off by $43.47". The
   * card now shows the sheet's verdict: the same query key and fetch the sheet
   * uses, so React Query shares the one request. A correction made here still
   * wins, because its response is newer than either. The key names the house,
   * as the sheet's does (ADR 0051, walk-through W47).
   */
  const sheetQ = useQuery({
    queryKey: ['canonical-document', rid, doc.id],
    queryFn: () => canonicalApi.document(doc.id),
    staleTime: 30_000,
  });
  const sheetVerdict = sheetQ.data?.canonical.layer3;
  const shownTieOut: ProcurementDocument = tieOut
    ? { ...shownDoc, ties_out: tieOut.tiesOut, tie_out_delta: tieOut.tieOutDelta }
    : sheetVerdict
      ? {
          ...shownDoc,
          ties_out: sheetVerdict.tiesOut,
          tie_out_delta: sheetVerdict.tieOutDeltaCents == null ? null : sheetVerdict.tieOutDeltaCents / 100,
        }
      : shownDoc;

  const orderUnread = !!orderId && orderQ.data === undefined;

  const appliedByLine = useMemo(() => {
    const m = new Map<string, DocumentLineMatch>();
    for (const a of matchResult?.applied ?? []) m.set(a.documentLineId, a);
    return m;
  }, [matchResult]);

  return (
    <div
      style={{
        border: '1px solid var(--paper-2, #EAE4D8)',
        borderRadius: 12,
        background: 'var(--paper-1, #F3EFE6)',
        padding: '18px 20px',
        animation: `rc-settle ${settle.ms}ms ${settle.easing} both`,
        fontFamily: SANS,
      }}
    >
      {/*
        THE ACTS, NOT A SECOND HEADER (founder walk-through, 2026-10-01, W2:
        "Sheet first, card trimmed"). The formatted sheet above already states
        the type, number, date, total and the paper itself; this card used to
        restate all of it. It now opens on what only it does — check, correct,
        pair, confirm — and keeps the tie-out because a correction here moves it.
      */}
      <header className="mb-3 flex flex-wrap items-baseline justify-between gap-3">
        <h2
          id="rc-check"
          tabIndex={-1}
          style={{
            fontFamily: MONO,
            fontSize: 9,
            fontWeight: 600,
            letterSpacing: '0.14em',
            textTransform: 'uppercase',
            color: 'var(--seal-deep, #14515C)',
            margin: 0,
          }}
        >
          Check and correct
        </h2>
        {/*
          ADR 0104 D12 slice 2. The canonical view is the SECOND FACE of this
          page, not a replacement for it — so the way in is one link, and it
          exists only where the `document` gate is on. A tenant with the gate
          off sees this page byte-for-byte as it was: no link, and the route
          itself redirects back here.
        */}
        {canonicalOn && (
          <p style={{ margin: 0 }}>
            <Link
              to={`/documents/${doc.id}`}
              style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}
            >
              Open this document on its own page →
            </Link>
          </p>
        )}
      </header>

      <CardPart label="The reading" first>
        <p style={{ fontSize: 12, color: 'var(--ink-4, #665D50)', margin: 0 }}>
          <TieOutLine doc={shownTieOut} seesAmounts={canSeeCreditLedger(activeRole, user?.role)} />
        </p>
        {/*
          HOW GOOD THE READING IS, in words and only where it changes what a
          person does (ADR 0104 D4: never a number). An unrecorded confidence
          is not a low one, and not a high one either; an ordinary one says
          nothing.
        */}
        {readCertainty !== 'ordinary' && (
          <p style={{ fontSize: 11.5, color: 'var(--ink-4, #665D50)', margin: '3px 0 0' }}>
            {readCertainty === 'unrecorded'
              ? 'The reader recorded no confidence for this document.'
              : 'The reader read this with difficulty. Check the figures against the paper.'}
          </p>
        )}
      </CardPart>

      <CardPart label="The order">
        {orderId ? (
          orderQ.data ? (
            <p style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: '4px 0 0' }}>
              {/*
                `totalCost` is OrderResponseDto's own key. The cast that stood
                here read `totalPrice`, which the route has never sent, so the
                typeof guard was always false and the "ordered $X" clause
                silently vanished from every receipt — the route HAD the
                figure and this line dropped it.

                The vendor clause is back and REAL: `GET
                /procurement/orders/:id` joins `providers` since 2026-09-05.
                `vendorClause` prints nothing when there is no name — this is
                a running sentence with no slot to leave empty, and "Vendor
                not named" appended to every row of a receipts feed is news
                about the query, not about the pairing. `vendor.ts` argues
                that choice against the list rows, which do say the words.
              */}
              {/* No number says so, rather than a slice of the database id (W37). */}
              {orderQ.data.orderNumber ? `Against order ${orderQ.data.orderNumber}` : 'Against an order with no number'}
              {vendorClause(orderQ.data)}
              {/*
                THE ORDER'S OWN CURRENCY, WHICH DOES NOT EXIST. Neither
                `procurement_orders` nor `procurement_order_items` has a
                currency column (measured 2026-09-05,
                `procurement/price-currency.ts`'s `agreementCurrencyClaim`),
                so `null` is passed deliberately and this figure prints
                "(currency not recorded)". Borrowing the DOCUMENT's currency
                would state that the order was agreed in the money the vendor
                happened to bill in — a claim nobody made, and exactly wrong
                on a cross-currency order.
              */}
              {typeof orderQ.data.totalCost === 'number' && canSeeCreditLedger(activeRole, user?.role)
                ? ` · ordered ${fmtMoney(orderQ.data.totalCost, null)}`
                : ''}
              {(linkedOrderIds?.length ?? 0) > 1
                ? ` · and ${linkedOrderIds!.length - 1} more order${linkedOrderIds!.length - 1 === 1 ? '' : 's'}`
                : ''}
            </p>
          ) : orderQ.isError ? (
            <p style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: '4px 0 0' }}>
              The linked order could not be read — the pairing is unverified, not wrong.
            </p>
          ) : (
            <p className="rc-order-wait" style={{ fontSize: 12, color: 'var(--ink-4, #665D50)', margin: '4px 0 0' }}>
              Reading the linked order…
            </p>
          )
        ) : linkedOrderIds === undefined ? (
          <p className="rc-order-wait" style={{ fontSize: 12, color: 'var(--ink-4, #665D50)', margin: '4px 0 0' }}>
            {detailQ.isError
              ? 'Whether an order is linked could not be read.'
              : 'Reading which order this pairs with…'}
          </p>
        ) : (
          <p style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: '4px 0 0' }}>
            No order is linked to this document, so its lines have nothing to be checked against.
          </p>
        )}
        {/* the pairing check — the matcher WRITES its certain half, so say so */}
        <div className="mt-2 flex flex-wrap items-start gap-3">
          <button
            type="button"
            onClick={() => runMatch.mutate()}
            disabled={runMatch.isPending || !orderId}
            className="rc-ink"
            style={{
              fontSize: 12,
              fontWeight: 600,
              padding: '5px 12px',
              borderRadius: 8,
              border: '1px solid var(--seal-ring, rgba(26,94,107,.32))',
              color: orderId ? 'var(--seal-deep, #14515C)' : 'var(--ink-4, #665D50)',
              cursor: orderId ? 'pointer' : 'not-allowed',
            }}
          >
            {runMatch.isPending ? 'Checking the pairing…' : 'Check line pairing'}
          </button>
          {linkedOrderIds?.length === 0 && (
            <span style={{ fontSize: 11, color: 'var(--ink-4, #665D50)', alignSelf: 'center' }}>
              needs a linked order first
            </span>
          )}
          {/* W18-B: disabled while the link is unread, so it says why too */}
          {linkedOrderIds === undefined && (
            <span style={{ fontSize: 11, color: 'var(--ink-4, #665D50)', alignSelf: 'center' }}>
              {detailQ.isError ? 'needs the order link, which could not be read' : 'waits for the order link'}
            </span>
          )}
          {runMatch.isError && (
            <span role="alert" style={{ fontSize: 11.5, color: 'var(--ink-1, #211C16)', flexBasis: '100%' }}>
              {serverMessage(runMatch.error, 'The pairing check did not run.')}
            </span>
          )}
          {matchResult && (
            <div style={{ flexBasis: '100%', fontSize: 12 }}>
              <p style={{ color: 'var(--ink-2, #4F473C)', margin: '2px 0 6px' }}>
                {matchResult.applied.length} written to the record by this check ·{' '}
                {matchResult.suggested.length} awaiting your confirmation ·{' '}
                {matchResult.unmatchedDocumentLineIds.length} on the paper with no order line
              </p>
              {matchResult.applied.length > 0 && (
                <p style={{ color: 'var(--ink-2, #4F473C)', margin: '0 0 6px' }}>
                  The {matchResult.applied.length} above were saved without asking — the matcher
                  writes an unambiguous vendor-SKU pairing. They are marked in the table and each
                  one can be unlinked there.
                </p>
              )}
              {matchResult.suggested.map((s) => (
                <div key={s.documentLineId} className="flex flex-wrap items-center gap-2 py-1" style={{ borderTop: '1px solid var(--paper-2, #EAE4D8)' }}>
                  <span style={{ color: 'var(--ink-2, #4F473C)' }}>
                    {s.reason}
                    {s.substitution ? ' — a substitution; accept it knowingly' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => link.mutate({ lineId: s.documentLineId, orderLineId: s.orderLineId })}
                    disabled={link.isPending}
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      padding: '3px 9px',
                      borderRadius: 6,
                      border: '1px solid var(--seal-ring, rgba(26,94,107,.32))',
                      background: 'transparent',
                      color: 'var(--seal-deep, #14515C)',
                      cursor: 'pointer',
                    }}
                  >
                    Confirm pairing
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </CardPart>

      {/* RULE 3 — the house's deliberate restatement of this invoice's money */}
      <CardPart label="The money">
        <CurrencyBlock
          doc={shownDoc}
          onChanged={() => {
            void detailQ.refetch();
            refreshSheet();
          }}
        />
        <PriceMovesNote docId={doc.id} />
        {/* r114 invoices-r114-4: which drinks' cost sealing it moves. Before the
            seal only, and only for the role PriceMovesNote shows money to. */}
        {doc.status !== 'verified' && canSeeCreditLedger(activeRole, user?.role) && <RecipeImpactNote docId={doc.id} />}
        <HeldCostNote docId={doc.id} />
        <VendorPricesNote docId={doc.id} />
      </CardPart>

      {/* r108 g17: what the seal did to the books, from the receipts it wrote */}
      {doc.status === 'verified' && canSeeCreditLedger(activeRole, user?.role) && (
        <CardPart label="What verifying its delivery changed">
          <SealedChangesPart docId={doc.id} />
        </CardPart>
      )}
      {doc.doc_type === 'statement' && <StatementTieoutPart docId={doc.id} />}
      {doc.doc_type === 'sales_report' && <SalesReportPart doc={shownDoc} ready={!!detailDoc} failed={detailQ.isError} />}

      {/*
        The paper is no longer beside these lines: the sheet above brings it on
        demand ("Bring the original"), and a second copy here pushed the lines
        into half the width (W2). `PaperPane` lives on as that on-demand pane.
      */}
      <CardPart label="The lines">
        <div>
          {/* the lines — editable in place while the document awaits review */}
          {detailQ.isError ? (
            /*
              A failed detail fetch used to fall into the same branch as an
              answered-but-empty one and render "No lines were extracted" — a
              dead endpoint reported as a blank invoice. It is now said in words.
            */
            <div role="alert">
              <p style={{ fontSize: 12, color: 'var(--ink-1, #211C16)', margin: 0 }}>
                {sentence(serverMessage(detailQ.error, 'This document could not be read.'))} Its lines
                are unknown, not empty. Nothing here is claimed.
              </p>
              <button
                type="button"
                onClick={() => void detailQ.refetch()}
                className="rc-ink"
                style={{
                  marginTop: 6,
                  fontSize: 11.5,
                  fontWeight: 600,
                  padding: '4px 11px',
                  borderRadius: 7,
                  border: '1px solid var(--seal-ring, rgba(26,94,107,.32))',
                  background: 'transparent',
                  color: 'var(--seal-deep, #14515C)',
                  cursor: 'pointer',
                }}
              >
                Try again
              </button>
            </div>
          ) : lines === undefined ? (
            <LinesWait count={doc.line_count} actions={editable && splitOffered} />
          ) : lines.length === 0 ? (
            <p style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)' }}>
              No lines were extracted from this document.
            </p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              {/* Roles spelled out: on a phone the rows become blocks (W35, the
                  `.rc-lines` rules above), and a table whose display changes
                  loses its implicit roles in some screen readers. */}
              <table className="rc-lines" role="table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead role="rowgroup">
                  <tr role="row" style={{ fontFamily: MONO, fontSize: 9, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--ink-4, #665D50)' }}>
                    <th role="columnheader" style={{ textAlign: 'left', padding: '4px 6px' }}>Line</th>
                    <th role="columnheader" style={{ textAlign: 'right', padding: '4px 6px' }}>Qty</th>
                    <th role="columnheader" style={{ textAlign: 'right', padding: '4px 6px' }}>Per</th>
                    <th role="columnheader" style={{ textAlign: 'right', padding: '4px 6px' }}>Unit</th>
                    <th role="columnheader" style={{ textAlign: 'right', padding: '4px 6px' }}>Total</th>
                    <th role="columnheader" style={{ textAlign: 'left', padding: '4px 6px' }}>Order line</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {lines.map((l) => {
                    const parts = partsByLine.get(l.line_no) ?? [];
                    return (
                    <Fragment key={l.id}>
                    <tr role="row" style={{ borderTop: '1px solid var(--paper-2, #EAE4D8)' }}>
                      <td role="cell" data-cell="line" style={{ padding: '5px 6px', color: 'var(--ink-1, #211C16)', maxWidth: 260 }}>
                        {l.description || EM}
                        {l.vintage && !nameCarriesYear(l.description, l.vintage) ? ` · ${l.vintage}` : ''}
                      </td>
                      {EDITABLE_FIELDS.map((f) => {
                        // A bottle line has no pack to say: an empty cell, not an input.
                        if (f.key === 'pack_size' && !takesPackSize(l.uom)) {
                          return <td key={f.key} role="cell" data-cell={f.key} style={{ padding: '5px 6px' }} />;
                        }
                        const k = `${l.id}:${f.key}`;
                        const was = k in originals ? originals[k] : undefined;
                        const changed = was !== undefined && was !== l[f.key];
                        return (
                          <td key={f.key} role="cell" data-cell={f.key} data-label={f.head} style={{ textAlign: 'right', padding: '5px 6px' }}>
                            <EditCell
                              value={l[f.key]}
                              ariaLabel={`${f.label}, line ${l.line_no}`}
                              locked={!editable}
                              nullable={f.nullable}
                              /* A pack is a whole count of at least one bottle. */
                              validate={f.key === 'pack_size' ? (n) => Number.isInteger(n) && n >= 1 : undefined}
                              onCommit={(v) => {
                                if (v === null && !f.nullable) return;
                                commitEdit(l, f.key, f.patch, v);
                              }}
                            />
                            {f.key === 'qty' && l.uom && (
                              <span
                                data-testid="line-unit"
                                style={{ marginLeft: 4, fontSize: 10.5, color: 'var(--ink-4, #665D50)' }}
                              >
                                {qtyUnitWord(l.uom, l.qty)}
                              </span>
                            )}
                            {f.key === 'unit_price' && l.price_base_qty != null && l.price_base_qty !== 1 && (
                              <div
                                data-testid="line-price-base"
                                style={{ fontSize: 9.5, color: 'var(--ink-4, #665D50)', marginTop: 2 }}
                              >
                                per {l.price_base_qty} {unitWord(l.price_base_uom ?? l.uom, l.price_base_qty)}
                              </div>
                            )}
                            {changed && (
                              <div style={{ fontFamily: MONO, fontSize: 9.5, color: 'var(--ink-4, #665D50)', marginTop: 2 }}>
                                <span>
                                  extracted {was == null ? EM : f.key === 'qty' || f.key === 'pack_size' ? was : fmtMoney(was, shownDoc.currency)}
                                </span>{' '}
                                <button
                                  type="button"
                                  onClick={() => commitEdit(l, f.key, f.patch, was)}
                                  disabled={edit.isPending}
                                  aria-label={`Undo ${f.label.toLowerCase()} on line ${l.line_no}`}
                                  style={{
                                    border: 'none',
                                    background: 'transparent',
                                    padding: 0,
                                    fontFamily: MONO,
                                    fontSize: 9.5,
                                    fontWeight: 600,
                                    textDecoration: 'underline',
                                    color: 'var(--seal-deep, #14515C)',
                                    cursor: 'pointer',
                                  }}
                                >
                                  undo
                                </button>
                              </div>
                            )}
                          </td>
                        );
                      })}
                      <td role="cell" data-cell="order" data-label="Order line" style={{ padding: '5px 6px', fontFamily: MONO, fontSize: 10 }}>
                        {parts.length > 0 ? (
                          <span style={{ color: 'var(--seal-deep, #14515C)' }}>
                            split into {parts.length} goods, each on its own order line below
                          </span>
                        ) : (
                          <PairedCell
                            line={l}
                            order={orderQ.data as { wineName?: string; quantity?: number } | undefined}
                            orderUnread={orderUnread}
                          />
                        )}
                        {appliedByLine.has(l.id) && (
                          <div style={{ color: 'var(--ink-2, #4F473C)', marginTop: 2 }}>
                            written by the matcher just now: {appliedByLine.get(l.id)!.reason}
                          </div>
                        )}
                        {l.order_line_id && editable && (
                          <button
                            type="button"
                            onClick={() => link.mutate({ lineId: l.id, orderLineId: null })}
                            disabled={link.isPending}
                            /* Its own line and its own name (W37): it ran on as
                               "…of the matchUnlink", and every row's said only
                               "Unlink" to a screen reader. */
                            aria-label={`Unlink line ${l.line_no} from the order`}
                            style={{
                              display: 'block',
                              marginTop: 2,
                              border: 'none',
                              background: 'transparent',
                              padding: 0,
                              fontFamily: MONO,
                              fontSize: 9.5,
                              fontWeight: 600,
                              textDecoration: 'underline',
                              color: 'var(--seal-deep, #14515C)',
                              cursor: 'pointer',
                            }}
                          >
                            Unlink
                          </button>
                        )}
                        {/* The split's line is held on every row the reader may split from,
                            whether or not the button shows yet: it waits on the parts read,
                            which can land after the lines, and on the line's own shape. A
                            button arriving late would push the seal and the money down under
                            the reader; LinesWait holds the same room (LINES_WAIT_ROW_ACT_PX). */}
                        {editable && splitOffered && (
                          <div data-testid="line-split-slot" style={{ marginTop: 2, height: LINE_ACTION_SLOT_PX, lineHeight: `${LINE_ACTION_SLOT_PX}px` }}>
                            {partsQ.isSuccess && parts.length === 0 && splitting !== l.id && splittable(l) && (
                              <button
                                type="button"
                                onClick={() => setSplitting(l.id)}
                                aria-label={`Split line ${l.line_no} into goods`}
                                style={{
                                  display: 'block',
                                  border: 'none',
                                  background: 'transparent',
                                  padding: 0,
                                  fontFamily: MONO,
                                  fontSize: 9.5,
                                  lineHeight: 'inherit',
                                  fontWeight: 600,
                                  textDecoration: 'underline',
                                  color: 'var(--seal-deep, #14515C)',
                                  cursor: 'pointer',
                                }}
                              >
                                Split into goods
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                    {(splitting === l.id || parts.length > 0) && (
                      <LineSplitRow
                        docId={doc.id}
                        line={l}
                        currency={shownDoc.currency}
                        parts={parts}
                        editing={splitting === l.id}
                        canEdit={editable && splitOffered}
                        choices={choicesQ.data?.orderLines}
                        choicesError={choicesQ.error}
                        onClose={() => setSplitting(null)}
                        onSaved={splitSaved}
                      />
                    )}
                    </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {partsQ.isError && (
            <p role="alert" style={{ fontSize: 11.5, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}>
              {sentence(serverMessage(partsQ.error, "This paper's splits could not be read"))} A mixed line may show as
              one good until they are, and no line can be split.
            </p>
          )}
          {!editable && (
            <p style={{ fontSize: 11, color: 'var(--ink-4, #665D50)', margin: '6px 0 0' }}>
              This document is verified — the record a dispute leans on. Lines are read-only.
            </p>
          )}
          {/*
            THE PENDING CORRECTION, AND THE HOLD THAT SENDS IT.

            Founder, 2026-09-06 (batch 64): "Decide as a module: seal all three."
            A line correction is now one deliberate act with a one-time seal over
            the line AS IT STANDS and this exact patch, so a correction written
            on top of somebody else's is refused rather than reported afterwards.
            The strip says what will change, in figures, before anything is sent.
          */}
          {pending && (
            <div
              aria-label="Correction waiting to be sealed"
              style={{
                marginTop: 10,
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid var(--seal-ring, rgba(26,94,107,.32))',
                background: 'var(--paper-0, #FBF8F1)',
              }}
            >
              <p style={{ fontSize: 12, color: 'var(--ink-1, #211C16)', margin: 0 }}>
                Line {pending.lineNo} · {pending.label}:{' '}
                <span style={{ fontFamily: MONO }}>
                  {pending.from == null ? EM : pending.from}
                </span>{' '}
                &rarr;{' '}
                <span style={{ fontFamily: MONO, fontWeight: 600 }}>
                  {pending.to == null ? EM : pending.to}
                </span>
              </p>
              <p style={{ fontSize: 10.5, color: 'var(--ink-4, #665D50)', margin: '2px 0 8px' }}>
                Nothing has been written yet. The hold takes a one-time seal over this
                line as it stands and this exact change.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <div style={{ minWidth: 220, flex: '1 1 220px' }}>
                  <HoldToApprove
                    key={`edit-${pending.lineId}-${pending.field}-${edit.failureCount}`}
                    label="Hold to seal this correction"
                    approvedLabel="Correction sealed"
                    disabled={edit.isPending}
                    onChallenge={() =>
                      documentsApi.mintLineEditSeal(doc.id, pending.lineId, pending.patch)
                    }
                    onApprove={(challenge) =>
                      edit.mutate({
                        lineId: pending.lineId,
                        field: pending.field,
                        patch: pending.patch,
                        challenge,
                      })
                    }
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setPending(null)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    padding: 0,
                    fontFamily: MONO,
                    fontSize: 10.5,
                    fontWeight: 600,
                    textDecoration: 'underline',
                    color: 'var(--seal-deep, #14515C)',
                    cursor: 'pointer',
                  }}
                >
                  discard this correction
                </button>
              </div>
            </div>
          )}
          {collision && (
            <p role="alert" style={{ fontSize: 11.5, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}>
              {collision}
            </p>
          )}
          {editError && (
            <p role="alert" style={{ fontSize: 11.5, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}>
              {editError}
            </p>
          )}

        </div>
      </CardPart>

      {/* the ceremony — verify asserts the transcription, nothing more. A till
          report is not a bill and is never verified (r114 N-4): the server
          refuses it in words, so the handle is not offered. */}
      {editable && doc.doc_type !== 'sales_report' && (
        <CardPart label="Confirm">
          <div className="mt-2">
            {/*
              NO CONFIRM OVER UNREAD LINES (walk-through W18, 2026-10-01). The
              swipe asserts "this transcription matches the paper"; while the
              lines are still loading, or could not be read at all, nobody has
              seen what it would vouch for. Found in P4 with the detail fetch
              failing on SYN-US-0112: the lines said "unknown, not empty" and
              the swipe under them still worked.
            */}
            <div>
            <SwipeToConfirm
              key={`swipe-${verify.failureCount}`}
              label="Swipe up to confirm"
              assertion="Confirms this transcription matches the paper. It does not accept charges or touch stock. A one-time seal is taken when the gesture starts."
              disabled={verify.isPending || lines === undefined}
              onChallenge={() => documentsApi.mintVerifySeal(doc.id)}
              onGesture={onSealing}
              onConfirm={(challenge, how) => {
                sealByKeyboard.current = !!how?.viaKeyboard;
                verify.mutate(challenge);
              }}
            />
            </div>
            {/*
              r110: BELOW the handle, not above it. Above, the sentence left when
              the lines landed and pulled the handle up by its own height (26 px
              at 375, wrapped to two lines): the reader aiming at the swipe saw it
              move. Below, the handle stays and the sentence leaves under it.
            */}
            {lines === undefined && (
              <p
                data-testid="confirm-waits"
                style={{ textAlign: 'center', fontSize: 11.5, color: 'var(--ink-2, #4F473C)', margin: '8px 0 0' }}
              >
                {detailQ.isError
                  ? 'Confirm waits for the lines. They could not be read, so there is nothing yet to check against the paper.'
                  : 'Confirm opens once the lines are read.'}
              </p>
            )}
            {verify.isError && (
              <p role="alert" style={{ textAlign: 'center', fontSize: 11.5, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}>
                {sentence(serverMessage(verify.error, 'The confirmation did not go through.'))}{' '}
                The document is still unverified.
              </p>
            )}
          </div>
        </CardPart>
      )}
      {/* r114 invoices-7: one PDF of several papers, cut into its papers before anyone checks it. */}
      {editable && splitOffered && (
        <SplitPaperAction
          docId={doc.id}
          original={detailQ.data?.document as Parameters<typeof SplitPaperAction>[0]['original']}
          onDone={() => void qc.invalidateQueries({ queryKey: ['receipts-next'] })}
        />
      )}
    </div>
  );
}

export default function ReceiptsNext() {
  const data = useReceiptsNextData();
  const laneRid = useActiveRestaurantId();
  // What each lane held last time, so the outlines of a warm reload are as tall
  // as the lists that land (r105). Read once per house; written when all three
  // reads have landed.
  const remembered = useMemo(() => readLaneRows(laneRid), [laneRid]);
  const allLanesKnown = data.queueKnown && data.cleanKnown && data.verifiedKnown;
  const rememberedQueue = data.queue.length;
  const rememberedClean = data.clean.length;
  // The verified lane opens COLLAPSED to one header line (showVerified starts
  // false), so what it held is not what it will draw: remembering its rows drew
  // an outline ~600px tall that collapsed when the read landed and moved
  // everything below it. Its slot is the header only.
  const rememberedVerified = 0;
  useEffect(() => {
    if (!allLanesKnown || data.isError) return;
    writeLaneRows(laneRid, {
      queue: rememberedQueue,
      clean: rememberedClean,
      verified: rememberedVerified,
    });
  }, [allLanesKnown, data.isError, laneRid, rememberedQueue, rememberedClean, rememberedVerified]);
  const rid = useActiveRestaurantId();
  const [searchParams, setSearchParams] = useSearchParams();
  const { activeRole, user } = useAuth();
  const creditsOffered = canSeeCreditLedger(activeRole, user?.role);
  const warmCreditsReads = useWarmReceiptsCredits();
  const warmCredits = () => {
    warmCreditsChunk();
    warmCreditsReads();
  };
  const askedForCredits = searchParams.get('tab') === 'credits';
  // A staff member who follows `/credits` lands on Receipts, as ADR 0167 has
  // it, and is told why rather than shown a ledger that can only refuse.
  const tab: 'receipts' | 'credits' = askedForCredits && creditsOffered ? 'credits' : 'receipts';
  const setTab = (next: 'receipts' | 'credits') => {
    const params = new URLSearchParams(searchParams);
    if (next === 'credits') params.set('tab', 'credits');
    else params.delete('tab');
    params.delete('doc');
    params.delete('credit');
    setSearchParams(params);
  };
  /*
   * `?doc=<id>` opens that document straight away. The receiving workspace links
   * here when it refuses a unit price for an invoice whose money is held
   * (founder, 2026-09-06 batch 64), and a link that lands on the queue without
   * opening the document names an act the reader then has to go and find.
   *
   * THE URL IS THE SELECTION (ADR 0160; walk-through W3, 2026-10-01). It was
   * seeded once and then held in memory, so a reload, a shared link or the
   * browser's Back lost the open document. A click now writes `?doc=`, which
   * is also why it cannot fight the reader: the click and the query string
   * are the same act.
   */
  const urlDocId = searchParams.get('doc');
  /*
   * THE CHOICE LANDS WITH THE CLICK (B4, r110 F1 under load). The router writes
   * `?doc=` inside a transition (v7_startTransition), and a transition yields to
   * any urgent update. After a seal, the queue's refetch (the sealed paper gone)
   * is such an update: on a busy device it committed while `?doc=` still named
   * the sealed paper, so for a moment nothing was selected, the pane fell to
   * "not in this house's queue", the held sheet unmounted and lost its floor,
   * and the next paper's sheet then pushed the swipe 1361 px down (CLS 0.94 at
   * 375 on CI). The choice is now held here, urgently, until the address
   * catches up; the URL stays the selection (ADR 0160) and wins on any change
   * of its own (Back, a shared link).
   */
  const [chosen, setChosen] = useState<{ id: string | null } | null>(null);
  useEffect(() => {
    setChosen(null);
  }, [urlDocId]);
  const selectedId = chosen ? chosen.id : urlDocId;
  const select = (id: string | null) => {
    setChosen({ id });
    const params = new URLSearchParams(searchParams);
    if (id) params.set('doc', id);
    else params.delete('doc');
    setSearchParams(params);
  };
  const [showVerified, setShowVerified] = useState(false);
  const selected =
    data.queue.find((d) => d.id === selectedId) ??
    data.clean.find((d) => d.id === selectedId) ??
    data.verified.find((d) => d.id === selectedId) ??
    null;
  const opening =
    selected !== null ||
    (selectedId !== null &&
      !data.documentsUnread &&
      !data.noRestaurant &&
      !(data.queueKnown && data.cleanKnown && data.verifiedKnown));

  /*
   * THE NEXT PAPER, NOT THE EMPTY PAGE (r107, DD-r106-25). A seal used to send
   * the reader back to nothing, so a reviewer of forty papers re-found their
   * place forty times. After a seal the next paper in the review lanes opens;
   * the last one falls back to the empty state. j and k move through the review
   * lanes, Enter opens the one in focus (a button's own Enter), and only one row
   * is a Tab stop. No scroll animation, no fade: focus lands where it lands.
   */
  const reviewRows = [...data.queue, ...data.clean];
  const nextAfter = (id: string) => {
    const at = reviewRows.findIndex((d) => d.id === id);
    // r112 g7: the last row opens the paper before it, so a lane that still
    // holds papers never lands on the held pane's "last paper" sentence.
    return at >= 0 ? (reviewRows[at + 1]?.id ?? reviewRows[at - 1]?.id ?? null) : null;
  };
  // r108/r109: after a keyboard seal the next paper takes focus, so j/k work
  // without a Tab back. Below 2xl an open paper hides the list (`hidden
  // 2xl:block`), so a row there cannot hold focus: the opened paper's own pane
  // takes it, and j/k walk from there. jsdom has no CSS and cannot see the
  // difference; the Playwright check `receipts-seal-focus` does.
  const focusAfterSeal = useRef<string | null>(null);
  const detailPane = useRef<HTMLElement>(null);
  useEffect(() => {
    const id = focusAfterSeal.current;
    if (!id || selectedId !== id) return;
    focusAfterSeal.current = null;
    // Below 2xl the lanes are display:none while a paper is open, and .focus() on
    // a hidden row does nothing (r108). Focus goes to the row only when its lane
    // is shown AND it actually took focus; otherwise to the open paper's pane,
    // where j/k open the adjacent paper (r109), then the back control, then the
    // review card heading. Judged by where focus went, never by the call.
    const row = document.querySelector(`[data-rc-id="${id}"]`) as HTMLElement | null;
    const lane = row?.closest('section');
    const listShown = !!row && !!lane && getComputedStyle(lane).display !== 'none';
    if (listShown) {
      row.focus();
      if (document.activeElement === row) return;
    }
    for (const el of [detailPane.current, document.querySelector('[data-rc-back]'), document.getElementById('rc-check')]) {
      (el as HTMLElement | null)?.focus();
      if (el && document.activeElement === el) return;
    }
  }, [selectedId]);
  // r110: sealing the LAST paper by keyboard dropped focus to BODY when the
  // swipe unmounted, and the pane that held the paper collapsed under the
  // reader while the queue lane opened above it (0.32 shift at 375). Now the
  // pane keeps the paper's frame and height, says the queue is done, and
  // "All receipts" takes focus (the pane itself where that link is hidden, at
  // 2xl). The lane opens when the reader asks for it. No fade, no motion:
  // the swap is instant, which is also what reduced motion asks (ADR 0112).
  const focusAfterLast = useRef(false);
  const lastBack = useRef<HTMLButtonElement>(null);
  const [heldPaneH, setHeldPaneH] = useState<number | null>(null);
  // r112: the held pane's sentence is true only when the lane is empty. The
  // sealed paper's id is kept so the count of what still waits (the number the
  // lane header shows) can leave it out whether or not the queue has refetched.
  const [heldSealedId, setHeldSealedId] = useState<string | null>(null);
  // The paper whose seal is being held: its formatted sheet keeps its height (HeldSheet).
  const [stillFor, setStillFor] = useState<string | null>(null);
  useEffect(() => {
    if (selectedId) {
      setHeldPaneH(null);
      return;
    }
    if (!focusAfterLast.current) return;
    focusAfterLast.current = false;
    const back = lastBack.current;
    (back && getComputedStyle(back).display !== 'none' ? back : detailPane.current)?.focus();
  }, [selectedId]);
  const [rovingId, setRovingId] = useState<string | null>(null);
  const rovingRowId = reviewRows.some((d) => d.id === rovingId)
    ? rovingId
    : reviewRows.some((d) => d.id === selectedId)
      ? selectedId
      : (reviewRows[0]?.id ?? null);
  // A seal being held (pointer down on the detail) must not have the paper
  // swapped under it by a stray key.
  const sealHeld = useRef(false);
  const onReviewKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'j' && e.key !== 'k') return;
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || sealHeld.current) return;
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, select, [contenteditable="true"]')) return;
    const from = reviewRows.findIndex((d) => d.id === rovingRowId);
    const to = reviewRows[from + (e.key === 'j' ? 1 : -1)];
    if (!to) return;
    e.preventDefault();
    setRovingId(to.id);
    (e.currentTarget.closest('section')?.querySelector(`[data-rc-id="${to.id}"]`) as HTMLElement | null)?.focus();
  };

  // j / k from the open paper itself, for the layouts where the list is hidden.
  const onDetailKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'j' && e.key !== 'k') return;
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || sealHeld.current) return;
    if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return;
    const from = reviewRows.findIndex((d) => d.id === selectedId);
    const to = from >= 0 ? reviewRows[from + (e.key === 'j' ? 1 : -1)] : undefined;
    if (!to) return;
    e.preventDefault();
    focusAfterSeal.current = to.id;
    select(to.id);
  };

  /*
   * ONE ROW, TWO GROUPS (walk-through RECEIPTS-W44, 2026-10-01). The papers
   * that need a look and the papers that read cleanly are drawn by the same
   * row, so the two groups differ only by the heading between them.
   */
  const queueRow = (d: ProcurementDocument) => (
    <button
      key={d.id}
      type="button"
      data-rc-id={d.id}
      tabIndex={rovingRowId === d.id ? 0 : -1}
      onFocus={() => setRovingId(d.id)}
      onClick={() => select(d.id)}
      aria-pressed={selectedId === d.id}
      className="rc-row block w-full text-left"
      style={{
        padding: '9px 8px',
        // shorthand first: 'border: none' would clobber a
        // longhand declared before it (receipts-audit.md)
        border: 'none',
        borderBottom: '1px solid var(--paper-2, #EAE4D8)',
        borderLeft: selectedId === d.id ? '3px solid var(--seal, #1A5E6B)' : '3px solid transparent',
        background: selectedId === d.id ? 'var(--paper-1, #F3EFE6)' : undefined,
        cursor: 'pointer',
        fontFamily: SANS,
      }}
    >
      {/* W8 (2026-10-01): who sent it comes first. Six invoices
          from one day read alike until the vendor is named;
          a row without one keeps the number as its title. */}
      {vendorOf(d) && (
        <span
          title={vendorOf(d) ?? undefined}
          style={{
            display: 'block',
            fontSize: 12.5,
            fontWeight: 600,
            color: 'var(--ink-1, #211C16)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {vendorOf(d)}
        </span>
      )}
      <span
        style={
          vendorOf(d)
            ? { display: 'block', fontSize: 11.5, color: 'var(--ink-2, #4F473C)' }
            : { display: 'block', fontSize: 12.5, fontWeight: 600, color: 'var(--ink-1, #211C16)' }
        }
      >
        {typeLabel(d.doc_type)} · {d.doc_number || EM}
      </span>
      <span style={{ display: 'block', fontSize: 11, color: 'var(--ink-4, #665D50)' }}>
        {/* B4 verify: a paper's total is the house's money; staff see the
            row without it (the gateway sends them none, amountsWithheld). */}
        {fmtDate(d.doc_date)} · {creditsOffered ? <>{fmtMoney(d.total, d.currency)} ·{' '}</> : null}
        {/* The reading's own words (W23), short (walk-through W26). */}
        {d.ties_out === null ? 'no stated total' : d.ties_out ? 'adds up' : 'does not add up'}
      </span>
    </button>
  );

  return (
    <div
      className="mudavym min-h-screen"
      style={{ background: 'var(--paper-0, #FAF7F1)', color: 'var(--ink-1, #211C16)' }}
    >
      <style>{`
        @keyframes rc-settle { from { transform: translateY(-4px); opacity: 0 } to { transform: none; opacity: 1 } }
        .rc-row, .rc-ink { transition: background ${ink.ms}ms ${ink.easing}, border-color ${ink.ms}ms ${ink.easing} }
        .rc-ink:hover:not(:disabled) { background: var(--seal-tint, rgba(26,94,107,.10)) }
        .rc-ink:focus-visible { outline: 2px solid var(--seal, #1A5E6B); outline-offset: 2px }
        .rc-row:hover { background: var(--paper-1, #F3EFE6) }
        /* W40: the skip link is out of sight until a keyboard reaches it. */
        .rc-skip { display: inline-block; margin-bottom: 8px; font-family: ${SANS}; font-size: 12px; font-weight: 600; color: var(--seal-deep, #14515C); text-decoration: underline }
        .rc-skip:not(:focus) { position: absolute; width: 1px; height: 1px; margin: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap }
        .rc-row:focus-visible { outline: 2px solid var(--seal, #1A5E6B); outline-offset: -2px }
        @media (prefers-reduced-motion: reduce) { .rc-row, .rc-ink, [style*="rc-settle"] { animation: none !important; transition: none !important } }
        /* r109 g6: the lines' room, static in every mode (see LinesWait). */
        .rc-lines-wait { position: relative }
        .rc-lines-wait-head { height: ${LINES_WAIT_HEAD_PX}px }
        .rc-lines-wait-row { height: ${LINES_WAIT_ROW_PX.wide}px; background: var(--paper-2, #EAE4D8); box-shadow: inset 0 1px 0 var(--paper-0, #FAF7F1) }
        .rc-lines-wait-row.rc-lines-wait-act { height: ${LINES_WAIT_ROW_ACT_PX.wide}px }
        /* perf-p13-2 (CLS): the formatted document lands after its chunk and its
           reads, and it sits ABOVE the review card, so it shoved the card down
           by its own height (CLS 0.5 to 0.9 measured, a 14-line paper: 566 px at
           375, 674 px at 1440). The frame holds that room from the first paint
           and the content is drawn inside it, in place; no motion. The same hold
           carries the "Opening the linked document" line, so the pane does not
           grow from one line to a page when the queue answers. */
        .rc-fmt-hold { min-height: 566px }
        @media screen and (min-width: 640px) { .rc-fmt-hold { min-height: 674px } }
        /* W35: on a phone each line of THE LINES is a short block: the name, then
           Qty, Unit and Total side by side under their own words, then the order
           line, so the total is never past the edge. Screen only. */
        @media screen and (max-width: 639px) {
          /* the answer wraps to two lines on a phone; the wait holds both */
          .rc-order-wait { min-height: 38px }
          .rc-lines-wait-head { display: none }
          .rc-lines-wait-row { height: ${LINES_WAIT_ROW_PX.phone}px }
          .rc-lines-wait-row.rc-lines-wait-act { height: ${LINES_WAIT_ROW_ACT_PX.phone}px }
          .rc-lines, .rc-lines tbody { display: block; width: 100% }
          .rc-lines thead { display: none }
          .rc-lines tr { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); column-gap: 8px; row-gap: 6px; padding: 8px 0 }
          .rc-lines td { display: block; min-width: 0; max-width: none !important; padding: 0 !important; text-align: left !important }
          .rc-lines td[data-cell="line"], .rc-lines td[data-cell="order"] { grid-column: 1 / -1 }
          .rc-lines td[data-cell="pack_size"]:not([data-label]) { display: none }
          .rc-lines td[data-label]::before { content: attr(data-label); display: block; margin-bottom: 2px; font-family: ${MONO}; font-size: 9px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--ink-4, #665D50) }
          .rc-lines input { max-width: 100% }
        }
      `}</style>
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <Wordmark size={13} />
            <h1 style={{ fontFamily: SERIF, fontSize: 30, fontWeight: 600, letterSpacing: '-0.015em', lineHeight: 1.1, margin: '4px 0 0' }}>
              {tab === 'credits' ? 'Credits' : 'Receipts'}
            </h1>
            {creditsOffered && (
              <div role="tablist" aria-label="Receipts or credits" style={{ display: 'flex', gap: 14, marginTop: 8 }}>
                {(
                  [
                    ['receipts', 'Receipts'],
                    ['credits', 'Credits'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={tab === key}
                    onClick={() => setTab(key)}
                    {...(key === 'credits'
                      ? { onPointerEnter: warmCredits, onFocus: warmCredits, onTouchStart: warmCredits }
                      : {})}
                    className="rc-ink"
                    style={{
                      fontFamily: MONO,
                      fontSize: 10,
                      fontWeight: 600,
                      letterSpacing: '0.14em',
                      textTransform: 'uppercase',
                      padding: '4px 0',
                      border: 'none',
                      borderBottom: tab === key ? '2px solid var(--seal, #1A5E6B)' : '2px solid transparent',
                      background: 'transparent',
                      color: tab === key ? 'var(--ink-1, #211C16)' : 'var(--ink-4, #665D50)',
                      cursor: 'pointer',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
          {tab === 'receipts' && (
          <span
            style={{ fontFamily: SANS, fontSize: 12, color: 'var(--ink-4, #665D50)' }}
            title={
              data.queueCapped || data.verifiedCapped
                ? `Mudavym lists at most ${RECEIPTS_SERVER_WINDOWS.QUEUE_ITEMS} documents at a time, so a count marked ${GE} is a floor.`
                : undefined
            }
          >
            {/*
              A WINDOW IS NOT A TOTAL. `queue.length` is what fits inside the
              gateway's `.limit()` (RECEIPTS_SERVER_WINDOWS.QUEUE_ITEMS,
              documents.controller.ts:117); at the cap it is a floor and must
              carry the `≥`, exactly as the verified count already did. ADR
              0051 clause 2.
            */}
            {/* A failed read is not a read in progress (walk-through W26): the
                alert below names the failure, so the header stops saying
                "Reading the queue…" beside it. With no house selected no
                read is asked at all, so it says "not read" too, under the
                "No restaurant is selected" alert (RECEIPTS-W52). */}
            {data.queueKnown
              ? `${data.queueCapped ? GE : ''}${data.queue.length} awaiting review`
              : data.noRestaurant || data.failures.some((f) => f.startsWith('the review queue'))
                ? 'queue not read'
                : 'Reading the queue…'}
            {/* W44: the clean papers are counted apart, never folded into
                "awaiting review" — they passed every check. */}
            {data.cleanKnown && data.clean.length > 0
              ? ` · ${data.cleanCapped ? GE : ''}${data.clean.length} read cleanly`
              : ''}
            {' · '}
            {data.verifiedCount !== null
              ? `${data.verifiedCapped ? GE : ''}${data.verifiedCount} verified`
              : data.noRestaurant || data.failures.some((f) => f.startsWith('the verified book'))
                ? 'verified not read'
                : EM}
          </span>
          )}
        </header>

        {askedForCredits && !creditsOffered && (
          <p
            role="status"
            className="mb-4"
            style={{ fontFamily: SANS, fontSize: 12, color: 'var(--ink-4, #665D50)' }}
          >
            The credit ledger is kept for the owner and managers of this house, so it is not shown
            here. The receipts are below.
          </p>
        )}

        {tab === 'credits' ? (
          <Suspense
            fallback={
              <p style={{ fontFamily: SANS, fontSize: 12, color: 'var(--ink-4, #665D50)' }}>
                Opening the credit ledger…
              </p>
            }
          >
            <ReceiptsCredits />
          </Suspense>
        ) : (
        <>

        {data.noRestaurant && (
          <div
            role="alert"
            className="mb-4 rounded-xl px-4 py-3"
            style={{ fontFamily: SANS, border: '1px solid var(--paper-2, #EAE4D8)', background: 'var(--paper-1, #F3EFE6)', fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}
          >
            No restaurant is selected, so no paper trail was asked for. Nothing below is claimed —
            this is not an empty queue.
          </div>
        )}

        <ReceiptsIntake rid={rid} onOpen={(id) => select(id)} />

        {data.isError && (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3"
            style={{ fontFamily: SANS, border: '1px solid var(--paper-2, #EAE4D8)', background: 'var(--paper-1, #F3EFE6)' }}
          >
            <span style={{ fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}>
              {/* Said per read once the queue is in (walk-through RECEIPTS-W49): a
                  read that answered before is "the last answer"; one that never
                  answered has no last answer, so nothing about it is claimed. */}
              {data.queueKnown
                ? [
                    data.failuresStale.length > 0 &&
                      `Could not refresh ${data.failuresStale.join('; ')}. What is below is the last answer, not the present.`,
                    data.failuresUnread.length > 0 &&
                      `Could not read ${data.failuresUnread.join('; ')} — nothing is claimed about ${data.failuresUnreadPlural ? 'them' : 'it'}.`,
                  ]
                    .filter(Boolean)
                    .join(' ')
                : `Could not read ${data.errorMessage}. The paper trail is unknown — nothing below is claimed.`}
            </span>
            <button
              type="button"
              onClick={data.refetch}
              style={{ fontSize: 12, fontWeight: 600, padding: '5px 12px', borderRadius: 8, border: '1px solid var(--seal-ring, rgba(26,94,107,.32))', background: 'transparent', color: 'var(--seal-deep, #14515C)', cursor: 'pointer' }}
            >
              Try again
            </button>
          </div>
        )}

        {/* deliveries the door counted that still have no paperwork — the
            orders side of the surface, so nothing waits invisibly elsewhere */}
        {/*
            An unanswered uncounted-deliveries query used to render exactly like
            a caught-up door: `[]`. It is now `null` until it answers, and the
            unknown says so instead of hiding behind the absent strip.

            r106 (walk r105 finding 1): a PENDING read must not shove the page
            down (CLS 0.16-0.31 at 1440). Since r112 the strip is one fixed 44 px
            line in every state, so the list landing never moves the queue; its
            rows open on Show.

            r110 (#2668): the door's paperless deliveries are a worklist that
            names the vendor and the lateness (DoorWorklist).
        */}
        <DoorWorklist
          items={data.deliveriesWithoutPaper}
          failed={data.deliveriesError}
          noRestaurant={data.noRestaurant}
          canWrite={creditsOffered}
          onChanged={data.refetch}
          sans={SANS}
          mono={MONO}
        />

        {/* r109 g2: how much of the till's drinks cost is exact; owners and managers only. */}
        {creditsOffered && <ReceiptsCoverage onOpen={select} />}
        {creditsOffered && <ReceiptsUnderCost />}

        {/*
          AN OPEN DOCUMENT TAKES THE WIDTH (walk-through W3, 2026-10-01). Beside
          a 320px queue and the counter, the document got 336px at 1280 — the
          sheet's table needs ~450 and the lines table ~380, so both scrolled
          sideways. Below 1536px the queue folds behind a back link while a
          document is open; at 1536px and up they sit side by side as before.

          ONE COLUMN IS STILL A TEMPLATE (walk-through RECEIPTS-W34). With no
          columns named below the breakpoint, the grid's one implicit column is
          `auto`, which grows to the widest thing inside — the sheet's line
          table — so on a 375px phone the open document was 44px wider than the
          screen and its right edge was cut off. `grid-cols-1` is
          `minmax(0, 1fr)`: the column is the screen's width, and the table
          scrolls inside its own box as the sheet intends.
        */}
        {/*
          THE DETAIL COLUMN HAS ITS SETTLED WIDTH FROM FIRST PAINT (perf-p14-2).
          A link with `?doc=` is a document about to open: until the queue
          answers `selected` is null, so the two-column grid drew the pane
          narrow and centred, then jumped to the full width (CLS 0.105 at
          1440). The layout follows the link, not the lookup, until every list
          has answered and none holds the document, or a list could not be
          read, when the queue must be reachable again.
        */}
        <div
          className={
            opening
              ? 'grid grid-cols-1 gap-6 2xl:grid-cols-[320px_minmax(0,1fr)]'
              : 'grid grid-cols-1 gap-6 lg:grid-cols-[320px_minmax(0,1fr)]'
          }
        >
          {/* the queue */}
          <section aria-label="Awaiting review" className={opening || heldPaneH ? 'hidden 2xl:block' : undefined}>
            {data.queueKnown && data.queue.length === 0 && !data.isError && !data.noRestaurant ? (
              <div
                data-testid={data.lanesSettling ? 'lane-slot-queue' : undefined}
                // While any read is on its way the empty queue keeps the height its
                // outline held and says it is still reading; it settles once, when
                // the last read lands (r104 g5).
                style={{ minHeight: data.lanesSettling ? Math.max(156, (remembered?.queue ?? 0) * 52) : undefined }}
              >
              <p style={{ fontFamily: SANS, fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}>
                {/* Not "caught up" while clean papers still wait for a swipe (W44),
                    nor before their read has landed: an unread lane is not an
                    empty one (audit of #586, walk-through RECEIPTS-W48). Nor
                    while the door's count is still being read, which its own
                    line calls unknown (RECEIPTS-W50b). */}
                {data.lanesSettling || !data.cleanKnown
                  ? 'Reading…'
                  : data.clean.length > 0
                    ? 'Nothing needs a look.'
                    : !data.deliveriesKnown
                      ? 'Reading…'
                      : 'Nothing awaits review — the paper trail is caught up.'}
              </p>
              </div>
            ) : (
              <div style={{ borderTop: '1px solid var(--paper-2, #EAE4D8)' }} onKeyDown={onReviewKey}>
                {data.queue.map(queueRow)}
                {data.queueReading && <LaneOutline rows={remembered?.queue || 3} slot="queue" />}
              </div>
            )}

            {/* The lanes below the queue hold their place while their own reads
                are on the way, so a lane landing late does not push the lane
                under it (r41 invoices gap P8). A failed read draws none. */}
            {(data.cleanReading || (data.lanesSettling && data.cleanKnown && data.clean.length === 0)) && (
              <div style={{ marginTop: 16 }}>
                <LaneOutline rows={remembered?.clean || 1} heading slot="clean" />
              </div>
            )}

            {/* READ CLEANLY, NOT YET CONFIRMED (walk-through RECEIPTS-W44,
                2026-10-01). A paper that adds up with no warning was filed
                as `received` and never listed here, so nobody stood behind
                it. Listed after the papers that need a look, under their own
                heading, so every vendor paper reaches a person's swipe. */}
            {data.cleanKnown && data.clean.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <h3
                  style={{
                    margin: 0,
                    padding: '4px 0',
                    fontFamily: MONO,
                    fontSize: 9.5,
                    fontWeight: 600,
                    letterSpacing: '0.14em',
                    textTransform: 'uppercase',
                    color: 'var(--ink-4, #665D50)',
                  }}
                >
                  Read cleanly · not yet confirmed · {data.cleanCapped ? GE : ''}
                  {data.clean.length}
                </h3>
                <div style={{ borderTop: '1px solid var(--paper-2, #EAE4D8)' }} onKeyDown={onReviewKey}>
                  {data.clean.map(queueRow)}
                </div>
              </div>
            )}

            {(data.verifiedReading || (data.lanesSettling && data.verifiedKnown && data.verified.length === 0)) && (
              <div style={{ marginTop: 16 }}>
                <LaneOutline rows={0} heading slot="verified" />
              </div>
            )}

            {/* the verified lane — the record, one click away, read-only
                (opus-fidelity R-1: "everything from all of the orders" must
                not shrink the verified book to a header integer) */}
            {(data.verifiedTerm !== '' || (data.verifiedKnown && data.verified.length > 0)) && (
              <div style={{ marginTop: 16 }} data-testid="verified-lane">
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 16 }}>
                <button
                  type="button"
                  onClick={() => setShowVerified((v) => !v)}
                  aria-expanded={showVerified}
                  className="rc-ink"
                  style={{
                    fontFamily: MONO,
                    fontSize: 9.5,
                    fontWeight: 600,
                    letterSpacing: '0.14em',
                    textTransform: 'uppercase',
                    color: 'var(--ink-4, #665D50)',
                    border: 'none',
                    padding: '4px 0',
                    minHeight: 44,
                    cursor: 'pointer',
                  }}
                >
                  Verified · {data.verifiedCapped ? GE : ''}{data.verified.length} {showVerified ? '▾' : '▸'}
                </button>
                <VerifiedCsvLink />
                {showVerified && data.verifiedHasOlder && (
                  <button
                    type="button"
                    onClick={data.loadOlderVerified}
                    disabled={data.olderBusy}
                    data-testid="older-papers"
                    className="rc-ink"
                    style={{ minHeight: 44, minWidth: 44, display: 'inline-flex', alignItems: 'center', fontSize: 12, fontWeight: 600, border: 'none', background: 'transparent', color: 'var(--seal-deep, #14515C)', textDecoration: 'underline', cursor: 'pointer' }}
                  >
                    {data.olderBusy ? 'Reading older papers' : 'Older papers'}
                  </button>
                )}
                </div>
                {showVerified && (
                  <div style={{ borderTop: '1px solid var(--paper-2, #EAE4D8)' }}>
                    {/* month close: owner closes, managers read, staff render nothing */}
                    <ReceiptsCloseMonth />
                    {/* price movers: owner and managers read, staff render nothing */}
                    <ReceiptsPriceMovers />
                    <form
                      role="search"
                      onSubmit={(e) => {
                        e.preventDefault();
                        data.setVerifiedTerm(String(new FormData(e.currentTarget).get('q') ?? '').trim());
                      }}
                      style={{ display: 'flex', gap: 6, padding: '8px 0' }}
                    >
                      <input
                        name="q"
                        type="search"
                        defaultValue={data.verifiedTerm}
                        aria-label="Search verified papers by vendor or number"
                        placeholder="Vendor or number"
                        style={{ flex: 1, minWidth: 0, minHeight: 44, fontSize: 12, padding: '4px 8px', borderRadius: 6, border: '1px solid var(--line-control, #8F8674)', background: 'var(--paper-0, #FBF8F1)' }}
                      />
                      <button type="submit" className="rc-ink" style={{ minHeight: 44, minWidth: 44, fontSize: 12, fontWeight: 600, border: 'none', background: 'transparent', color: 'var(--seal-deep, #14515C)', cursor: 'pointer' }}>
                        Find
                      </button>
                    </form>
                    {data.verifiedError && (
                      <p role="alert" style={{ fontSize: 12, color: 'var(--ink-1, #211C16)', margin: '4px 0 8px' }}>
                        The verified papers could not be read: {data.verifiedError}. Search again, or clear the search to see the newest.
                      </p>
                    )}
                    {!data.verifiedError && data.verified.length === 0 && (
                      <p style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: '4px 0 8px' }}>
                        No verified paper matches &ldquo;{data.verifiedTerm}&rdquo;.
                      </p>
                    )}
                    {data.verified.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => select(d.id)}
                        aria-pressed={selectedId === d.id}
                        className="rc-row block w-full text-left"
                        style={{
                          padding: '7px 8px',
                          border: 'none',
                          borderBottom: '1px solid var(--paper-2, #EAE4D8)',
                          borderLeft: selectedId === d.id ? '3px solid var(--seal, #1A5E6B)' : '3px solid transparent',
                          background: selectedId === d.id ? 'var(--paper-1, #F3EFE6)' : undefined,
                          cursor: 'pointer',
                          fontFamily: SANS,
                        }}
                      >
                        <span style={{ display: 'block', fontSize: 12, color: 'var(--ink-2, #4F473C)' }}>
                          {typeLabel(d.doc_type)} · {d.doc_number || EM} · {fmtDate(d.doc_date)}
                          {creditsOffered ? <> · {fmtMoney(d.total, d.currency)}</> : null}
                        </span>
                      </button>
                    ))}
                    {data.verifiedHasOlder && (
                      <p style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: '8px 0 4px' }}>
                        Showing the newest {data.verified.length} verified papers; older ones are not listed yet. Search by vendor or number, or use Older papers at the top of this lane.
                      </p>
                    )}
                    {data.olderError && (
                      <p role="alert" style={{ fontSize: 12, color: 'var(--ink-1, #211C16)', margin: '4px 0' }}>
                        Older papers could not be read: {data.olderError}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* the selected document */}
          <section
            aria-label="Document detail"
            data-testid="detail-placeholder"
            ref={detailPane}
            tabIndex={-1}
            onKeyDown={onDetailKey}
            onPointerDownCapture={() => { sealHeld.current = true; }}
            onPointerUpCapture={() => { sealHeld.current = false; }}
            onPointerCancelCapture={() => { sealHeld.current = false; }}
            // With nothing open the section keeps its line, so the grid does not
            // lose it when the lanes beside it land (r105).
            style={selected ? undefined : { minHeight: heldPaneH ?? 41 }}
          >
            {selected ? (
              <>
                <button
                  type="button"
                  onClick={() => select(null)}
                  className="rc-ink mb-3 2xl:hidden"
                  style={{
                    fontFamily: SANS,
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--seal-deep, #14515C)',
                    border: 'none',
                    background: 'transparent',
                    padding: '2px 0',
                    cursor: 'pointer',
                  }}
                >
                  ← All receipts · {data.queueCapped ? GE : ''}{data.queue.length} awaiting review
                </button>
                {/*
                  SKIP PAST THE SHEET (walk-through RECEIPTS-W40, 2026-10-01).
                  Every figure on the sheet is three Tab stops — the figure,
                  "Correct this", "I have checked this" (W30) — so reaching the
                  card's swipe on SYN-TR-0001 took about 94 presses. This link
                  is the first stop of the document, shows itself only when
                  focused, and moves focus to the card's heading. W30 is
                  unchanged. No `#` is written to the address: `?doc=` is the
                  page's state and a fragment would add a history step.
                */}
                <a
                  href="#rc-check"
                  className="rc-skip"
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById('rc-check')?.focus();
                  }}
                >
                  Skip to the review card
                </a>
                <HeldSheet docId={selected.id} still={stillFor === selected.id}>
                  <Suspense
                    fallback={
                      <p style={{ margin: 0, fontFamily: SANS, fontSize: 12.5, color: 'var(--ink-4, #665D50)' }}>
                        Opening the formatted document…
                      </p>
                    }
                  >
                    <CanonicalDocumentPage documentId={selected.id} embedded />
                  </Suspense>
                </HeldSheet>
                <DocView key={selected.id} doc={selected} onSealing={(on) => setStillFor(on ? selected.id : null)} onVerified={(viaKeyboard) => {
                    const next = nextAfter(selected.id);
                    // Lands in the same render as the swap below, so the sheet lets go as the paper leaves.
                    setStillFor(null);
                    if (viaKeyboard && next) focusAfterSeal.current = next;
                    if (!next) {
                      focusAfterLast.current = viaKeyboard;
                      setHeldPaneH(detailPane.current?.offsetHeight || 41);
                      setHeldSealedId(selected.id);
                    }
                    select(next);
                  }}
                />
              </>
            ) : heldPaneH && !selectedId ? (
              <>
                <button
                  type="button"
                  ref={lastBack}
                  onClick={() => {
                    setHeldPaneH(null);
                    select(null);
                  }}
                  className="rc-ink mb-3 2xl:hidden"
                  style={{
                    fontFamily: SANS,
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--seal-deep, #14515C)',
                    border: 'none',
                    background: 'transparent',
                    padding: '2px 0',
                    cursor: 'pointer',
                  }}
                >
                  ← All receipts
                </button>
                <p style={{ fontFamily: SANS, fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}>
                  {(() => {
                    const left = data.queue.filter((d) => d.id !== heldSealedId).length;
                    if (left === 0) return 'That was the last paper waiting for you.';
                    const n = `${data.queueCapped ? 'At least ' : ''}${left}`;
                    return `${n} ${left === 1 && !data.queueCapped ? 'paper is' : 'papers are'} still waiting for you.`;
                  })()}
                </p>
              </>
            ) : selectedId && data.queueKnown && data.cleanKnown && data.verifiedKnown ? (
              /*
               * A LINK THAT OPENS NOTHING SAYS SO (walk-through W19, 2026-10-01).
               * `?doc=` only opens a document this page already holds: the
               * review queue or the verified book. Anything else (another
               * house's document, one still being read, one set aside, one
               * older than the verified window) fell through to "Choose a
               * document", as if no link had been followed. Found in P4 as the
               * Sim manager opening a Sim Meyhouse link from Sim Bistro.
               */
              <div data-testid="doc-not-here" style={{ fontFamily: SANS, fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}>
                <p style={{ margin: '0 0 6px' }}>
                  The link asked for a document that is not in this house&apos;s review queue
                  {data.verifiedCapped ? ' or its latest verified documents' : ' or its verified book'}.
                  It may belong to another house, still be reading, or have been set aside.
                </p>
                <button
                  type="button"
                  onClick={() => select(null)}
                  className="rc-ink"
                  style={{
                    fontFamily: SANS,
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--seal-deep, #14515C)',
                    border: 'none',
                    background: 'transparent',
                    padding: '2px 0',
                    cursor: 'pointer',
                  }}
                >
                  Show the queue
                </button>
              </div>
            ) : (
              <p
                className={selectedId && !data.documentsUnread && !data.noRestaurant ? 'rc-fmt-hold' : undefined}
                style={{ fontFamily: SANS, fontSize: 12.5, color: 'var(--ink-4, #665D50)' }}
              >
                {/* A list it searches never answered, or with no house none was
                    asked: the link can be neither opened nor ruled out, so
                    "Opening…" would never finish (audit of #586, walk-through
                    RECEIPTS-W50c; the no-house case RECEIPTS-W51). */}
                {selectedId
                  ? data.documentsUnread || data.noRestaurant
                    ? 'Could not open the linked document: see the note above.'
                    : 'Opening the linked document…'
                  : 'Choose a document from the queue to see its lines and its order, and to confirm it.'}
              </p>
            )}
          </section>
        </div>
        </>
        )}
      </div>
    </div>
  );
}
