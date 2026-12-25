/**
 * /vendors: who do I buy from, and is anything wrong (ADR 0443).
 *
 * One row a vendor: name, how they did, what is open with them. A vendor with
 * an order past its date comes first. Everything else is in the vendor's sheet.
 *
 * An unknown open-order count is an em dash, never a zero, and a scorecard that
 * could not be read says so: no vendor is shown as clean on a failed read.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PageHead } from "../../../components/mudavym/PageHead";
import type { Provider } from "../../../services/api/providers";
import { useArrive, useReflow } from "../../../lib/mudavym/pageMotion";
import { EM } from "./pv-format";
import { TwinSheet } from "./TwinSheet";
import { NewVendorSheet } from "./NewVendorSheet";
import { businessTypeLabel } from "./VendorRecordEdit";
import { UsualCurrencyCoveragePanel } from "./UsualCurrencyCoveragePanel";
import {
  useProvidersNextData,
  type ProviderCardVM,
} from "./useProvidersNextData";
import { useVendorScopes } from "./useVendorScopes";
import { ActButton, Figure, SkeletonRows, useAct } from "../../../components/mudavym";
import { SlidingPill } from "../../../components/mudavym/SlidingPill";
import {
  BookSearchBar,
  FindNewVendors,
  ScopeBasis,
  ScopeNotice,
  VendorScopeBar,
} from "./VendorScopes";
import { soldTag, supplierShort, supplierTag } from "./vendor-scope";
import { RollCall } from './scorecard/RollCall';
import { SC } from './scorecard/sc-copy';
import { useRollCall } from './scorecard/useVendorScorecard';
import type { VendorScorecard } from './scorecard/scorecard-types';
import './vendors.css';

/**
 * The card's one behavioural fact (ADR 0207, sketch 117 A; MAKEOVER-VERDICTS
 * `/providers` MERGE: "at most three facts plus one behavioural fact"). Read
 * from the Roll Call answer, never computed here: `undefined` while that read
 * is out, `null` when it failed — both drawn as words, never as a zero.
 */
type DidFact = VendorScorecard['fact'] | null | undefined;

/**
 * `?view=scorecard` opens the second view (sketch 117 B, the Roll Call). Read
 * once at mount like `?vendor=`; the toggle writes it back with replaceState
 * so a reload keeps the view without adding a history entry per press.
 */
type ProvidersView = 'book' | 'scorecard';
function viewFromUrl(): ProvidersView {
  if (typeof window === 'undefined') return 'book';
  return new URLSearchParams(window.location.search).get('view') === 'scorecard' ? 'scorecard' : 'book';
}
function writeViewToUrl(view: ProvidersView) {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (view === 'scorecard') url.searchParams.set('view', 'scorecard');
    else url.searchParams.delete('view');
    window.history.replaceState(window.history.state, '', url.toString());
  } catch {
    /* a URL the page cannot rewrite keeps the view in state only */
  }
}

/**
 * `?vendor=<id>` opens that vendor's sheet — where the currency control lives.
 *
 * Read from the URL once, at mount, rather than held in router state: the two
 * callers are this page's own prompt panel (which opens the sheet directly) and
 * the order sheet's empty currency field on another route, which arrives as a
 * navigation. Nothing here writes the URL back, so a person who closes the sheet
 * is not fighting a param to keep it closed.
 */
function vendorFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  const asked = new URLSearchParams(window.location.search).get("vendor");
  return asked && asked.trim() ? asked.trim() : null;
}

/** Orders with this vendor past their date: said late by a person, or not yet asked about. */
interface Trouble {
  late: number;
  unsure: number;
}
const NO_TROUBLE: Trouble = { late: 0, unsure: 0 };

function troubleOf(v: VendorScorecard): Trouble {
  const over = v.measures?.find((m) => m.key === 'onTime')?.overdue;
  return { late: over?.confirmed ?? 0, unsure: over?.unconfirmed ?? 0 };
}

/** "2 late, 1 not confirmed": both are said, because each is a different thing to do. */
function troubleWords({ late, unsure }: Trouble): string {
  if (late === 0) return `${unsure} overdue, not confirmed`;
  return unsure > 0 ? `${late} late, ${unsure} not confirmed` : `${late} late`;
}

/** "77% on time · 17 of 22" and "3 orders — too few to score", cut to their first half for a row. */
const short = (text: string) => text.split(/ · | — /)[0];

