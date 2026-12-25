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

import { ActButton } from '../../../components/mudavym/ActButton';
import { useAct } from '../../../components/mudavym/useAct';
import { Collapse } from '../../../components/mudavym/Collapse';
import { Figure } from '../../../components/mudavym/Figure';
import { useReflow } from '../../../lib/mudavym/pageMotion';
import { invalidateItemReads } from '../../inventory/next/item-queries';
import { Fragment, lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMudavymDesign } from '../../../lib/mudavym/useMudavymDesign';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HoldToApprove } from '@/components/mudavym';
import { PageHead } from '@/components/mudavym/PageHead';
import { SlidingPill } from '@/components/mudavym/SlidingPill';
import { Why } from '@/components/mudavym/Why';
import { claimCurrencyCode } from '../../../services/api/credits';
import {
  documentsApi,
  type DocumentLineMatch,
  type LinePart,
  type ProcurementDocument,
  type ProcurementDocumentLine,
} from '../../../services/api/documents';
import { getOrder } from '../../../services/api/orders';
import { canonicalApi, type CanonicalDocumentResponse } from '../../../services/api/canonical';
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
import { settle } from '../../../lib/mudavym/motion';
import { vendorClause } from '../../../lib/mudavym/vendor';
import {
  EM,
  GE,
  SANS,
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
  useVendorsOwe,
  useWarmReceiptsCredits,
} from './useReceiptsNextData';
import { ReceiptsIntake } from './ReceiptsIntake';
import { ReadAgain, isUnreadPaper, nothingWasRead } from './ReadAgain';
import { lineChecks, paperChecks, withQtyAnswered } from './readerChecks';
import {
  atRiskWords,
  deliveryVerdict,
  differSentence,
  ladderDisagreement,
  ladderSentence,
} from '../../../components/documents/VerdictBlock';
import { BookRow } from '../../../components/documents/BookRow';
import '../../../components/documents/books.css';
import './receipts.css';

/** A clean list this short always shows whole. */
const CLEAN_SHOWN = 3;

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
      <span style={{ fontSize: 14, color: 'var(--ink-4, #665D50)' }}>
        No stated total to test the lines against.
      </span>
    );
  if (doc.ties_out)
    return (
      <span style={{ fontSize: 14, color: 'var(--seal-deep, #14515C)' }}>
        The lines add up to the stated total.
      </span>
    );
  // B4 verify: by how much is the house's money; staff are told only that it
  // does not add up (the gateway withholds the figure from them).
  if (!seesAmounts)
    return (
      <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink-1, #211C16)' }}>
        The total does not match the lines.
      </span>
    );
  return (
    <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink-1, #211C16)' }}>
      The total is off by{' '}
      {doc.tie_out_delta == null ? EM : fmtMoney(Math.abs(doc.tie_out_delta), doc.currency)} from the lines.
    </span>
  );
}

const DELIVERY_FREE = new Set(['statement', 'sales_report']);
const upFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * What the delivery says about this paper, before the confirm. The formatted
 * sheet names each line, but it sits under the seal, and a seal opens the next
 * paper: read top to bottom, the warning would be passed unseen. The tile keeps
 * one height through every answer, so nothing under it moves while it is read.
 */
