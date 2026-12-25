/**
 * The /vendors scope ladder, drawn — founder, 2026-09-26, item 36 (ADR 0221).
 *
 *   Supplies my menu · N   All my vendors · N   Find new vendors · N
 *
 * A segmented control with live counts, the banner that says why the page did
 * not open on the menu, the menu rung's honest empty states, and the "Find new
 * vendors" rung (the existing curated catalogue search).
 *
 * Page-local on purpose: /promotions is building its own scope bar in the same
 * wave (#474). Extracting ONE shared bar once both exist is DESIGN-FOUNDATION
 * item 4's filter-bar row, not something to guess at from one caller.
 */

import { ActButton, SkeletonRows } from '../../../components/mudavym';
import { useState } from 'react';
import { SlidingPill } from '../../../components/mudavym/SlidingPill';
import { Why } from '../../../components/mudavym/Why';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../../lib/query-keys';
import {
  addProviderFromCatalogue,
  type VendorCatalogueEntry,
} from '../../../services/api/vendors';
import { EM } from './pv-format';
import './vendors.css';
import { SCOPE_LABEL, listedTag, wineSearchable, type VendorScope } from './vendor-scope';
import type { VendorScopes, CatalogueSearch, BookSearch } from './useVendorScopes';

const SCOPES: VendorScope[] = ['menu', 'all', 'find'];

export function VendorScopeBar<T>({ scopes }: { scopes: VendorScopes<T> }) {
  return (
    <div className="pv-scroll">
      <SlidingPill<VendorScope>
        role="tablist"
        ariaLabel="Which vendors to show"
        value={scopes.scope}
        onChange={scopes.choose}
        options={SCOPES.map((s) => ({
          value: s,
          label: SCOPE_LABEL[s],
          testId: `scope-${s}`,
          countTestId: `scope-${s}-count`,
          count: scopes.counts[s] === null ? EM : (scopes.counts[s] as number),
        }))}
      />
    </div>
  );
}