function VendorRow({
  vm,
  ordersKnown,
  did,
  trouble,
  tag,
  onOpen,
}: {
  vm: ProviderCardVM;
  ordersKnown: boolean;
  did?: DidFact;
  trouble: Trouble;
  /** Why this vendor is on the list: `full` is the evidence, `short` what fits. */
  tag?: { short: string; full: string } | null;
  onOpen: () => void;
}) {
  const p = vm.provider;
  const open = !ordersKnown || vm.openOrders === null ? EM : String(vm.openOrders);
  return (
    <button type="button" onClick={onOpen} className="pv-row">
      <span className="pv-row__who">
        <span className="pv-row__name">{p.name}</span>
        <span className="pv-row__sub">
          <span>{businessTypeLabel(p.primaryBusinessType)}</span>
          {tag && (
            <>
              {' · '}
              <span data-testid="supply-tag" title={tag.full}>
                {tag.short}
              </span>
            </>
          )}
        </span>
      </span>
      {trouble.late + trouble.unsure > 0 ? (
        <span className={trouble.late > 0 ? 'pv-flag' : 'pv-flag pv-flag--ask'} data-testid="pv-flag">
          {troubleWords(trouble)}
        </span>
      ) : (
        <span
          data-testid="pv-card-did"
          className="pv-row__did"
          data-soft={did && did.outcome === 'answered' ? undefined : ''}
          title={did ? `${SC.page.didLabel}: ${did.text}` : undefined}
        >
          {did === undefined ? EM : did === null ? SC.page.didFailed : short(did.text)}
        </span>
      )}
      <span className="pv-row__open">
        <span>{open}</span>
        <small>open</small>
      </span>
      <span className="pv-row__go" aria-hidden="true" />
    </button>
  );
}

function VendorList({ rows }: { rows: { id: string; node: ReactNode }[] }) {
  const ref = useReflow<HTMLUListElement>(rows.map((r) => r.id).join('|'));
  return (
    <ul ref={ref} className="pv-list">
      {rows.map((r) => (
        <li key={r.id} data-key={r.id}>
          {r.node}
        </li>
      ))}
    </ul>
  );
}

/**
 * How long a book that has been read waits for the two reads that sort it.
 * Together they arrive once; past this the list is drawn as it is, and the
 * marks follow.
 */
const SORT_WAIT_MS = 1200;

