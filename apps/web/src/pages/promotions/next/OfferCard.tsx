/**
 * One offer. The best one is drawn large, with its worth and its acts; every
 * other is a row that opens the sheet. ADR 0165 rule 4 decides which is which
 * (`rankOffers`).
 *
 * The percentage is always the verdict against the lowest OTHER vendor
 * (`grade.wines[].deltaPct`), never the vendor's own percentage off its own
 * price; that one is printed as "Their claim". A bundle's figure is its
 * rolled-up total, or "worth withheld" with the reason: never its best bottle.
 */

import { useRef, useState, type ReactNode } from 'react';
import { ActButton, Popover } from '../../../components/mudavym';
import {
  bundleWorthReason,
  claimSentence,
  comparisonFooting,
  conditionsOf,
  discountOf,
  fmtEstimateFigure,
  fmtPrice,
  fmtSignedPercent,
  gainOf,
  isBundleOffer,
  leadWineOf,
  offerStateWord,
  rankWorthOf,
  verdictTone,
  verdictWord,
  worthReasonFor,
  type OfferDto,
  type OfferTier,
  type WineGrade,
} from './promotions-format';

/** Founder, 2026-09-26, round 6: a bundle shows its first five bottles, then "n more"; the sheet shows all. */
export const TRAY_BOTTLES_SHOWN = 5;

/** Counted stock below par: the one shelf fact that changes whether to buy now. */
function LowTag({ offer }: { offer: OfferDto }) {
  const low = offer.scope?.runningLow[0];
  if (!low) return null;
  return (
    <span className="pn-low" title={`${low.wine}: ${low.stockLive} of ${low.thresholdMin} par, counted ${low.countedAt.slice(0, 10)}`}>
      running low, {low.stockLive} left
    </span>
  );
}