function fmtReadAt(iso: string | null): string | null {
  if (!iso) return null;
  const t = new Date(iso);
  if (!Number.isFinite(t.getTime())) return null;
  return t.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * The line above the grid that says what the rung is showing, or why it is not
 * showing what the person expected. Never silent: a widened default says so, an
 * unanswerable menu rung says why, and a failed read says it failed.
 */
export function ScopeNotice<T>({ scopes }: { scopes: VendorScopes<T> }) {
  const { scope, reason, supply } = scopes;
  if (scope === 'find') return null;

  const readMenu = (
    <Link to="/house/menu" className="pv-link">
      Read your menu
    </Link>
  );
  const retry = (
    <button type="button" className="pv-link" onClick={scopes.refetchSupply}>
      Try again
    </button>
  );
  const why =
    reason === 'no-menu'
      ? 'No menu read yet'
      : reason === 'menu-unlinked'
        ? 'None of your current menu’s lines is linked to a wine yet, so no vendor can be matched to it'
        : reason === 'unreadable' && supply.status === 'error'
          ? `Which vendors supply your menu could not be worked out (${supply.message})`
          : null;

  if (scope === 'all') {
    // The banner is for the DEFAULT only: a person who picked "All my vendors"
    // knows what they asked for.
    if (!why || scopes.chosen) return null;
    return (
      <p role="status" data-testid="scope-widened" className="pv-note">
        {why} — showing all your vendors.{' '}
        {reason === 'no-menu' && readMenu}
        {reason === 'unreadable' && retry}
      </p>
    );
  }

  // scope === 'menu'
  if (supply.status === 'loading') {
    return (
      <p role="status" className="pv-quiet">
        Reading your current menu and what you have bought…
      </p>
    );
  }
  if (why) {
    return (
      <p role={reason === 'unreadable' ? 'alert' : 'status'} data-testid="scope-menu-unanswered" className="pv-note">
        {why}. Nothing below is claimed about who supplies it.{' '}
        {reason === 'no-menu' && readMenu}
        {reason === 'unreadable' && retry}
      </p>
    );
  }
  if (supply.status !== 'ready') return null;
  const { menu, windowDays } = supply.data;
  if ((scopes.visible ?? []).length === 0) {
    return (
      <p role="status" data-testid="scope-menu-empty" className="pv-note">
        None of your vendors has a price in the last {windowDays} days, an order, or a stock line
        for any of the {menu.wines} wine{menu.wines === 1 ? '' : 's'} on your current menu.{' '}
        <button type="button" className="pv-link" onClick={() => scopes.choose('all')}>
          See all your vendors
        </button>
      </p>
    );
  }
  return null;
}

/** What "On my menu" counts: closed by default, under the list. */
export function ScopeBasis<T>({ scopes }: { scopes: VendorScopes<T> }) {
  const { supply } = scopes;
  if (scopes.scope !== 'menu' || scopes.reason || supply.status !== 'ready') return null;
  if ((scopes.visible ?? []).length === 0) return null;
  const { menu, windowDays } = supply.data;
  const readAt = fmtReadAt(menu.readAt);
  return (
    <Why label="Who is on this list">
      <p data-testid="scope-menu-basis">
      Vendors with a price in the last {windowDays} days, an order, or a stock line for one of the{' '}
      {menu.wines} wine{menu.wines === 1 ? '' : 's'} on your current menu
      {menu.menus > 1 ? ` (${menu.menus} menus are marked current; all are read)` : ''}
      {readAt ? `, current since ${readAt}` : ''}.
      </p>
    </Why>
  );
}

const TYPE_WORD: Record<string, string> = {
  distributor: 'Distributor',
  importer: 'Importer',
  wholesaler: 'Wholesaler',
  winery_direct: 'Winery direct',
  broker: 'Broker',
  other: 'Other',
};

/** What a catalogue row draws — the search's rows and the wine search's vendors. */
type CatalogueVendorLike = Pick<
  VendorCatalogueEntry,
  'id' | 'name' | 'city' | 'state' | 'country' | 'wine_specialties'
> & { type: string | null };

function placeOf(v: CatalogueVendorLike): string {
  return [v.city, v.state, v.country].filter((x) => x && String(x).trim()).join(', ');
}

const quoted = (t: string) => `“${t}”`;

/**
 * "All my vendors"' search box — founder, 2026-09-26, round 7, item 48. It
 * matches a vendor's own name at once, and — once two letters of a wine's name
 * are typed — every vendor that sold the house ANY vintage of that wine (the
 * menu rung is the exact-vintage one). The status line says which half has
 * answered; a failed wine search is said, never shown as "nobody sold it".
 */
export function BookSearchBar({ book, shown }: { book: BookSearch; shown: number | null }) {
  const text = book.q.trim();
  const w = book.wine;
  let line: React.ReactNode = null;
  if (text !== '') {
    if (w.status === 'idle') {
      line = wineSearchable(text) ? null : (
        <p className="pv-quiet">Matching vendor names. Type two letters of a wine’s name to also find who sold it to you.</p>
      );
    } else if (w.status === 'loading') {
      line = <p role="status" className="pv-quiet">Matching vendor names; looking through what you have bought for {quoted(text)}…</p>;
    } else if (w.status === 'error') {
      line = (
        <p role="alert" data-testid="book-wine-failed" className="pv-note pv-note--bad">
          The wine search could not run ({w.message}) — only vendor names are matched below. That is a failed
          search, not a wine nobody sold you.
        </p>
      );
    } else {
      const n = w.data.sellers.length;
      const which = w.data.query.vintages.length
        ? `the ${w.data.query.vintages.join(' or ')} vintage`
        : 'any vintage';
      line = (
        <p role="status" data-testid="book-wine-basis" className="pv-quiet">
          {n === 0
            ? `None of your vendors sold you a wine matching ${quoted(text)} (${which}) — prices, orders and stock lines of all time were read.`
            : `${n} of your vendors sold you a wine matching ${quoted(text)} — ${which}, from prices, orders and stock lines of all time. Vendors whose own name matches are shown too.`}
        </p>
      );
    }
  }
  return (
    <div style={{ margin: '0 0 16px' }}>
      <label className="pv-field">
        <span>Vendor, or a wine they sold you</span>
        <input
          type="search"
          value={book.q}
          onChange={(e) => book.setQ(e.target.value)}
          placeholder="Name or wine"
          data-testid="book-q"
          className="pv-input"
        />
      </label>
      {line}
      {text !== '' && shown === 0 && w.status !== 'loading' && w.status !== 'error' && (
        <p data-testid="book-q-empty" className="pv-note">
          No vendor’s name matches {quoted(text)}
          {w.status === 'ready' ? ', and none sold you a wine by that name.' : '.'}
        </p>
      )}
    </div>
  );
}

function countryHint(find: CatalogueSearch): string | null {
  const code = find.country.toUpperCase();
  switch (find.countryBasis) {
    case 'reading':
      return 'Reading your house’s country…';
    case 'house':
      return `Opens on your house’s country (${code}${find.countryWritten && find.countryWritten.toUpperCase() !== code ? `, from ${quoted(find.countryWritten)}` : ''}).`;
    case 'missing':
      return 'Your house has no country recorded, so this opens on US.';
    case 'unknown':
      return `Your house’s country (${quoted(find.countryWritten ?? '')}) is not one this list knows, so this opens on US.`;
    case 'unreadable':
      return 'Your house’s country could not be read, so this opens on US.';
    default:
      return null;
  }
}

/**
 * "Find new vendors" — the curated catalogue search (the one the add-vendor
 * modal always used), with its live total. A vendor already in the house's book
 * says so instead of offering an Add the server would refuse with 409.
 */
export function FindNewVendors({
  find,
  addedCatalogueIds,
}: {
  find: CatalogueSearch;
  addedCatalogueIds: Set<string>;
}) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState<string | null>(null);
  const [added, setAdded] = useState<Set<string>>(() => new Set());
  const [refused, setRefused] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);

  const add = async (v: CatalogueVendorLike) => {
    setAdding(v.id);
    setRefused(null);
    setAddError(null);
    try {
      await addProviderFromCatalogue(v.id);
      setAdded((s) => new Set(s).add(v.id));
    } catch (e) {
      const status = (e as { response?: { status?: number } })?.response?.status;
      if (status === 409) {
        setAdded((s) => new Set(s).add(v.id));
      } else {
        const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
        setRefused(v.id);
        setAddError(`${v.name} could not be added (${typeof msg === 'string' && msg ? msg : 'unknown error'}).`);
      }
    } finally {
      setAdding(null);
      void qc.invalidateQueries({ queryKey: queryKeys.providers.all });
    }
  };

  const result = find.result;
  return (
    <section aria-label="Find new vendors">
      <div style={{ display: 'flex', gap: 12 }}>
        <label className="pv-field" style={{ flex: '1 1 auto', minWidth: 0 }}>
          <span>Name, region or wine</span>
          <input
            type="search"
            value={find.q}
            onChange={(e) => find.setQ(e.target.value)}
            placeholder="Öküzgözü"
            className="pv-input"
            data-testid="find-q"
          />
        </label>
        <label className="pv-field" style={{ flex: '0 0 80px' }}>
          <span>Country</span>
          <input
            value={find.country}
            onChange={(e) => find.setCountry(e.target.value.slice(0, 2))}
            maxLength={2}
            aria-describedby="find-country-hint"
            className="pv-input"
            style={{ textTransform: 'uppercase' }}
            data-testid="find-country"
          />
        </label>
      </div>
      <p className="pv-quiet" data-testid="find-country-basis" id="find-country-hint">
        {countryHint(find)}
      </p>

      <CatalogueWineResults
        find={find}
        isYours={(id) => addedCatalogueIds.has(id) || added.has(id)}
        adding={adding}
        refused={refused}
        onAdd={(v) => void add(v)}
      />

      {find.status === 'loading' && !result && (
        <div className="pv-wait mdv-sk" aria-busy="true">
          <span className="sr-only" role="status">Searching the catalogue…</span>
          <SkeletonRows rows={8} />
        </div>
      )}
      {find.status === 'error' && (
        <p role="alert" className="pv-note pv-note--bad">
          The catalogue could not be searched ({find.message}). That is a failed search, not an empty
          catalogue.
        </p>
      )}
      {addError && (
        <p role="alert" className="pv-note pv-note--bad">
          {addError}
        </p>
      )}
      {result && find.status !== 'error' && (
        <>
          <p data-testid="find-total" className="pv-quiet">
            {result.total === 0
              ? `No curated vendor in ${find.country.toUpperCase() || EM}${find.q.trim() ? ` matches “${find.q.trim()}”` : ''}.`
              : `${result.total} curated vendor${result.total === 1 ? '' : 's'} in ${find.country.toUpperCase()}${
                  find.q.trim() ? ` matching “${find.q.trim()}”` : ''
                }${result.total > result.data.length ? ` — showing the first ${result.data.length}; narrow the search to see others` : ''}.`}
          </p>
          <ul className="pv-list">
            {result.data.map((v) => (
              <CatalogueRow
                key={v.id}
                v={v}
                yours={addedCatalogueIds.has(v.id) || added.has(v.id)}
                adding={adding}
                refused={refused}
                onAdd={() => void add(v)}
              />
            ))}
          </ul>
        </>
      )}
      <Why label="Where these come from">
        <p>
          A list of vendors a person has checked, by two-letter country code. Adding one puts it in your own book;
          nothing is sent to the vendor.
        </p>
      </Why>
    </section>
  );
}