export default function ProvidersNext() {
  const data = useProvidersNextData();
  // Supplies my menu -> All my vendors -> Find new vendors (founder,
  // 2026-09-26, item 36). The rules are in vendor-scope.ts.
  const scopes = useVendorScopes(data.cards, data.hasData);
  const addedCatalogueIds = useMemo(
    () =>
      new Set(
        data.cards
          .map((vm) => vm.provider.catalogueVendorId)
          .filter((id): id is string => typeof id === 'string' && id !== ''),
      ),
    [data.cards],
  );
  const [openProvider, setOpenProvider] = useState<Provider | null>(null);
  const [adding, setAdding] = useState(false);
  /** Why the opened vendor was on the list, whole; the row shows only its count. */
  const [openedWhy, setOpenedWhy] = useState<string | null>(null);
  const [view, setView] = useState<ProvidersView>(viewFromUrl);
  const chooseView = (next: ProvidersView) => {
    setView(next);
    writeViewToUrl(next);
  };
  // The Roll Call answer carries each card's one fact; the Book reads it too.
  const roll = useRollCall(90);
  const didById = useMemo(() => {
    const m = new Map<string, VendorScorecard['fact']>();
    for (const v of roll.data?.vendors ?? []) m.set(v.providerId, v.fact);
    return m;
  }, [roll.data]);
  // A vendor missing from a Roll Call that DID answer (added after it was read)
  // has not been read yet — the dash, never "could not be read", which is kept
  // for a read that failed.
  const didFor = (id: string): DidFact => (roll.isError ? null : roll.data ? didById.get(id) : undefined);
  const troubleById = useMemo(() => {
    const m = new Map<string, Trouble>();
    for (const v of roll.data?.vendors ?? []) m.set(v.providerId, troubleOf(v));
    return m;
  }, [roll.data]);
  const troubleFor = (id: string) => troubleById.get(id) ?? NO_TROUBLE;
  /*
   * A sheet opened FROM THE CURRENCY PROMPT — the panel's link or `?vendor=` —
   * carries the reason it was opened, so `UsualCurrencySection` can put the
   * person at the field rather than at the top of a sheet with four other
   * sections above it. A sheet opened by clicking a card carries nothing and
   * behaves as it always has: the panel exists to bring somebody to the
   * control, and a sheet that lands them anywhere else is a link that only
   * looks like it worked.
   */
  const [openedForCurrency, setOpenedForCurrency] = useState(false);

  const knownIds = useMemo(
    () => new Set(data.cards.map((vm) => vm.provider.id)),
    [data.cards],
  );
  const openById = (id: string) => {
    const found = data.cards.find((vm) => vm.provider.id === id);
    if (!found) return;
    setOpenedForCurrency(true);
    setOpenedWhy(null);
    setOpenProvider(found.provider);
  };

  // The deep link is honoured ONCE. Without the latch, closing the sheet on a
  // page reached by `?vendor=` would reopen it on the next render.
  const asked = useRef(vendorFromUrl());
  useEffect(() => {
    if (!asked.current) return;
    const found = data.cards.find((vm) => vm.provider.id === asked.current);
    if (!found) return;
    asked.current = null;
    setOpenedForCurrency(true);
    setOpenedWhy(null);
    setOpenProvider(found.provider);
  }, [data.cards]);

  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!data.hasData) return;
    const t = window.setTimeout(() => setWaited(true), SORT_WAIT_MS);
    return () => window.clearTimeout(t);
  }, [data.hasData]);
  const unsorted = roll.isLoading || (scopes.visible === null && scopes.supply.status === 'loading');
  const waiting = scopes.scope !== 'find' && (data.hasData ? unsorted && !waited : !data.isError);

  const arrive = useArrive<HTMLDivElement>(!waiting);
  const again = useAct(() => data.refetch());

  const openOrders = data.ordersKnown ? data.cards.reduce((n, vm) => n + (vm.openOrders ?? 0), 0) : null;
  const late = data.cards.reduce((n, vm) => n + troubleFor(vm.provider.id).late, 0);
  const unsure = data.cards.reduce((n, vm) => n + troubleFor(vm.provider.id).unsure, 0);
  const status = !data.hasData
    ? data.isError
      ? 'Not read'
      : 'Reading your vendors…'
    : [
        // On the book the All tab already counts them.
        view === 'book' && openOrders !== null
          ? null
          : `${data.cards.length} vendor${data.cards.length === 1 ? '' : 's'}`,
        openOrders === null ? null : `${openOrders} open order${openOrders === 1 ? '' : 's'}`,
        late > 0 ? `${late} late` : null,
        unsure > 0 ? `${unsure} overdue, not confirmed` : null,
      ]
        .filter(Boolean)
        .join(' · ');

  const toRow = (vm: ProviderCardVM) => {
    const id = vm.provider.id;
    const supplier = scopes.scope === 'menu' ? scopes.supplierOf(id) : null;
    const seller = scopes.scope === 'all' ? scopes.book.sellerOf(id) : null;
    const tag = supplier
      ? { short: supplierShort(supplier), full: supplierTag(supplier) }
      : seller
        ? { short: soldTag(seller), full: soldTag(seller) }
        : null;
    return {
      id,
      node: (
        <VendorRow
          vm={vm}
          tag={tag}
          ordersKnown={data.ordersKnown}
          did={didFor(id)}
          trouble={troubleFor(id)}
          onOpen={() => {
            setOpenedForCurrency(false);
            setOpenProvider(vm.provider);
            setOpenedWhy(tag?.full ?? null);
          }}
        />
      ),
    };
  };
  const visible = scopes.scope === 'find' ? [] : (scopes.visible ?? []);
  const needsYou = visible.filter((vm) => {
    const t = troubleFor(vm.provider.id);
    return t.late + t.unsure > 0;
  });
  const overdue = (list: ProviderCardVM[]) =>
    list.reduce((n, vm) => n + troubleFor(vm.provider.id).late + troubleFor(vm.provider.id).unsure, 0);
  const overdueHere = overdue(visible);
  // The header counts the whole book; the menu list hides vendors, so a link leads to the others.
  const overdueElsewhere = scopes.scope === 'menu' && scopes.visible ? late + unsure - overdueHere : 0;
  const rest = visible.filter((vm) => !needsYou.includes(vm));

  return (
    <div className="mudavym min-h-screen" style={{ background: 'var(--paper-0)', color: 'var(--ink-1)' }}>
      <div className="pv" ref={arrive}>
        <PageHead
          title="Vendors"
          status={status}
          more={
            <SlidingPill
              testId="pv-view-toggle"
              ariaLabel={SC.page.viewGroup}
              value={view}
              onChange={chooseView}
              options={[
                { value: 'book', label: SC.page.book },
                { value: 'scorecard', label: SC.page.scorecard },
              ]}
            />
          }
          action={
            <button type="button" className="pv-btn" onClick={() => setAdding(true)} data-testid="add-vendor">
              Add a vendor
            </button>
          }
        >
          {view === 'book' ? <VendorScopeBar scopes={scopes} /> : null}
        </PageHead>

        {data.isError && (
          <div role="alert" className="pv-note pv-note--bad">
            <span>
              {data.hasData
                ? `The vendor book could not be refreshed (${data.errorMessage}). This is the last answer, not the present.`
                : `The gateway could not be reached (${data.errorMessage}). The vendor book is unknown.`}
            </span>
            <ActButton tone="none" state={again.state} doneLabel="Read" className="pv-btn pv-btn--quiet" onClick={() => void again.go()}>
              Try again
            </ActButton>
          </div>
        )}

        {view === 'scorecard' ? (
          <RollCall />
        ) : (
          <>
            {waiting && (
              <div className="pv-wait mdv-sk" aria-busy="true">
                <span className="sr-only" role="status">Reading your vendors, your menu and what is overdue…</span>
                <SkeletonRows rows={9} />
              </div>
            )}
            {!waiting && <ScopeNotice scopes={scopes} />}
            {scopes.scope === 'find' && <FindNewVendors find={scopes.find} addedCatalogueIds={addedCatalogueIds} />}
            {/* Name-only search, any vintage. Not on the menu rung: that one is the exact vintage. */}
            {scopes.scope === 'all' && data.hasData && data.cards.length > 0 && (
              <BookSearchBar book={scopes.book} shown={scopes.visible ? scopes.visible.length : null} />
            )}

            {scopes.scope !== 'find' && data.hasData && data.cards.length === 0 && !data.isError && (
              <p className="pv-note">No vendors yet — the book is open and empty.</p>
            )}

            {!waiting && scopes.scope !== 'find' && data.hasData && data.cards.length > 0 && (
              <>
                {!data.ordersKnown && (
                  <p className={data.ordersFailed ? 'pv-note pv-note--bad' : 'pv-quiet'}>
                    {data.ordersFailed
                      ? `The open orders could not be counted: they show ${EM}.`
                      : `The orders book hasn’t answered yet: open orders show ${EM}.`}
                  </p>
                )}
                {roll.isError && (
                  <p className="pv-note pv-note--bad" data-testid="pv-roll-failed">
                    Late orders and track records could not be read. No vendor here is shown as clean.
                  </p>
                )}
              </>
            )}

            {!waiting && overdueElsewhere > 0 && (
              <button type="button" className="pv-link" data-testid="pv-overdue-elsewhere" onClick={() => scopes.choose('all')}>
                {`${overdueElsewhere}${overdueHere > 0 ? ' more' : ''} overdue order${overdueElsewhere === 1 ? '' : 's'} with other vendors`}
              </button>
            )}
            {!waiting && needsYou.length > 0 && (
              <section data-testid="pv-needs-you">
                <h2 className="pv-group">
                  Overdue <Figure value={needsYou.length} />
                </h2>
                <VendorList rows={needsYou.map(toRow)} />
              </section>
            )}
            {!waiting && rest.length > 0 && (
              <section>
                {needsYou.length > 0 && (
                  <h2 className="pv-group">
                    Others <Figure value={rest.length} />
                  </h2>
                )}
                <VendorList rows={rest.map(toRow)} />
              </section>
            )}
            {!waiting && <ScopeBasis scopes={scopes} />}
            {!waiting && scopes.scope !== 'find' && (
              <UsualCurrencyCoveragePanel knownIds={knownIds} onOpenVendor={openById} />
            )}
          </>
        )}
      </div>

      {adding && (
        <NewVendorSheet
          open
          onClose={() => setAdding(false)}
          onAdded={() => void data.refetch().catch(() => undefined)}
        />
      )}
      {openProvider && (
        <TwinSheet
          provider={openProvider}
          supplies={openedWhy}
          focusUsualCurrency={openedForCurrency}
          onProviderSaved={(updated) => {
            setOpenProvider(updated);
            void data.refetch().catch(() => undefined);
          }}
          onClose={() => {
            setOpenedForCurrency(false);
            setOpenProvider(null);
          }}
        />
      )}
    </div>
  );
}
