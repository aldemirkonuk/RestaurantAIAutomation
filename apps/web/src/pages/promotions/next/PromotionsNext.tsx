/**
 * `/promotions`: which offers are worth taking (ADR 0160 §113, ADR 0165).
 *
 * The offer worth the most comes first with its worth and its one act; the
 * others that gain something follow as rows, then the ones that are cheaper but
 * carry no worth, with the reason. The rest fold under them. A row
 * opens the offer's sheet, which holds every fact the row leaves out.
 *
 * RANK ONCE, THEN HIDE. `rankOffers` runs over every offer on the table; a
 * scope or a filter only hides, so an offer is never promoted because a bigger
 * one was filtered away. Scope and filters live in the URL (`?scope=`,
 * `?vendor=`, `?cat=`, `?soon=1`, `?low=1`, `?q=`).
 *
 * Offers only: senders and strangers live in `/communications`.
 */

import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { RestaurantBranchSwitcher } from '../../../components/layout/RestaurantBranchSwitcher';
import { ActButton, Figure, SkeletonRows } from '../../../components/mudavym';
import { Collapse } from '../../../components/mudavym/Collapse';
import { PageHead } from '../../../components/mudavym/PageHead';
import { Why } from '../../../components/mudavym/Why';
import { useArrive, useReflow } from '../../../lib/mudavym/pageMotion';
import OfferCard from './OfferCard';
import OfferSheet from './OfferSheet';
import ScopeBar, { useNarrow } from './ScopeBar';
import { useDismissOffer, usePromotionsRead, useRestoreOffer } from './usePromotionsNextData';
import {
  bandsOf,
  failureOf,
  failureSentence,
  gainOf,
  onTheTable,
  putAwayOffers,
  rankOffers,
  standingLine,
  ungradableOffers,
  type OfferDto,
  type OfferGain,
  type PromotionsReadDto,
  type RankedOffer,
} from './promotions-format';
import {
  NO_FACETS,
  RUNGS,
  activeFacetCount,
  defaultRung,
  facetOptions,
  facetsFromParams,
  parseRung,
  rungCounts,
  scopeReady,
  visible,
  writeParams,
  type Facets,
  type Rung,
} from './promotions-scope';
import './promotions-next.css';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export interface PromotionsNextProps {
  /** Force the Warm Charcoal ground for this surface (ADR 0042); omitted, the person's choice applies (ADR 0169). */
  ground?: 'charcoal';
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function HowWorked({ data }: { data: PromotionsReadDto }) {
  const { ledger, house } = data;
  const menus = house?.menus ?? [];
  const cover = house?.coverage;
  const bottles = data.offers.filter(onTheTable).reduce((n, o) => n + o.applicable_wines.length, 0);
  return (
    <Why label="How the worth is worked out">
      <p>
        Each offer is set against your lowest other vendor for the same bottle, never against the vendor&rsquo;s own claim. The
        worth is an estimate at your own buying rate, not a saving already banked.
      </p>
      <p>
        Read {new Date(data.read_at).toLocaleString()}: {plural(bottles, 'bottle line')} on offer, {ledger.paid_lines} paid lines, {ledger.house_sightings} house sightings
        and {ledger.market_sightings} market sightings over {ledger.window_days} days.
        {ledger.skipped_sightings > 0
          ? ` ${ledger.skipped_sightings} register rows skipped: no pack size or volume, or an outlier.`
          : ''}
      </p>
      {menus.length > 0 && cover && (
        <p data-testid="pn-coverage">
          &ldquo;On my menu&rdquo; reads {menus.length === 1 ? 'your current menu' : `your ${menus.length} current menus`}
          {menus[0].read_at ? `, current since ${menus[0].read_at.slice(0, 10)}` : ''}: {cover.linked} of{' '}
          {plural(cover.drinkLines, 'drink line')} linked to a wine
          {cover.notLinked > 0
            ? ` · ${cover.notLinked} not linked, so no offer can match ${cover.notLinked === 1 ? 'it' : 'them'}`
            : ''}
          .
        </p>
      )}
    </Why>
  );
}

/** Rows slide to their new places when the scope, a filter or a put-away changes them. */
function Rows({ list, className, label, card }: { list: RankedOffer[]; className: string; label: string; card: (r: RankedOffer) => ReactNode }) {
  const ref = useReflow<HTMLDivElement>(list.map((r) => r.offer.id).join());
  return (
    <div ref={ref} className={className} role="list" aria-label={label}>
      {list.map((r) => (
        <div role="listitem" key={r.offer.id} data-key={r.offer.id}>
          {card(r)}
        </div>
      ))}
    </div>
  );
}

/** A named group that opens in place. */
function Fold({ label, count, open, onToggle, children, testId }: {
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section className="pn-fold" data-testid={testId}>
      <button type="button" className="pn-fold__head" aria-expanded={open} onClick={onToggle}>
        <span>{label}</span>
        <Figure className="pn-fold__n" value={count} />
        <span className="pn-fold__mark" data-open={open} aria-hidden="true" />
      </button>
      <Collapse open={open}>{children}</Collapse>
    </section>
  );
}

const UNGRADED_WORD: Record<string, string> = {
  no_wines: 'names no wine',
  not_a_price: 'not a price',
};

export function PromotionsNext({ ground }: PromotionsNextProps = {}) {
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const flip = (k: string) => setFolds((f) => ({ ...f, [k]: !f[k] }));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const today = useMemo(todayIso, []);

  const { data, isLoading, isError, error } = usePromotionsRead(true);
  const dismiss = useDismissOffer();
  const restore = useRestoreOffer();

  const offers: OfferDto[] = useMemo(() => data?.offers ?? [], [data]);
  const narrow = useNarrow();

  const [params, setParams] = useSearchParams();
  const ready = scopeReady(data);
  const chosenRung = parseRung(params.get('scope'));
  const rung: Rung = !ready || !data ? 'all' : (chosenRung ?? defaultRung(data));
  const facets: Facets = useMemo(() => (ready ? facetsFromParams(params) : NO_FACETS), [params, ready]);
  const setScope = useCallback(
    (r: Rung | null, f: Facets) => setParams(writeParams(params, r, f), { replace: true }),
    [params, setParams],
  );
  const menus = data?.house?.menus ?? [];
  const noMenu = ready && menus.length === 0;

  const ranked = useMemo(() => rankOffers(offers), [offers]);
  const shown = useMemo(() => ranked.filter((r) => visible(r.offer, rung, facets, today)), [ranked, rung, facets, today]);
  const bands = useMemo(() => bandsOf(shown), [shown]);
  const ungradable = useMemo(
    () => ungradableOffers(offers).filter((o) => visible(o, rung, facets, today)),
    [offers, rung, facets, today],
  );
  const putAway = useMemo(() => putAwayOffers(offers), [offers]);
  const onTable = useMemo(() => offers.filter(onTheTable), [offers]);
  const counts = useMemo(() => rungCounts(onTable, facets, today), [onTable, facets, today]);
  const options = useMemo(() => facetOptions(onTable, rung, facets, today), [onTable, rung, facets, today]);
  const preview = useCallback(
    (f: Facets) => onTable.filter((o) => visible(o, rung, f, today)).length,
    [onTable, rung, today],
  );
  const rungLabel = RUNGS.find((r) => r.id === rung)?.label ?? 'All offers';
  const selected = offers.find((o) => o.id === selectedId) ?? null;
  /** The offer whose act is out, and the last act refused, said where it was pressed. */
  const [acting, setActing] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ id: string; words: string } | null>(null);
  const settle = (act: (id: string) => Promise<unknown>, not: string) => async (id: string) => {
    if (acting) return false;
    setActing(id);
    setRefused(null);
    try {
      await act(id);
      return true;
    } catch (e) {
      setRefused({ id, words: `${not} (${failureOf(e).message}). Nothing changed.` });
      return false;
    } finally {
      setActing(null);
    }
  };
  const putItAway = settle(dismiss.mutateAsync, 'This offer was not put away');
  const bringBack = settle(restore.mutateAsync, 'This offer was not brought back');

  const compact = (g: OfferGain) => bands.compact.filter((r) => gainOf(r) === g);
  const gains = compact('gain');
  const cheaper = compact('cheaper');
  const unknown = compact('unknown');
  const flat = compact('none');
  const better = Boolean(bands.hero) || bands.large.length + gains.length + cheaper.length > 0;

  const arrive = useArrive<HTMLDivElement>(Boolean(data));

  const card = (r: RankedOffer) => (
    <OfferCard
      offer={r.offer}
      tier={r.tier}
      today={today}
      onOpenDetail={setSelectedId}
      onDismiss={putItAway}
      onRestore={bringBack}
      acting={acting}
      refused={refused?.id === r.offer.id ? refused.words : null}
    />
  );
  const rows = (list: RankedOffer[], cls: string, label: string) =>
    list.length > 0 && <Rows list={list} className={cls} label={label} card={card} />;
  const empty = (words: string, label: string, act: () => void) => (
    <div className="pn-state" data-testid="pn-scope-empty">
      <p>{words}</p>
      <button type="button" className="pn-btn" onClick={act}>
        {label}
      </button>
    </div>
  );
  const caps = data?.ledger.caps;

  return (
    <div className="mudavym pn-page" data-ground={ground}>
      <div className="pn-wrap">
        <PageHead title="Promotions" status={data ? standingLine(data) : isLoading ? 'Reading the offers…' : undefined} more={<RestaurantBranchSwitcher />}>
          {isLoading && <div className="pn-scope pn-scope--wait mdv-skel__block" aria-hidden="true" />}
          {data && ready && (
            <ScopeBar
              rung={rung}
              counts={counts}
              onRung={(r) => setScope(r, facets)}
              facets={facets}
              options={options}
              onFacets={(f) => setScope(chosenRung, f)}
              preview={preview}
              counted={data.house ? { counted: data.house.shelf.counted, active: data.house.shelf.active } : null}
              narrow={narrow}
            />
          )}
        </PageHead>

        {data && ready && noMenu && rung !== 'all' && (
          <p className="pn-note" role="status" data-testid="pn-no-menu">
            <span>No menu read yet, showing everything you stock.</span> <Link to="/house/menu">Read your menu</Link>
          </p>
        )}
        {caps?.paid_lines.reached && (
          <p className="pn-cap">Only the newest {caps.paid_lines.cap} paid lines were read; older ones were not graded.</p>
        )}
        {caps?.sightings.reached && <p className="pn-cap">Newest {caps.sightings.cap} sightings only.</p>}

        <section aria-label="Offers">
          {isLoading && (
            <div className="pn-wait mdv-sk" aria-busy="true" aria-label="Reading the offers">
              <div className="mdv-skel__block pn-wait__hero" aria-hidden="true" />
              <SkeletonRows rows={8} />
            </div>
          )}

          {isError && (
            <div className="pn-note pn-note--failed" role="alert">
              <strong>The offers could not be read.</strong> <span>{failureSentence(failureOf(error))}</span>
            </div>
          )}

          {!isLoading && !isError && data && (
            <div ref={arrive}>
              {onTable.length === 0 ? (
                <div className="pn-state">
                  <p>When a vendor writes with an offer, it is graded and listed here.</p>
                </div>
              ) : shown.length === 0 && ungradable.length === 0 ? (
                activeFacetCount(facets) > 0 ? (
                  empty(`No offer in “${rungLabel}” matches these filters.`, 'Clear filters', () => setScope(chosenRung, NO_FACETS))
                ) : rung === 'menu' ? (
                  empty(
                    noMenu ? 'No menu read yet, so no offer can be matched to it.' : 'Nothing on your menu is on offer right now.',
                    'See everything you stock',
                    () => setScope('stock', facets),
                  )
                ) : (
                  empty('Nothing you stock is on offer right now.', 'See all offers', () => setScope('all', facets))
                )
              ) : (
                shown.length > 0 && (
                  <div data-testid="pn-band">
                    {bands.hero && (
                      <div className="pn-row-hero" role="list" aria-label="The offer worth the most">
                        <div role="listitem">{card(bands.hero)}</div>
                      </div>
                    )}
                    {rows(bands.large, 'pn-row-large', 'The next offers by worth')}
                    {rows(gains, 'pn-row-compact', 'Every other offer that gains, in rank order')}
                    {cheaper.length > 0 && (
                      <>
                        <h2 className="pn-group">
                          Cheaper, worth not known <Figure value={cheaper.length} />
                        </h2>
                        {rows(cheaper, 'pn-row-compact', 'Offers cheaper than your lowest other vendor, with no worth to rank by')}
                      </>
                    )}
                    {unknown.length > 0 &&
                      (better ? (
                        <Fold label="Worth not known" count={unknown.length} open={Boolean(folds.unknown)} onToggle={() => flip('unknown')}>
                          {rows(unknown, 'pn-row-compact', 'Offers that could not be compared')}
                        </Fold>
                      ) : (
                        <>
                          <h2 className="pn-group">
                            Worth not known <Figure value={unknown.length} />
                          </h2>
                          {rows(unknown, 'pn-row-compact', 'Offers that could not be compared')}
                        </>
                      ))}
                    {flat.length > 0 &&
                      (better || unknown.length > 0 ? (
                        <Fold label="No gain shown" count={flat.length} open={Boolean(folds.flat)} onToggle={() => flip('flat')}>
                          {rows(flat, 'pn-row-compact', 'Offers with no gain shown')}
                        </Fold>
                      ) : (
                        <>
                          <p className="pn-note">
                            {ungradable.length > 0
                              ? 'No offer that could be graded beats what you pay now.'
                              : 'No offer here beats what you pay now.'}
                          </p>
                          {rows(flat, 'pn-row-compact', 'Offers with no gain shown')}
                        </>
                      ))}
                  </div>
                )
              )}

              {ungradable.length > 0 && (
                <Fold label="Cannot be graded" count={ungradable.length} open={Boolean(folds.ungraded)} onToggle={() => flip('ungraded')}>
                  <p className="pn-fold__why">
                    {plural(ungradable.length, 'offer')}
                    {rung === 'all' ? ' on the table' : ` in “${rungLabel}”`} name no wine the ledger can price, or carry no
                    percentage or amount off.
                  </p>
                  {ungradable.map((o) => (
                    <button
                      type="button"
                      className="pn-line"
                      key={o.id}
                      onClick={() => setSelectedId(o.id)}
                      aria-label={`Details: ${o.provider_name ?? 'Unnamed vendor'}, ${o.name}`}
                    >
                      <span className="pn-line__name">{o.provider_name ?? 'Unnamed vendor'}</span>
                      <span className="pn-quiet">{UNGRADED_WORD[o.grade.status] ?? 'the ledger has no lines'}</span>
                    </button>
                  ))}
                </Fold>
              )}

              {putAway.length > 0 && (
                <Fold label="Put away for the house" count={putAway.length} open={Boolean(folds.away)} onToggle={() => flip('away')}>
                  {putAway.map((o) => (
                    <div className="pn-line" key={o.id}>
                      <span style={{ minWidth: 0 }}>
                        <span className="pn-line__name">{o.provider_name ?? 'Unnamed vendor'}</span>
                        <span className="pn-line__sub">
                          {o.name}
                          {o.dismissed_at ? `, put away ${new Date(o.dismissed_at).toLocaleDateString()}` : ''}
                        </span>
                      </span>
                      <ActButton
                        tone="none"
                        state={acting === o.id ? 'busy' : refused?.id === o.id ? 'failed' : 'idle'}
                        failedLabel="Not restored"
                        className="pn-btn pn-btn--quiet"
                        disabled={acting !== null && acting !== o.id}
                        onClick={() => void bringBack(o.id)}
                        aria-label={`Restore ${o.name}`}
                      >
                        Restore
                      </ActButton>
                      {refused?.id === o.id && <span role="alert" className="pn-refused">{refused.words}</span>}
                    </div>
                  ))}
                </Fold>
              )}
            </div>
          )}
        </section>

        {!isLoading && <footer className="pn-end">
          {data ? <HowWorked data={data} /> : <span />}
          <Link to="/communications" title="Senders and strangers live with the rest of the house’s mail">
            Open in Communications
          </Link>
        </footer>}
      </div>

      <OfferSheet
        offer={selected}
        today={today}
        onClose={() => setSelectedId(null)}
        onDismiss={putItAway}
        onRestore={bringBack}
        acting={acting}
        refused={selected && refused?.id === selected.id ? refused.words : null}
      />
    </div>
  );
}

export default PromotionsNext;