/**
 * One curated catalogue vendor: type, name, place and specialties, and either
 * "In your vendors" or "Add to my vendors". `tag` is the wine search's label.
 */
function CatalogueRow({
  v,
  yours,
  adding,
  refused,
  onAdd,
  tag,
}: {
  v: CatalogueVendorLike;
  yours: boolean;
  adding: string | null;
  refused: string | null;
  onAdd: () => void;
  tag?: string;
}) {
  return (
    <li data-testid={tag ? 'find-wine-row' : 'find-row'} className="pv-found">
      <div style={{ minWidth: 0 }}>
        <span className="pv-row__name">{v.name}</span>
        {tag && (
          <span data-testid="find-wine-tag" style={{ display: 'block', color: 'var(--ink-2)' }}>
            {tag}
          </span>
        )}
        <span className="pv-row__sub">
          {[(v.type && TYPE_WORD[v.type]) ?? v.type, placeOf(v), v.wine_specialties].filter(Boolean).join(' · ') || EM}
        </span>
      </div>
      {yours ? (
        <span className="pv-quiet mdv-arrive">In your vendors</span>
      ) : (
        <ActButton
          tone="none"
          state={adding === v.id ? 'busy' : refused === v.id ? 'failed' : 'idle'}
          failedLabel={`${v.name} was not added`}
          className="pv-btn pv-btn--quiet"
          onClick={onAdd}
          disabled={adding !== null && adding !== v.id}
          aria-label={`Add ${v.name} to my vendors`}
        >
          Add
        </ActButton>
      )}
    </li>
  );
}