function CodeChip({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="pn-code">
      code <b>{code}</b>
      <button
        type="button"
        className="pn-code__copy"
        aria-label={`Copy code ${code}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            // Clipboard denied — the code is already printed in the chip, so
            // nothing is lost, only the one-click convenience.
          }
        }}
      >
        {copied ? 'copied' : 'copy'}
      </button>
    </span>
  );
}

/** One bottle's figure inside a tray: its verdict, then its own worth when it has one. */
function bottleFigure(w: WineGrade): string {
  const parts: string[] = [];
  if (w.deltaPct != null) parts.push(fmtSignedPercent(w.deltaPct));
  if (w.worth) parts.push(`about ${fmtEstimateFigure(w.worth.amount, w.worth.currency)}`);
  return parts.length > 0 ? parts.join(' · ') : verdictWord(w.verdict);
}

/** The tray's small table — the first five bottles, in the order the mail named them. */
function BottleTable({ wines }: { wines: WineGrade[] }) {
  const more = wines.length - TRAY_BOTTLES_SHOWN;
  return (
    <table className="pn-bottles">
      <caption className="pn-sr">Bottles in this bundle, each against the lowest other vendor</caption>
      <tbody>
        {wines.slice(0, TRAY_BOTTLES_SHOWN).map((w, i) => {
          const tone = verdictTone(w.verdict);
          return (
            <tr key={`${w.wine}-${i}`}>
              <th scope="row">{w.matchedAs ?? w.wine}</th>
              <td className={tone ? `pn-${tone}` : 'pn-withheld'}>{bottleFigure(w)}</td>
            </tr>
          );
        })}
        {more > 0 && (
          <tr className="pn-bottles__more">
            <td colSpan={2}>
              {more} more — see details
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

/** The figure an offer is judged by, and the one line that says against what. */
function figureOf(offer: OfferDto): { figure: ReactNode; tone: 'beats' | 'above' | 'none'; against: ReactNode; brief: ReactNode; reason: string } {
  const wines = offer.grade.wines;
  if (isBundleOffer(offer)) {
    const total = offer.bundle;
    if (!total) return { figure: 'worth withheld', tone: 'none', against: null, brief: null, reason: bundleWorthReason(wines) };
    const unchecked = wines.filter((w) => w.bestElsewhere && !comparisonFooting(w.bestElsewhere).landed).length;
    return {
      figure: `about ${fmtEstimateFigure(total.amount, total.currency)}`,
      tone: total.amount > 0 ? 'beats' : total.amount < 0 ? 'above' : 'none',
      against: unchecked > 0 ? `${unchecked} of ${wines.length} compared prices never checked against an invoice` : null,
      brief: null,
      reason: '',
    };
  }
  const w = leadWineOf(wines);
  if (!w) return { figure: 'not a price', tone: 'none', against: null, brief: null, reason: 'the mail states neither a percentage nor an amount off' };
  const percent = w.deltaPct != null && w.bestElsewhere ? <span>{fmtSignedPercent(w.deltaPct)}</span> : null;
  const footing = w.bestElsewhere && comparisonFooting(w.bestElsewhere);
  const unlanded = footing && !footing.landed ? `, ${footing.word}` : '';
  const against = percent && w.bestElsewhere && (
    <>
      {percent} against{' '}
      <b>
        {w.bestElsewhere.providerName ?? 'another vendor'}, {fmtPrice(w.bestElsewhere.price, w.bestElsewhere.currency)}
      </b>
      {footing && !footing.landed && <span className="pn-quiet"> ({footing.explained})</span>}
    </>
  );
  const brief = percent && w.bestElsewhere && (
    <>
      {/* A checked price is one tap away; one never checked is said here, with the price it is about. */}
      {percent}
      {unlanded && ` against ${fmtPrice(w.bestElsewhere.price, w.bestElsewhere.currency)}${unlanded}`}
    </>
  );
  if (w.worth) {
    return {
      figure: `about ${fmtEstimateFigure(w.worth.amount, w.worth.currency)}`,
      tone: verdictTone(w.verdict) ?? 'none',
      against,
      brief,
      reason: '',
    };
  }
  return {
    figure: percent ?? verdictWord(w.verdict),
    tone: percent ? (verdictTone(w.verdict) ?? 'none') : 'none',
    against,
    brief: w.bestElsewhere && percent && <>against {fmtPrice(w.bestElsewhere.price, w.bestElsewhere.currency)}{unlanded}</>,
    reason: worthReasonFor(w),
  };
}

function MoreActions({ offer, onDismiss, onRestore, acting, refused }: Pick<OfferCardProps, 'offer' | 'onDismiss' | 'onRestore' | 'acting' | 'refused'>) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const { code } = conditionsOf(offer.conditions);
  const state = acting === offer.id ? 'busy' : refused ? 'failed' : 'idle';
  return (
    <>
      <button
        ref={menuBtnRef}
        type="button"
        className="pn-btn pn-btn--quiet pn-btn--icon"
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((v) => !v)}
      >
        ⋯
      </button>
      {menuOpen && (
        <Popover
          open
          onClose={() => setMenuOpen(false)}
          anchorRef={menuBtnRef}
          label={`Actions for the ${offer.provider_name ?? 'vendor'} offer`}
          showClose={false}
          width={240}
        >
          {code && (
            <button
              type="button"
              className="pn-act"
              onClick={async () => {
                await navigator.clipboard.writeText(code);
                setMenuOpen(false);
              }}
            >
              Copy code
              <small>{code}</small>
            </button>
          )}
          {offer.state === 'dismissed' ? (
            <ActButton
              tone="none"
              className="pn-act"
              state={state}
              disabled={acting !== null && acting !== offer.id}
              onClick={async () => {
                if (await onRestore(offer.id)) setMenuOpen(false);
              }}
            >
              Bring back to the table
            </ActButton>
          ) : (
            <ActButton
              tone="none"
              className="pn-act"
              state={state}
              disabled={acting !== null && acting !== offer.id}
              onClick={async () => {
                if (await onDismiss(offer.id)) setMenuOpen(false);
              }}
            >
              Put away
              <small>For the whole house, undoable just after</small>
            </ActButton>
          )}
          {refused && <p role="alert" className="pn-refused">{refused}</p>}
        </Popover>
      )}
    </>
  );
}

export interface OfferCardProps {
  offer: OfferDto;
  /** ADR 0165 rule 4's tier. */
  tier: OfferTier;
  today: string;
  onOpenDetail: (id: string) => void;
  /** True once the server has said yes; a refusal comes back as `refused`. */
  onDismiss: (id: string) => Promise<boolean>;
  onRestore: (id: string) => Promise<boolean>;
  /** The offer whose act is out. */
  acting: string | null;
  refused: string | null;
}

export function OfferCard({ offer, tier, today, onOpenDetail, onDismiss, onRestore, acting, refused }: OfferCardProps) {
  const wines = offer.grade.wines;
  const state = offerStateWord(offer, today);
  const bundle = isBundleOffer(offer);
  const vendor = offer.provider_name ?? 'Unnamed vendor';
  const lead = bundle ? null : leadWineOf(wines);
  const what = lead ? (lead.matchedAs ?? lead.wine) : offer.name;
  const more = bundle ? 0 : Math.max(0, wines.length - 1);
  const dearer = bundle ? 0 : wines.filter((w) => w !== lead && w.verdict === 'above').length;
  const moreWords = ` and ${more} more${dearer > 0 ? `, ${dearer} costing more` : ''}`;
  const { figure, tone, against, brief, reason } = figureOf(offer);
  const ends = <span className={state.soon ? 'pn-soon' : undefined}>{state.word}</span>;
  const bottles = `${wines.length} bottle${wines.length === 1 ? '' : 's'}`;
  const shell = {
    className: `pn-card pn-card--${tier}${bundle ? ' pn-tray' : ''}`,
    'data-tier': tier,
    'data-bundle': bundle ? 'true' : undefined,
    'data-testid': `offer-card-${offer.id}`,
    'aria-label': `${vendor}: ${offer.name}${bundle ? ', bundle' : ''}`,
  };
  // Only these two groups are read for their reason; a known loss speaks by its figure.
  const gain = gainOf({ offer, rankWorth: rankWorthOf(offer) });
  const said = reason !== '' && (gain === 'cheaper' || gain === 'unknown');
  const open = () => onOpenDetail(offer.id);

  if (tier !== 'hero') {
    return (
      <article {...shell}>
        <div className="pn-card__what">
          <span className="pn-card__name">
            {what}
            {more > 0 && <span className="pn-quiet">{moreWords}</span>}
          </span>
          <span className="pn-card__sub">
            <span>{vendor}</span>
            {bundle && <span>{bottles}</span>}
            {ends}
            <LowTag offer={offer} />
          </span>
          {said && <span className="pn-card__why">{reason}</span>}
        </div>
        <div className="pn-card__fig" title={reason || (lead?.bestElsewhere?.providerName ? `Lowest other vendor: ${lead.bestElsewhere.providerName}` : undefined)}>
          <div className={`pn-num pn-num--${tone}`}>{figure}</div>
          {brief && <div className="pn-card__sub">{brief}</div>}
        </div>
        <button type="button" className="pn-card__open" aria-label={`Details: ${vendor}, ${offer.name}`} onClick={open} />
      </article>
    );
  }

  const { code } = conditionsOf(offer.conditions);
  const claimNote =
    lead?.verdict === 'no_baseline'
      ? ', no price from this vendor to take it from'
      : lead?.baseline && lead.baseline.source !== 'receipt_verified'
        ? ' (their price agreed, not yet received)'
        : '';
  return (
    <article {...shell}>
      <div className="pn-hero__lead">
        <span className="pn-quiet">Best offer, estimated</span>
        <div className={`pn-num pn-num--${tone}`}>{figure}</div>
        <span className="pn-hero__what">
          {what}
          {more > 0 && <span className="pn-quiet">{moreWords}</span>}
        </span>
        <span className="pn-card__sub">
          <span>{vendor}</span>
          {bundle && <span>{bottles}</span>}
          {ends}
          <LowTag offer={offer} />
        </span>
      </div>
      <div className="pn-hero__rest">
        {bundle && wines.length > 0 && <BottleTable wines={wines} />}
        {against && <div>{against}</div>}
        {/* The vendor's own claim is in the details; it stands here when something must be said about it. */}
        {(claimNote || code) && (
          <div className="pn-quiet">
            <span>Their claim:</span> {claimSentence(discountOf(offer.discount_value))}
            {claimNote}
            {code && <CodeChip code={code} />}
          </div>
        )}
        <div className="pn-foot">
          <a className="pn-btn" href={`/orders?new=1&promo=${encodeURIComponent(offer.id)}`}>
            Draft an order
          </a>
          <button type="button" className="pn-btn pn-btn--quiet" aria-label={`Details: ${vendor}, ${offer.name}`} onClick={open}>
            Details
          </button>
          <MoreActions offer={offer} onDismiss={onDismiss} onRestore={onRestore} acting={acting} refused={refused} />
        </div>
      </div>
    </article>
  );
}

export default OfferCard;