function DeliveryVerdict({ docType, sheet, failed, onOpen }: { docType: string; sheet: CanonicalDocumentResponse | undefined; failed: boolean; onOpen: () => void }) {
  const v = sheet && !failed ? deliveryVerdict(sheet.canonical) : null;
  const differs = !!v && v.differing.length > 0;
  // Matching lines do not settle a dispute: the tile says it in every state it has read.
  const disputed = !!sheet?.deliveries?.some((d) => d.state === 'disputed');
  // A till report or a statement has no delivery to be compared with.
  if (DELIVERY_FREE.has(docType) && !differs) return null;
  const [title, sub] =
    failed
      ? ['Could not compare with the delivery.', 'Unknown, not clean.']
      : !v || !sheet
        ? ['Comparing with the delivery\u2026', null]
        : differs
          ? [
              differSentence(v.differing.length),
              [
                upFirst(atRiskWords(v, sheet.canonical.layer1.currency.value, !!sheet.amountsWithheld)),
                ...new Set((sheet.deliveries ?? []).map((d) => d.state)),
              ].join(' \u00b7 '),
            ]
          : sheet.deliveries === null
            ? ['Could not read this paper\u2019s delivery.', 'Unknown, not clean.']
            : v.nothingRead
              ? ['Nothing was read from this paper.', disputed ? 'Nothing was compared, and the delivery is disputed.' : 'So nothing was compared.']
              : v.nothingCompared
                ? ['Not compared with a delivery.', disputed ? 'No order or door count to compare against. The delivery is disputed.' : 'No order or door count to compare against.']
                : disputed
                  ? ['The delivery is disputed.', 'No line differs from it.']
                  : ['Nothing differs from the delivery.', null];
  const words = (
    <span className="bk-main">
      <span className="bk-name">{title}</span>
      {sub && <span>{sub}</span>}
    </span>
  );
  if (!v) return <div className="rc-delivery" role={failed ? 'alert' : undefined} data-testid="delivery-verdict">{words}</div>;
  return (
    <button type="button" className="rc-delivery" data-tone={differs || disputed ? 'differs' : undefined} data-testid="delivery-verdict" onClick={onOpen}>
      {words}
      <span className="rc-delivery-go">{differs ? 'See the lines' : 'See the paper'}</span>
    </button>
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
      <p role="status" style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: '8px 0 0' }}>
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
    <p role="status" style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: '8px 0 0' }}>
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
  const [error, setError] = useState<string | null>(null);
  const download = useAct(async () => {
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
      throw e;
    }
  });
  if (allowedQ.data !== true) return null;
  return (
    <>
      <ActButton
        tone="none"
        state={download.state}
        busyLabel="Making the file"
        doneLabel="File made"
        failedLabel=""
        onClick={() => void download.go()}
        aria-label="Export verified papers (CSV)"
        data-testid="verified-csv"
        className="bk-link"
        style={{ minWidth: 44 }}
      >
        Export CSV
      </ActButton>
      <PurchasesByCategoryRow allowed />
      <DepositsHeldRow allowed />
      <BillsForBooksRow rid={rid} />
      {error && (
        <span role="alert" data-testid="verified-csv-error" style={{ flexBasis: '100%', fontSize: 12, color: 'var(--ink-1, #211C16)' }}>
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
        style={{ fontSize: 14, color: 'var(--ink-2, #4F473C)', margin: 0 }}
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
          className="bk-link"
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
      <p style={{ fontSize: 14, color: 'var(--ink-1, #211C16)', margin: 0 }}>
        {filed
          ? `Filed in ${moneyName(filed)}.`
          : `${CURRENCY_NOT_RECORDED} — nothing on this document is priced.`}
      </p>

      {doc.filedAt?.sentence && (
        <p data-testid="filed-at" style={{ fontSize: 12, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}>
          {`${costedAt(doc.filedAt.sentence)}.`}
        </p>
      )}
      {doc.filedAtReason && (
        <p role="alert" style={{ fontSize: 12, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}>
          {doc.filedAtReason}
        </p>
      )}

      {held.map((sentence, i) => (
        <p
          key={i}
          role="alert"
          style={{ fontSize: 12, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}
        >
          {sentence}
        </p>
      ))}

      {moved && (
        <p role="status" style={{ fontSize: 12, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}>
          {moved}
        </p>
      )}
      {error && (
        <p role="alert" style={{ fontSize: 12, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}>
          {error}
        </p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)' }}>
          Change it to{' '}
          <select className="bk-field"
            ref={pickRef}
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
            disabled={!canManage || restate.isPending}
            aria-label="Currency this invoice is denominated in"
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
        <input className="bk-field"
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          disabled={!canManage || restate.isPending}
          placeholder="why (optional)"
          aria-label="Why this invoice's currency is being changed"
          style={{ minWidth: 180 }}
        />
      </div>

      {houseCode && choice && choice !== houseCode && (
        <div className="mt-2 flex flex-wrap items-center gap-2" style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)' }}>
          <label>
            Cost it in {houseCode}: 1 {choice} ={' '}
            <input className="bk-field"
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              disabled={!canManage || restate.isPending}
              aria-label={`How many ${houseCode} one ${choice} is worth`}
              style={{ width: 90 }}
            />{' '}
            {houseCode}
          </label>
          <label>
            on{' '}
            <input className="bk-field"
              type="date"
              value={rateDate}
              onChange={(e) => setRateDate(e.target.value)}
              disabled={!canManage || restate.isPending}
              aria-label="The day that rate is from"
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
        <p style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: '5px 0 0' }}>
          Restating an invoice&rsquo;s currency re-files its money, so it is a manager&rsquo;s or an
          owner&rsquo;s decision.{' '}
          {role
            ? `You are signed in as ${role} at this house.`
            : 'This session could not be shown to hold any role at this house.'}{' '}
          Ask a manager or an owner.
        </p>
      )}
      <Why label="What happens to the figures">
        Without a rate nothing is converted: the vendor&rsquo;s own figures stay as they are and
        only the money they are stated in changes. With a rate you give, each line and charge is
        converted to the cent and the rate and its day are kept. Who changed it, when, and what it
        was before are recorded.
      </Why>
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
          className="bk-link"
          style={{ marginTop: 6 }}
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
  unread = false,
  unsure,
}: {
  value: number | null;
  ariaLabel: string;
  locked: boolean;
  nullable?: boolean;
  /** Refuses a figure the field cannot hold (a pack of 0.5), in place. */
  validate?: (n: number) => boolean;
  onCommit: (next: number | null) => void;
  /** Nobody read this figure: said in the empty field, never drawn as a 0. */
  unread?: boolean;
  /** The id of the reader's doubt about this figure, when it has one. */
  unsure?: string;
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
    <input className="bk-field"
      aria-label={ariaLabel}
      aria-invalid={bad || undefined}
      value={shown}
      placeholder={unread ? 'not read' : EM}
      data-unsure={unsure ? '' : undefined}
      aria-describedby={unsure}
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
      style={{ width: unread ? 88 : 72, textAlign: 'right' }}
    />
  );
}

const PAPER_NOTE: CSSProperties = {
  fontSize: 12,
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
    <ActButton
      tone="none"
      className="bk-btn"
      state={refreshing ? 'busy' : 'idle'}
      busyLabel={refreshing ? 'Fetching a fresh link…' : ''}
      doneLabel=""
      onClick={onRefresh}
    >
      {label}
    </ActButton>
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
            fontSize: 12,
            fontWeight: 600,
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
            style={{ fontSize: 12, fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}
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
            height: 56,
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
      <p role="status" style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: '8px 0 0' }}>
        The goods&rsquo; earlier papers could not be read, so no price was compared with them.
      </p>
    );
  const all = q.data?.lines ?? [];
  // r106/r108: a paper in another money is not compared, and the sheet's verdict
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
    <ul aria-label="Costs that moved" className="rc-says" style={{ margin: '8px 0 0', color: 'var(--ink-1, #211C16)' }}>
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
    <div data-testid="vendor-prices" style={{ minHeight: 16, margin: '8px 0 0', fontSize: 12, color: 'var(--ink-2, #4F473C)' }}>
      {q.isError ? (
        <p role="status" style={{ margin: 0 }}>
          Other vendors&rsquo; prices could not be read, so none were compared.
        </p>
      ) : (
        cheaper.length > 0 && (
          <ul aria-label="Cheaper from another vendor" className="rc-says">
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

function CardPart({
  label,
  sub,
  fold = false,
  children,
}: {
  label: string;
  sub?: string;
  /** Closed until asked for; what is inside is still read, so opening it moves nothing late. */
  fold?: boolean;
  children: ReactNode;
}) {
  if (fold)
    return (
      <details className="rc-part rc-part--fold">
        <summary>
          <h3>{label}</h3>
          {sub && <span className="bk-sub">{sub}</span>}
          <span className="bk-chevron" aria-hidden="true" />
        </summary>
        <div className="rc-part-body">{children}</div>
      </details>
    );
  return (
    <div className="rc-part">
      <h3>{label}</h3>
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
// Measured: 1440 wide -> 32 px header + 53 px a row; 375 -> 191 px a row, no header.
export const LINES_WAIT_ROW_PX = { wide: 53, phone: 191 } as const;
/**
 * A row the reader may split from (r111 g5: an owner or manager on a paper still
 * open to edits) carries one more line under the order line, held whether or not
 * its button has shown yet. On a phone it sits beside the order line, so the row
 * is as tall as a plain one.
 */
export const LINE_ACTION_SLOT_PX = 16;
export const LINES_WAIT_ROW_ACT_PX = { wide: 53, phone: 191 } as const;
export const LINES_WAIT_HEAD_PX = 32;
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
      id="rc-sheet"
      tabIndex={-1}
      role="region"
      aria-label="Formatted document"
      className="rc-sheet rc-fmt-hold"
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
  vendor,
  onVerified,
  onSealing,
  onOpenSheet,
}: {
  doc: ProcurementDocument;
  vendor: string | null;
  onVerified: (viaKeyboard: boolean) => void;
  /** A seal gesture began (true), or it ended without a seal (false). See HeldSheet. */
  onSealing?: (on: boolean) => void;
  /** Go to the formatted sheet, where each differing line is named. */
  onOpenSheet: () => void;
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
  const unreadDoc = isUnreadPaper(shownDoc);
  const unsureOfPaper = paperChecks(shownDoc);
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
  const nothingRead = nothingWasRead(shownDoc, lines?.length, splitOffered);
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
            ? {
                ...cur,
                document:
                  vars.field === 'qty'
                    ? { ...cur.document, extracted: withQtyAnswered(cur.document.extracted, res.line.line_no) }
                    : cur.document,
                lines: cur.lines.map((l) => (l.id === res.line.id ? { ...l, ...res.line } : l)),
              }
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
    // The 0 stored for a quantity nobody read is not where this correction starts from.
    const from = field === 'qty' && lineChecks(shownDoc, line).unreadQty ? null : line[field];
    setOriginals((cur) => (k in cur ? cur : { ...cur, [k]: from }));
    setEditError(null);
    setPending({
      lineId: line.id,
      lineNo: line.line_no,
      field,
      label: EDITABLE_FIELDS.find((f) => f.key === field)?.label ?? field,
      from,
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

  // The lines can add up while the paper's own total does not (charges, tax): then that is what is said.
  const ladderOff = sheetQ.data && !sheetQ.isError && !sheetQ.data.amountsWithheld && shownTieOut.ties_out ? ladderDisagreement(sheetQ.data.canonical) : null;
  const ladder = ladderOff && ladderSentence(ladderOff, sheetQ.data!.canonical.layer1.currency.value);

  const orderUnread = !!orderId && orderQ.data === undefined;

  const appliedByLine = useMemo(() => {
    const m = new Map<string, DocumentLineMatch>();
    for (const a of matchResult?.applied ?? []) m.set(a.documentLineId, a);
    return m;
  }, [matchResult]);

  const orderWord = orderId
    ? orderQ.data
      ? (orderQ.data.orderNumber ?? 'No number')
      : orderQ.isError
        ? 'Could not be read'
        : undefined
    : linkedOrderIds === undefined
      ? detailQ.isError
        ? 'Could not be read'
        : undefined
      : 'None linked';

  return (
    <div className="rc-check" style={{ animation: `rc-settle ${settle.ms}ms ${settle.easing} both` }}>
      {/* This card says only what the sheet beside it does not: check, correct, pair, confirm. */}
      <header className="rc-check-head">
        <div>
          <h2 id="rc-check" tabIndex={-1}>
            Check and correct
          </h2>
          {vendor && <p className="rc-who">{vendor}</p>}
        </div>
        {/* The document's own page exists only where its gate is on (ADR 0104 D12). */}
        {canonicalOn && (
          <Link to={`/documents/${doc.id}`} className="bk-link">
            Open on its own page
          </Link>
        )}
      </header>

      <ReadAgain documentId={doc.id} unread={unreadDoc} />
      <DeliveryVerdict docType={doc.doc_type} sheet={sheetQ.data} failed={sheetQ.isError} onOpen={onOpenSheet} />
      <div className="rc-verdict">
        {/* A paper nobody read neither adds up nor was read "with difficulty". */}
        {!unreadDoc && <p style={{ margin: 0 }}>
          {ladder ? (
            <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink-1, #211C16)' }}>{ladder}</span>
          ) : (
            <TieOutLine doc={shownTieOut} seesAmounts={canSeeCreditLedger(activeRole, user?.role)} />
          )}
        </p>}
        {/*
          HOW GOOD THE READING IS, in words and only where it changes what a
          person does (ADR 0104 D4: never a number). An unrecorded confidence
          is not a low one, and not a high one either; an ordinary one says
          nothing.
        */}
        {!unreadDoc && readCertainty !== 'ordinary' && (
          <p className="bk-sub" style={{ margin: 0 }}>
            {readCertainty === 'unrecorded'
              ? 'The reader recorded no confidence for this document.'
              : 'The reader read this with difficulty. Check the figures against the paper.'}
          </p>
        )}
        {unsureOfPaper.length > 0 && (
          <Why label={`${unsureOfPaper.length} to check`}>
            {unsureOfPaper.map((w) => (
              <p key={w}>{sentence(w)}</p>
            ))}
          </Why>
        )}
        <HeldCostNote docId={doc.id} />
      </div>

      <CardPart label="Lines">
        <div>
          {/* the lines — editable in place while the document awaits review */}
          {detailQ.isError ? (
            /*
              A failed detail fetch used to fall into the same branch as an
              answered-but-empty one and render "No lines were extracted" — a
              dead endpoint reported as a blank invoice. It is now said in words.
            */
            <div role="alert">
              <p style={{ fontSize: 14, color: 'var(--ink-1, #211C16)', margin: 0 }}>
                {sentence(serverMessage(detailQ.error, 'This document could not be read.'))} Its lines
                are unknown, not empty. Nothing here is claimed.
              </p>
              <button
                type="button"
                onClick={() => void detailQ.refetch()}
                className="bk-btn"
                style={{ marginTop: 6 }}
              >
                Try again
              </button>
            </div>
          ) : lines === undefined ? (
            <LinesWait count={doc.line_count} actions={editable && splitOffered} />
          ) : lines.length === 0 ? (
            <p style={{ fontSize: 14, color: 'var(--ink-2, #4F473C)' }}>
              {nothingRead
                ? 'Nothing was read from this paper, so there is nothing to confirm yet.'
                : 'No lines were extracted from this document.'}
            </p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              {/* Roles spelled out: on a phone the rows become blocks (W35, the
                  `.rc-lines` rules above), and a table whose display changes
                  loses its implicit roles in some screen readers. */}
              <table className="rc-lines" role="table">
                <thead role="rowgroup">
                  <tr role="row">
                    <th role="columnheader" >Line</th>
                    <th role="columnheader" >Qty</th>
                    <th role="columnheader" >Per</th>
                    <th role="columnheader" >Unit</th>
                    <th role="columnheader" >Total</th>
                    <th role="columnheader" >Order line</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {lines.map((l) => {
                    const parts = partsByLine.get(l.line_no) ?? [];
                    const checks = lineChecks(shownDoc, l);
                    const whyId = `rc-why-${l.id}`;
                    return (
                    <Fragment key={l.id}>
                    <tr role="row">
                      <td role="cell" data-cell="line" >
                        {l.description || EM}
                        {l.vintage && !nameCarriesYear(l.description, l.vintage) ? ` · ${l.vintage}` : ''}
                        {checks.whys.length > 0 && (
                          <div id={whyId}>
                            <Why label={checks.whys.length === 1 ? 'Reader unsure' : `Reader unsure of ${checks.whys.length} things`}>
                              {checks.whys.map((w) => (
                                <p key={w}>{sentence(w)}</p>
                              ))}
                            </Why>
                          </div>
                        )}
                      </td>
                      {EDITABLE_FIELDS.map((f) => {
                        // A bottle line has no pack to say: an empty cell, not an input.
                        if (f.key === 'pack_size' && !takesPackSize(l.uom)) {
                          return <td key={f.key} role="cell" data-cell={f.key} />;
                        }
                        const k = `${l.id}:${f.key}`;
                        const was = k in originals ? originals[k] : undefined;
                        const unread = f.key === 'qty' && checks.unreadQty;
                        const shown = unread ? null : l[f.key];
                        const changed = was !== undefined && was !== shown;
                        return (
                          <td key={f.key} role="cell" data-cell={f.key} data-label={f.head}>
                            <EditCell
                              value={shown}
                              unread={unread}
                              unsure={checks.columns.has(f.key) && checks.whys.length > 0 ? whyId : undefined}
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
                                style={{ marginLeft: 4, fontSize: 12, color: 'var(--ink-4, #665D50)' }}
                              >
                                {qtyUnitWord(l.uom, shown)}
                              </span>
                            )}
                            {f.key === 'unit_price' && l.price_base_qty != null && l.price_base_qty !== 1 && (
                              <div
                                data-testid="line-price-base"
                                style={{ fontSize: 12, color: 'var(--ink-4, #665D50)', marginTop: 2 }}
                              >
                                per {l.price_base_qty} {unitWord(l.price_base_uom ?? l.uom, l.price_base_qty)}
                              </div>
                            )}
                            {changed && (
                              <div style={{ fontSize: 12, color: 'var(--ink-4, #665D50)', marginTop: 2 }}>
                                <span>
                                  {was == null && f.key === 'qty' ? 'the reader could not read it' : <>extracted {was == null ? EM : f.key === 'qty' || f.key === 'pack_size' ? was : fmtMoney(was, shownDoc.currency)}</>}
                                </span>{' '}
                                {!(was == null && f.key === 'qty') && <button className="bk-link"
                                  type="button"
                                  onClick={() => commitEdit(l, f.key, f.patch, was)}
                                  disabled={edit.isPending}
                                  aria-label={`Undo ${f.label.toLowerCase()} on line ${l.line_no}`}
                                >
                                  undo
                                </button>}
                              </div>
                            )}
                          </td>
                        );
                      })}
                      <td role="cell" data-cell="order" data-label="Order line">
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
                          <div style={{ marginBlock: 4 }}>
                            <ActButton
                              tone="none"
                              state={link.isPending && link.variables?.lineId === l.id ? 'busy' : 'idle'}
                              doneLabel=""
                              onClick={() => link.mutate({ lineId: l.id, orderLineId: null })}
                              disabled={link.isPending && link.variables?.lineId !== l.id}
                              /* Its own line and its own name (W37): it ran on as
                                 "…of the matchUnlink", and every row's said only
                                 "Unlink" to a screen reader. */
                              aria-label={`Unlink line ${l.line_no} from the order`}
                              className="bk-link"
                            >
                              Unlink
                            </ActButton>
                          </div>
                        )}
                        {/* The split's line is held on every row the reader may split from,
                            whether or not the button shows yet: it waits on the parts read,
                            which can land after the lines, and on the line's own shape. A
                            button arriving late would push the seal and the money down under
                            the reader; LinesWait holds the same room (LINES_WAIT_ROW_ACT_PX). */}
                        {editable && splitOffered && (
                          <div data-testid="line-split-slot" className="rc-split-slot" style={{ '--rc-slot': `${LINE_ACTION_SLOT_PX}px` } as CSSProperties}>
                            {partsQ.isSuccess && parts.length === 0 && splitting !== l.id && splittable(l) && (
                              <button
                                type="button"
                                onClick={() => setSplitting(l.id)}
                                aria-label={`Split line ${l.line_no} into goods`}
                                className="bk-link"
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
            <p role="alert" style={{ fontSize: 12, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}>
              {sentence(serverMessage(partsQ.error, "This paper's splits could not be read"))} A mixed line may show as
              one good until they are, and no line can be split.
            </p>
          )}
          {!editable && (
            <p style={{ fontSize: 12, color: 'var(--ink-4, #665D50)', margin: '6px 0 0' }}>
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
              <p style={{ fontSize: 14, color: 'var(--ink-1, #211C16)', margin: 0 }}>
                Line {pending.lineNo} · {pending.label}:{' '}
                <span>
                  {pending.from == null ? (pending.field === 'qty' ? 'not read' : EM) : pending.from}
                </span>{' '}
                &rarr;{' '}
                <span style={{ fontWeight: 600 }}>
                  {pending.to == null ? EM : pending.to}
                </span>
              </p>
              <p style={{ fontSize: 12, color: 'var(--ink-4, #665D50)', margin: '2px 0 8px' }}>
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
                  className="bk-link"
                >
                  Discard this correction
                </button>
              </div>
            </div>
          )}
          {collision && (
            <p role="alert" style={{ fontSize: 12, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}>
              {collision}
            </p>
          )}
          {editError && (
            <p role="alert" style={{ fontSize: 12, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}>
              {editError}
            </p>
          )}
        </div>
      </CardPart>
      <CardPart label="Order" sub={orderWord} fold>
        {orderId ? (
          orderQ.data ? (
            <p style={{ fontSize: 14, color: 'var(--ink-2, #4F473C)', margin: '4px 0 0' }}>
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
            <p style={{ fontSize: 14, color: 'var(--ink-2, #4F473C)', margin: '4px 0 0' }}>
              The linked order could not be read — the pairing is unverified, not wrong.
            </p>
          ) : (
            <p className="rc-order-wait" style={{ fontSize: 14, color: 'var(--ink-4, #665D50)', margin: '4px 0 0' }}>
              Reading the linked order…
            </p>
          )
        ) : linkedOrderIds === undefined ? (
          <p className="rc-order-wait" style={{ fontSize: 14, color: 'var(--ink-4, #665D50)', margin: '4px 0 0' }}>
            {detailQ.isError
              ? 'Whether an order is linked could not be read.'
              : 'Reading which order this pairs with…'}
          </p>
        ) : (
          <p style={{ fontSize: 14, color: 'var(--ink-2, #4F473C)', margin: '4px 0 0' }}>
            No order is linked to this document, so its lines have nothing to be checked against.
          </p>
        )}
        {/* the pairing check — the matcher WRITES its certain half, so say so */}
        <div className="mt-2 flex flex-wrap items-start gap-3">
          <ActButton
            tone="none"
            className="bk-btn"
            state={runMatch.isPending ? 'busy' : runMatch.isError ? 'failed' : 'idle'}
            busyLabel={runMatch.isPending ? 'Checking the pairing…' : ''}
            doneLabel=""
            failedLabel=""
            onClick={() => runMatch.mutate()}
            disabled={!orderId}
          >
            Check line pairing
          </ActButton>
          {linkedOrderIds?.length === 0 && (
            <span style={{ fontSize: 12, color: 'var(--ink-4, #665D50)', alignSelf: 'center' }}>
              needs a linked order first
            </span>
          )}
          {/* W18-B: disabled while the link is unread, so it says why too */}
          {linkedOrderIds === undefined && (
            <span style={{ fontSize: 12, color: 'var(--ink-4, #665D50)', alignSelf: 'center' }}>
              {detailQ.isError ? 'needs the order link, which could not be read' : 'waits for the order link'}
            </span>
          )}
          {runMatch.isError && (
            <span role="alert" style={{ fontSize: 12, color: 'var(--ink-1, #211C16)', flexBasis: '100%' }}>
              {serverMessage(runMatch.error, 'The pairing check did not run.')}
            </span>
          )}
          {matchResult && (
            <div style={{ flexBasis: '100%', fontSize: 14 }}>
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
                  <ActButton className="bk-btn"
                    tone="none"
                    state={link.isPending && link.variables?.lineId === s.documentLineId ? 'busy' : 'idle'}
                    doneLabel=""
                    onClick={() => link.mutate({ lineId: s.documentLineId, orderLineId: s.orderLineId })}
                    disabled={link.isPending && link.variables?.lineId !== s.documentLineId}
                  >
                    Confirm pairing
                  </ActButton>
                </div>
              ))}
            </div>
          )}
        </div>
      </CardPart>

      <CardPart label="Money">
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

      {/* the ceremony — verify asserts the transcription, nothing more. A till
          report is not a bill and is never verified (r114 N-4): the server
          refuses it in words, so the handle is not offered. */}
      {/* Nor is it offered on a paper nothing was read from: there is no transcription to vouch for. */}
      {editable && !nothingRead && doc.doc_type !== 'sales_report' && (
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
            {/* Its line stays held once it leaves, or the formatted copy under the card would jump up. */}
            <div style={{ minHeight: 28 }}>
            {lines === undefined && (
              <p
                data-testid="confirm-waits"
                style={{ textAlign: 'center', fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: '8px 0 0' }}
              >
                {detailQ.isError
                  ? 'Confirm waits for the lines. They could not be read, so there is nothing yet to check against the paper.'
                  : 'Confirm opens once the lines are read.'}
              </p>
            )}
            </div>
            {verify.isError && (
              <p role="alert" style={{ textAlign: 'center', fontSize: 12, color: 'var(--ink-1, #211C16)', margin: '6px 0 0' }}>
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
  const owedQ = useVendorsOwe(creditsOffered && searchParams.get('tab') !== 'credits');
  const chooseRef = useRef<(() => void) | null>(null);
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
  // While papers need a look, a long clean list is one row that opens. It opens by itself for a paper of its own.
  const [showClean, setShowClean] = useState<boolean | null>(null);
  const cleanFolds = data.queue.length > 0 && data.clean.length > CLEAN_SHOWN;
  const cleanOpen = !cleanFolds || (showClean ?? data.clean.some((d) => d.id === selectedId));
  const listedRows = cleanOpen ? reviewRows : data.queue;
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
  const rovingRowId = listedRows.some((d) => d.id === rovingId)
    ? rovingId
    : listedRows.some((d) => d.id === selectedId)
      ? selectedId
      : (listedRows[0]?.id ?? null);
  // A seal being held (pointer down on the detail) must not have the paper
  // swapped under it by a stray key.
  const sealHeld = useRef(false);
  const onReviewKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'j' && e.key !== 'k') return;
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || sealHeld.current) return;
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, select, [contenteditable="true"]')) return;
    const from = listedRows.findIndex((d) => d.id === rovingRowId);
    const to = listedRows[from + (e.key === 'j' ? 1 : -1)];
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

  const seesMoney = creditsOffered;
  const paperRow = (d: ProcurementDocument, lane: 'review' | 'verified') => {
    const vendor = vendorOf(d);
    const number = d.doc_type === 'invoice' && d.doc_number ? d.doc_number : `${typeLabel(d.doc_type)} · ${d.doc_number || EM}`;
    const unread = isUnreadPaper(d);
    const row = (
      <button
        type="button"
        {...(lane === 'review' ? { 'data-rc-id': d.id, tabIndex: rovingRowId === d.id ? 0 : -1, onFocus: () => setRovingId(d.id) } : {})}
        onClick={() => select(d.id)}
        aria-pressed={selectedId === d.id}
        className="bk-row"
      >
        <span className="bk-main">
          {/* Who sent it comes first (W8): six invoices from one day read alike until the vendor is named. */}
          <span className="bk-name" title={vendor ?? undefined}>{vendor ?? (d.doc_number ? number : 'Sender not read')}</span>
          {/* "Not read" beside it already says there is no date. */}
          <span className="bk-sub">
            {[vendor ? number : d.doc_number ? null : typeLabel(d.doc_type), d.doc_date ? fmtDate(d.doc_date) : unread ? null : 'No date read']
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <span className="bk-end">
          {/* A paper's total is the house's money; staff see the row without it. */}
          {seesMoney && d.total != null && <span className="bk-sum">{fmtMoney(d.total, d.currency)}</span>}
          {lane === 'review' && (
            <span className="bk-chip" data-tone={d.ties_out === null || unread ? undefined : d.ties_out ? 'ok' : 'wrong'}>
              {unread ? 'Not read' : d.ties_out === null ? 'No stated total' : d.ties_out ? 'Adds up' : 'Does not add up'}
            </span>
          )}
        </span>
      </button>
    );
    // Beside the row, not in it: a button cannot hold a button.
    return (
      <div key={d.id} data-key={d.id} className="rc-paper">
        {row}
        <ReadAgain documentId={d.id} name={d.filename ?? 'this paper'} unread={unread} />
      </div>
    );
  };

  const status = (
    <span
      title={
        data.queueCapped || data.verifiedCapped
          ? `Mudavym lists at most ${RECEIPTS_SERVER_WINDOWS.QUEUE_ITEMS} documents at a time, so a count marked ${GE} is a floor.`
          : undefined
      }
    >
      {/* A window is not a total: at the cap a count is a floor and carries the ≥ (ADR 0051
          clause 2). A failed read is not a read in progress (W26, W52). */}
      {data.queueKnown
        ? `${data.queueCapped ? GE : ''}${data.queue.length} to check`
        : data.noRestaurant || data.failures.some((f) => f.startsWith('the review queue'))
          ? 'Queue not read'
          : 'Reading the queue…'}
      {data.cleanKnown && data.clean.length > 0 && (
        <span className="rc-status-clean">{` · ${data.cleanCapped ? GE : ''}${data.clean.length} read cleanly`}</span>
      )}
      {' · '}
      {data.verifiedCount !== null
        ? `${data.verifiedCapped ? GE : ''}${data.verifiedCount} verified`
        : data.noRestaurant || data.failures.some((f) => f.startsWith('the verified book'))
          ? 'verified not read'
          : EM}
    </span>
  );
  const tabs = creditsOffered && (
    <div
      onPointerOver={(e) => (e.target as HTMLElement).closest('[data-value="credits"]') && warmCredits()}
      onFocus={(e) => (e.target as HTMLElement).closest('[data-value="credits"]') && warmCredits()}
      onTouchStart={(e) => (e.target as HTMLElement).closest('[data-value="credits"]') && warmCredits()}
      className="rc-tabs"
    >
      <SlidingPill
        role="tablist"
        ariaLabel="Receipts or credits"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'receipts', label: 'Receipts' },
          { value: 'credits', label: 'Credits' },
        ]}
      />
    </div>
  );
  /** Nothing has ever been filed here: one thing to do, said once. */
  const firstPaper =
    !data.isError && !data.noRestaurant && !data.lanesSettling && allLanesKnown && data.deliveriesKnown &&
    data.queue.length + data.clean.length + data.verified.length === 0 && data.verifiedTerm === '';
  const caughtUp = data.queueKnown && data.queue.length === 0 && !data.isError && !data.noRestaurant;
  const listHidden = opening || !!heldPaneH;
  // Kept off while the list is hidden, so its rows are still known by where the reader last saw them.
  const queueRows = useReflow<HTMLDivElement>(`${listHidden}:${data.queue.map((d) => d.id).join()}`);
  // An older gateway sends no split by money: the claims are still said, without a sum nobody converted.
  const owedUnsplit = !!owedQ.data && !owedQ.data.byCurrency && owedQ.data.openClaims > 0;
  const owed = owedQ.data ? Object.entries(owedQ.data.byCurrency ?? {}).filter(([, f]) => f.outstanding > 0) : [];

  return (
    <div className="mudavym min-h-screen" style={{ background: 'var(--paper-0, #FAF7F1)', color: 'var(--ink-1, #211C16)', fontFamily: SANS }}>
      <style>{`
        @keyframes rc-settle { from { transform: translateY(-4px); opacity: 0 } to { transform: none; opacity: 1 } }
        @media (prefers-reduced-motion: reduce) { [style*="rc-settle"] { animation: none !important } }
        /* The lines' room, static in every mode (see LinesWait). */
        .rc-lines-wait { position: relative }
        .rc-lines-wait-head { height: ${LINES_WAIT_HEAD_PX}px }
        .rc-lines-wait-row { height: ${LINES_WAIT_ROW_PX.wide}px; background: var(--paper-2, #EAE4D8); box-shadow: inset 0 1px 0 var(--paper-0, #FAF7F1) }
        .rc-lines-wait-row.rc-lines-wait-act { height: ${LINES_WAIT_ROW_ACT_PX.wide}px }
        /* Room for the formatted copy before its chunk and reads land (CLS). */
        .rc-fmt-hold { min-height: 566px }
        @media screen and (min-width: 640px) { .rc-fmt-hold { min-height: 674px } }
        @media screen and (max-width: 767px) {
          .rc-order-wait { min-height: 40px }
          .rc-lines-wait-head { display: none }
          .rc-lines-wait-row { height: ${LINES_WAIT_ROW_PX.phone}px }
          .rc-lines-wait-row.rc-lines-wait-act { height: ${LINES_WAIT_ROW_ACT_PX.phone}px }
        }
      `}</style>
      <div className={opening ? 'rc-page rc-page--open' : 'rc-page'}>
        {tab === 'credits' ? (
          <PageHead title="Credits">{tabs}</PageHead>
        ) : (
          <ReceiptsIntake
            rid={rid}
            onOpen={(id) => select(id)}
            head={({ action, more, choose }) => {
              chooseRef.current = choose;
              return <PageHead title="Receipts" status={listHidden ? undefined : status} action={action} more={more}>{tabs}</PageHead>;
            }}
          />
        )}
        {tab === 'receipts' && !rid && <PageHead title="Receipts" status={status}>{tabs}</PageHead>}

        {askedForCredits && !creditsOffered && (
          <p role="status" className="rc-note">
            The credit ledger is kept for the owner and managers of this house. The receipts are below.
          </p>
        )}

        {tab === 'credits' ? (
          <Suspense fallback={<p className="rc-quiet">Opening the credit ledger…</p>}>
            <ReceiptsCredits />
          </Suspense>
        ) : (
        <>
        {data.noRestaurant && (
          <div role="alert" className="rc-note">
            No restaurant is selected, so no papers were asked for. This is not an empty queue.
          </div>
        )}

        {data.isError && (
          <div role="alert" className="rc-note">
            <span style={{ flex: '1 1 320px' }}>
              {/* Per read once the queue is in (W49): one that answered before is "the last
                  answer"; one that never answered has none, so nothing about it is claimed. */}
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
            <button type="button" className="bk-btn" onClick={data.refetch}>
              Try again
            </button>
          </div>
        )}

        <div className="rc-grid" data-open={listHidden || undefined}>
          <section aria-label="Papers to check" className="rc-lanes">
            {firstPaper ? (
              <div className="rc-first" data-testid="first-paper">
                <h2>Add your first paper</h2>
                <p>
                  Take a photo of a delivery note or an invoice, or drop a PDF, a spreadsheet or an e-invoice file here. Mudavym reads
                  the lines and tells you if they do not add up.
                </p>
                <button type="button" className="bk-btn" onClick={() => chooseRef.current?.()}>
                  Choose a paper
                </button>
              </div>
            ) : caughtUp ? (
              <div
                data-testid={data.lanesSettling ? 'lane-slot-queue' : undefined}
                // The empty queue keeps its outline's height until the last read lands (r104 g5).
                style={{ minHeight: data.lanesSettling ? Math.max(192, (remembered?.queue ?? 0) * 56) : undefined }}
              >
                {/* Not "caught up" while clean papers wait, nor before every read has landed: an
                    unread lane is not an empty one (W44, W48, W50b). */}
                <p className="rc-quiet">
                  {data.lanesSettling || !data.cleanKnown
                    ? 'Reading…'
                    : data.clean.length > 0
                      ? 'Nothing needs a look.'
                      : !data.deliveriesKnown
                        ? 'Reading…'
                        : 'Nothing to check. Every paper is confirmed.'}
                </p>
              </div>
            ) : (
              <div>
                <h2 className="bk-head">
                  To check {data.queueKnown && (
                    <span className="bk-count">
                      <Figure value={data.queue.length} format={(n) => `${data.queueCapped ? GE : ''}${n}`} />
                    </span>
                  )}
                </h2>
                <div className="bk-list" ref={listHidden ? undefined : queueRows} onKeyDown={onReviewKey}>
                  {data.queue.map((d) => paperRow(d, 'review'))}
                  {data.queueReading && <LaneOutline rows={remembered?.queue || 3} slot="queue" />}
                </div>
              </div>
            )}

            {/* A lane whose read is on the way holds its place, so the one under it does not move. */}
            {(data.cleanReading || (data.lanesSettling && data.cleanKnown && data.clean.length === 0)) && (
              <LaneOutline rows={remembered?.clean || 1} heading slot="clean" />
            )}

            {/* Read cleanly and not yet confirmed (W44): listed so every paper reaches a person. */}
            {data.cleanKnown && data.clean.length > 0 && (
              <div>
                {cleanFolds ? (
                  <h2 className="rc-foldhead">
                    <button type="button" className="bk-row" aria-expanded={cleanOpen} onClick={() => setShowClean(!cleanOpen)}>
                      <span className="bk-head">
                        Read cleanly, confirm when ready <span className="bk-count"><Figure value={data.clean.length} format={(n) => `${data.cleanCapped ? GE : ''}${n}`} /></span>
                      </span>
                      <span className="bk-chevron" aria-hidden="true" />
                    </button>
                  </h2>
                ) : (
                  <h2 className="bk-head">
                    Read cleanly, confirm when ready <span className="bk-count"><Figure value={data.clean.length} format={(n) => `${data.cleanCapped ? GE : ''}${n}`} /></span>
                  </h2>
                )}
                <Collapse open={cleanOpen} unmountWhenClosed>
                  <div className="bk-list" onKeyDown={onReviewKey}>
                    {data.clean.map((d) => paperRow(d, 'review'))}
                  </div>
                </Collapse>
              </div>
            )}

            {(data.verifiedReading || (data.lanesSettling && data.verifiedKnown && data.verified.length === 0)) && (
              <LaneOutline rows={0} heading slot="verified" />
            )}

            {(data.verifiedTerm !== '' || (data.verifiedKnown && data.verified.length > 0)) && (
              <div data-testid="verified-lane" className="rc-side">
                <section aria-label="Verified papers">
                  <BookRow
                    name="Verified"
                    sub="Every confirmed paper, the month close and the files for your accountant"
                    figure={`${data.verifiedCapped ? GE : ''}${data.verified.length}`}
                    open={showVerified}
                    onToggle={() => setShowVerified((v) => !v)}
                  >
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 24px' }}>
                      <VerifiedCsvLink />
                      {data.verifiedHasOlder && (
                        <ActButton
                          tone="none"
                          className="bk-link"
                          state={data.olderBusy ? 'busy' : data.olderError ? 'failed' : 'idle'}
                          busyLabel={data.olderBusy ? 'Reading older papers' : ''}
                          doneLabel=""
                          failedLabel=""
                          onClick={data.loadOlderVerified}
                          data-testid="older-papers"
                        >
                          Older papers
                        </ActButton>
                      )}
                    </div>
                    {/* The owner closes the month and managers read it; staff render nothing. */}
                    <ReceiptsCloseMonth />
                    <ReceiptsPriceMovers />
                    <form
                      role="search"
                      onSubmit={(e) => {
                        e.preventDefault();
                        data.setVerifiedTerm(String(new FormData(e.currentTarget).get('q') ?? '').trim());
                      }}
                      style={{ display: 'flex', gap: 8, padding: '16px 0 8px' }}
                    >
                      <input
                        name="q"
                        type="search"
                        className="bk-field"
                        defaultValue={data.verifiedTerm}
                        aria-label="Search verified papers by vendor or number"
                        placeholder="Vendor or number"
                        style={{ flex: 1, minWidth: 0 }}
                      />
                      <button type="submit" className="bk-btn">
                        Find
                      </button>
                    </form>
                    {data.verifiedError && (
                      <p role="alert">
                        The verified papers could not be read: {data.verifiedError}. Search again, or clear the search to see the newest.
                      </p>
                    )}
                    {!data.verifiedError && data.verified.length === 0 && (
                      <p>No verified paper matches &ldquo;{data.verifiedTerm}&rdquo;.</p>
                    )}
                    <div className="bk-list">{data.verified.map((d) => paperRow(d, 'verified'))}</div>
                    {data.verifiedHasOlder && (
                      <p>
                        Showing the newest {data.verified.length} verified papers; older ones are not listed yet. Search by vendor or number, or use Older papers.
                      </p>
                    )}
                    {data.olderError && <p role="alert">Older papers could not be read: {data.olderError}</p>}
                  </BookRow>
                </section>
              </div>
            )}
          </section>

          {!listHidden && !data.noRestaurant && (
            <aside aria-label="Around the papers" className="rc-side" data-wait={data.queueReading || undefined}>
              {seesMoney && (owedQ.isError || owed.length > 0 || owedUnsplit) && (
                <section aria-label="Vendors owe you" data-testid="vendors-owe">
                  {owedQ.isError ? (
                    <BookRow name="Vendors owe you" figure="Could not be read" tone="wrong" />
                  ) : (
                    <button type="button" className="bk-row" onClick={() => setTab('credits')} onPointerEnter={warmCredits} onFocus={warmCredits}>
                      <span className="bk-main">
                        <span className="bk-name">Vendors owe you</span>
                        <span className="bk-sub">{owedQ.data?.openClaims} open {owedQ.data?.openClaims === 1 ? 'claim' : 'claims'}</span>
                      </span>
                      <span className="bk-end">
                        {/* Each money on its own: nothing converts them, so nothing adds them. */}
                        {owed.map(([code, f]) => (
                          <span key={code} className="bk-sum">{owedQ.data?.capped !== false ? GE : ''}{fmtMoney(f.outstanding, claimCurrencyCode(code))}</span>
                        ))}
                      </span>
                    </button>
                  )}
                </section>
              )}
              <DoorWorklist
                items={data.deliveriesWithoutPaper}
                failed={data.deliveriesError}
                noRestaurant={data.noRestaurant}
                canWrite={creditsOffered}
                onChanged={data.refetch}
              />
              {seesMoney && <ReceiptsCoverage onOpen={select} />}
              {seesMoney && <ReceiptsUnderCost />}
            </aside>
          )}

          <section
            aria-label="Document detail"
            data-testid="detail-placeholder"
            ref={detailPane}
            tabIndex={-1}
            hidden={!selectedId && !heldPaneH}
            onKeyDown={onDetailKey}
            onPointerDownCapture={() => { sealHeld.current = true; }}
            onPointerUpCapture={() => { sealHeld.current = false; }}
            onPointerCancelCapture={() => { sealHeld.current = false; }}
            style={selected ? undefined : { minHeight: heldPaneH ?? 41 }}
          >
            {selected ? (
              <>
                <button type="button" data-rc-back="" onClick={() => select(null)} className="bk-link rc-back" style={{ marginBottom: 12 }}>
                  ← All receipts · {data.queueCapped ? GE : ''}{data.queue.length} to check
                </button>
                <div className="rc-doc">
                  <DocView key={selected.id} doc={selected} vendor={vendorOf(selected)} onSealing={(on) => setStillFor(on ? selected.id : null)} onOpenSheet={() => { const s = document.getElementById('rc-sheet'); s?.focus({ preventScroll: true }); s?.scrollIntoView?.({ block: 'start' }); }} onVerified={(viaKeyboard) => {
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
                  <HeldSheet docId={selected.id} still={stillFor === selected.id}>
                    <Suspense fallback={<p className="rc-quiet">Opening the formatted document…</p>}>
                      <CanonicalDocumentPage documentId={selected.id} embedded />
                    </Suspense>
                  </HeldSheet>
                </div>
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
                  className="bk-link rc-back"
                  style={{ marginBottom: 12 }}
                >
                  ← All receipts
                </button>
                <p className="rc-quiet">
                  {(() => {
                    const left = data.queue.filter((d) => d.id !== heldSealedId).length;
                    if (left === 0) return 'That was the last paper waiting for you.';
                    const n = `${data.queueCapped ? 'At least ' : ''}${left}`;
                    return `${n} ${left === 1 && !data.queueCapped ? 'paper is' : 'papers are'} still waiting for you.`;
                  })()}
                </p>
              </>
            ) : selectedId && data.queueKnown && data.cleanKnown && data.verifiedKnown ? (
              /* A link that opens nothing says so (W19), never "choose a document". */
              <div data-testid="doc-not-here" className="rc-note">
                <p style={{ margin: 0, flex: '1 1 320px' }}>
                  The link asked for a document that is not in this house&apos;s review queue
                  {data.verifiedCapped ? ' or its latest verified documents' : ' or its verified book'}.
                  It may belong to another house, still be reading, or have been set aside.
                </p>
                <button type="button" onClick={() => select(null)} className="bk-btn">
                  Show the queue
                </button>
              </div>
            ) : selectedId ? (
              <p className={!data.documentsUnread && !data.noRestaurant ? 'rc-quiet rc-fmt-hold' : 'rc-quiet'}>
                {/* A list it searches never answered: the link can be neither opened nor ruled out (W50c, W51). */}
                {data.documentsUnread || data.noRestaurant
                  ? 'Could not open the linked document: see the note above.'
                  : 'Opening the linked document…'}
              </p>
            ) : null}
          </section>
        </div>
        </>
        )}
      </div>
    </div>
  );
}