/**
 * The name-only wine search on "Find new vendors" (item 48): curated vendors a
 * price sighting ties to ANY vintage of the wine typed, each labelled with how
 * it was seen — "Listed" on their site, "Quoted", or "Invoiced" — and the
 * vintage. Shown above the name/specialty results; never merged into their
 * total, because the two answer different questions.
 */
function CatalogueWineResults({
  find,
  isYours,
  adding,
  refused,
  onAdd,
}: {
  find: CatalogueSearch;
  isYours: (id: string) => boolean;
  adding: string | null;
  refused: string | null;
  onAdd: (v: CatalogueVendorLike) => void;
}) {
  const w = find.wine;
  if (w.status === 'idle') return null;
  const text = find.q.trim();
  const where = find.country.toUpperCase();
  if (w.status === 'loading') {
    return (
      <p role="status" className="pv-quiet">
        Looking for curated vendors in {where} seen pricing a wine matching {quoted(text)}…
      </p>
    );
  }
  if (w.status === 'error') {
    return (
      <p role="alert" data-testid="find-wine-failed" className="pv-note pv-note--bad">
        The wine search could not run ({w.message}). That is a failed search, not a wine no vendor lists.
      </p>
    );
  }
  const which = w.data.query.vintages.length ? `the ${w.data.query.vintages.join(' or ')} vintage` : 'any vintage';
  if (w.data.listers.length === 0) {
    return (
      <p data-testid="find-wine-none" className="pv-quiet">
        No curated vendor in {where} has been seen pricing a wine matching {quoted(text)} ({which}).
      </p>
    );
  }
  return (
    <section aria-label="Vendors seen pricing this wine" style={{ margin: '16px 0 24px' }}>
      <p data-testid="find-wine-basis" className="pv-quiet">
        {w.data.listers.length} curated vendor{w.data.listers.length === 1 ? '' : 's'} in {where} seen pricing a wine
        matching {quoted(text)} — {which}. A price on a vendor’s list is not a sale; each says how it was seen.
      </p>
      <ul className="pv-list">
        {w.data.listers.map((l) => (
          <CatalogueRow
            key={l.vendor.id}
            v={l.vendor}
            yours={isYours(l.vendor.id)}
            adding={adding}
            refused={refused}
            onAdd={() => onAdd(l.vendor)}
            tag={listedTag(l.wines)}
          />
        ))}
      </ul>
    </section>
  );
}
