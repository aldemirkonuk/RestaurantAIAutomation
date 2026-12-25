/**
 * A register of the cellar that is not the wine register — beer, whisky,
 * spirits, non-alcoholic, soft drinks — as a real register: searchable,
 * sortable, filterable, and carrying THE HOUSE'S OWN RECORD on every row.
 *
 * WHAT THIS REPLACES, AND WHY IT WAS WRONG
 * ----------------------------------------
 * Two builds ago this file said "the table exists and nothing serves it". One
 * build ago it said "the table is served, but `public.beverages` has no
 * `restaurant_id`, so nothing here is yours". Both were true. Both left a
 * whisky bar opening `/whiskey` looking at 211 strangers' bottles and none of
 * its own — a reference shelf wearing a register's clothes.
 *
 * DESIGN-FOUNDATION.md §6 names the answer for this page, and marks it *now*:
 * **the house's own record on every bottle — first bought, what we have paid,
 * what we poured, who quoted it.** So the spine is inverted. The house's own
 * books come first (`house_beverage_ledger`, migration 20260903120000, over
 * menu_items · procurement_document_lines · procurement_order_items ·
 * vendor_price_observations · the till's own record: `pos_checks.items` plus
 * the queued `pos_unresolved_lines` no check holds, ADR 0301), and the shared
 * catalogue is the lookup laid over them — not the other way round.
 *
 * THE THREE KINDS OF ROW, EACH A DIFFERENT SENTENCE
 *
 *   ours + catalogued  — the full record, with ABV and format from the library.
 *   ours only          — the full record and no catalogue entry. Still ours: a
 *                        bottle nobody catalogued is not a bottle nobody bought.
 *   catalogue only     — browsable reference, labelled as belonging to nobody.
 *
 * WHAT IS STILL WITHHELD, AND SAYS SO
 * -----------------------------------
 * Stocking. Every quantity path in the schema is keyed on `master_wine_id`, so
 * a keg has no stock row to write to; the "Count into the cellar" control is
 * rendered, disabled, with the gateway's own sentence beneath it. That is
 * OD-113, and it is a decision the founder has not made rather than a feature
 * nobody built.
 *
 * AND THIS PAGE IS NOT A SECOND SOURCE OF TRUTH. The menu-scenarios study
 * (§b.3) is explicit: the declared register set is Settings' job, and any other
 * surface "may display it and flag disagreement, never hold a competing copy".
 * This register reads `menu_items`; it never writes one.
 */

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, ChevronDown, Search, SlidersHorizontal } from 'lucide-react';
import { Arriving, SkeletonRows } from '@/components/mudavym';
import { Collapse } from '@/components/mudavym/Collapse';
import { PageHead } from '@/components/mudavym/PageHead';
import { SlidingPill } from '@/components/mudavym/SlidingPill';
import { Why } from '@/components/mudavym/Why';
import { animate, turn } from '../../../lib/mudavym/motion';
import { lazyWithRefresh } from '../../../lib/lazyWithRefresh';
import { LoadBoundary } from '../../inventory/next/LazyPanels';
import ColumnMenu from './ColumnMenu';
import HouseRecordLeaf from './HouseRecordLeaf';
import RegisterNotice from './NeedsItemsNotice';
import RegisterEvidenceLine from './RegisterEvidenceLine';
import RowExpander from './RowExpander';
import SeriesPanel from './SeriesPanel';
import {
  BOOK_LABEL,
  BOOK_ORDER,
  REGISTER_TITLE,
  count,
  noHouseRowsLine,
  type HouseBookId,
  type RegisterId,
} from './cellar-format';
import { columnsFor, type CellarColumn } from './cellar-columns';
import { GapRow } from './GapRow';
import Sift, { ANY } from './Sift';
import { useNearRows } from './useNearRows';
import { cellFor, sortValueFor } from './registerCells';
import { REGISTER_SOURCE } from './registerShapes';
import {
  useRegister,
  useRowRecord,
  type CellarData,
  type RegisterVM,
} from './useCellarNextData';

type Scope = 'all' | 'ours' | 'catalogue';

/** Columns that wait in the list under the table: the opened row says all three. */
const QUIET = ['first', 'quote', 'origin'];
type MatchFilter = 'all' | 'exact' | 'contains' | 'none';

/** Where a column menu was opened from, so it can be drawn there. */
interface MenuAt {
  column: CellarColumn;
  x: number;
  y: number;
}

/** Which cell's series is open: one row, one column. */
interface OpenSeries {
  label: string;
  column: CellarColumn;
}

/* ── the register head: whose register this is, and how it was decided ───── */

/** The register's name, how much of it is this house's, and what stands behind it. */
function Head({ id, readout, status }: {
  id: RegisterId;
  readout: CellarData['registers'];
  status?: ReactNode;
}) {
  const r = readout?.registers.find((x) => x.id === id);
  const notices = Boolean(r?.needsEvidence) || (r?.carried === false && (r?.strandedItems ?? 0) > 0);
  return (
    <>
      {/* The cocktail list draws its own head: its one action opens a form that lives there. */}
      {id === 'cocktails' ? null : <PageHead title={REGISTER_TITLE[id]} status={status} />}
      {notices ? (
        <div style={{ marginBottom: 16 }}>
          {r?.needsEvidence ? <RegisterNotice registers={[id]} /> : null}
          {r?.carried === false && (r?.strandedItems ?? 0) > 0 ? (
            <RegisterNotice kind="stranded" registers={[id]} counts={{ [id]: r.strandedItems }} />
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** What this register is and how the house came to carry it: read when somebody wonders. */
function About({ id, readout, children }: { id: RegisterId; readout: CellarData['registers']; children?: ReactNode }) {
  const r = readout?.registers.find((x) => x.id === id);
  return (
    <Why label="Where this list comes from">
      <p>{REGISTER_SOURCE[id].oneLine}</p>
      {r ? (
        <>
          <p>{r.basis}</p>
          <RegisterEvidenceLine evidence={r.evidence} confidence={r.confidence} />
        </>
      ) : null}
      {children}
    </Why>
  );
}

/* ── the four states of the two reads, each a different sentence ────────── */

/** A read that failed is said where the list is, never folded away. */
function Unread({ data }: { data: RegisterVM }) {
  return (
    <>
      {!data.house.readable ? (
        <p className="cl-said" role="alert" data-testid="house-unread">
          <AlertTriangle size={14} aria-hidden style={{ verticalAlign: '-2px', marginRight: 8 }} />
          This house’s own record could not be read{data.house.reason ? ` — ${data.house.reason}` : ''}.
          Every “our record” below is unknown, not empty.
        </p>
      ) : null}
      {!data.catalogue.readable ? (
        <p className="cl-said" role="alert" data-testid="catalogue-unread">
          <AlertTriangle size={14} aria-hidden style={{ verticalAlign: '-2px', marginRight: 8 }} />
          The shared catalogue could not be read
          {data.catalogue.reason ? ` (${data.catalogue.reason})` : ''}. What is below is this
          house’s own record alone.
        </p>
      ) : null}
      {data.house.truncated ? (
        <p className="cl-said" data-testid="house-truncated">
          Only the first {data.house.limit} products of this house’s books are read; they hold more.
        </p>
      ) : null}
    </>
  );
}

function SourceNotes({ data }: { data: RegisterVM }) {
  return (
    <>
      <p>
        {data.catalogue.servedByThisTable
          ? `Catalogue read on beverage_type in (${data.catalogue.matchedTypes.join(', ')}).`
          : data.catalogue.reason ?? 'The shared catalogue cannot answer for this register.'}{' '}
        {data.catalogue.truncated
          ? `That read is capped at ${data.catalogue.limit} rows and came back full, so the catalogue is larger than what is shown.`
          : null}
      </p>
      <p>
        {data.house.readable
          ? `${count(data.counts.houseRows)} of these rows are this house’s own, assembled from its menu, invoices, orders, quotes and till lines.`
          : null}{' '}
        {data.counts.matchedLoosely > 0
          ? `${count(data.counts.matchedLoosely)} reached the catalogue by the weaker rule and are marked.`
          : null}
      </p>
      {data.unregistered.length > 0 ? (
        <p data-testid="unregistered">
          {count(data.unregistered.length)}{' '}
          {data.unregistered.length === 1 ? 'line' : 'lines'} in this house’s books
          belong to no register this build knows —{' '}
          {data.unregistered.slice(0, 4).map((u) => u.label).join(', ')}
          {data.unregistered.length > 4 ? ', and others' : ''}. They are counted
          nowhere rather than folded into a neighbouring register.
        </p>
      ) : null}
      <p>{data.scopeNote}</p>
    </>
  );
}

/* ── the register ───────────────────────────────────────────────────────── */

// The cocktail register and everything only it uses (the recipe sheet, swap, import, the cards) is its own file: /wines,
// /beer, /whiskey and /cellar never ask for it (r113 drinks-g7).
const CocktailRegister = lazyWithRefresh(() => import('./CocktailRegister'));

/** What the cocktail list says in its own place when its file could not load (ADR 0020). */
export const COCKTAILS_LOAD_FAILED = 'The cocktail list could not be opened. Check the connection, then reload the page.';

/**
 * The room held while the cocktail file loads: the head and a frame, so the list reading in moves nothing. Plain text, no fade, no spinner (ADR 0112).
 */
function CocktailsOpening() {
  return (
    <div className="cl-cocktails" data-testid="cocktails-opening">
      <PageHead title="Cocktails" status={<span role="status">Opening the cocktail list…</span>} />
      <div className="cl-frame" data-wait="true" aria-hidden="true" />
    </div>
  );
}

export default function CatalogueRegister({
  id,
  data,
}: {
  id: RegisterId;
  data: CellarData;
}) {
  const [query, setQuery] = useState('');
  // Null until somebody chooses: this house's own lines when it has any, else the whole list.
  const [scopeSaid, setScope] = useState<Scope | null>(null);
  const [sifting, setSifting] = useState(false);
  const [book, setBook] = useState<string>('all');
  const [type, setType] = useState('all');
  const [match, setMatch] = useState<MatchFilter>('all');
  const [sortKey, setSortKey] = useState<string>('books');
  const [asc, setAsc] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(QUIET));
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [series, setSeries] = useState<OpenSeries | null>(null);
  const leafRef = useRef<HTMLDivElement | null>(null);

  // The column vocabulary for THIS register. Columns whose source has no
  // writer are off by default and offered from the header menu with the
  // measured reason beside them — never drawn as a file of em dashes.
  const vocabulary = useMemo(() => columnsFor(id), [id]);
  const columns = useMemo(
    () => vocabulary.filter((c) => (c.on && !hidden.has(c.id)) || (!c.on && hidden.has(`show:${c.id}`))),
    [vocabulary, hidden],
  );

  const register = useRegister(id);
  const reg = register.data;
  const scope: Scope = scopeSaid ?? ((reg?.counts.houseRows ?? 0) > 0 ? 'ours' : 'all');

  // One read serves both the expanded row and the series a cell opens, because
  // both are the same question about the same line. Opening a row therefore
  // costs one request, and opening a cell on that row costs none.
  const openedRow = (reg?.rows ?? []).find((r) => r.key === openKey) ?? null;
  const record = useRowRecord(series?.label ?? openedRow?.name ?? null);

  const openSeriesFor = useCallback((label: string, column: CellarColumn) => {
    // A column with no series does not open one; the header menu says so
    // rather than opening an empty panel that looks like a failure.
    if (column.series === null) return;
    setSeries({ label, column });
    setMenu(null);
  }, []);

  // "The page turns" — the stand's contents change when another row is opened.
  useEffect(() => {
    if (openKey && leafRef.current) {
      animate(
        leafRef.current,
        [{ opacity: 0.2, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }],
        turn,
      );
    }
  }, [openKey]);

  const types = useMemo(() => {
    const s = new Set<string>();
    for (const r of reg?.rows ?? []) if (r.catalogue?.beverageType) s.add(r.catalogue.beverageType);
    return [...s].sort((a, z) => a.localeCompare(z));
  }, [reg]);

  const shown = useMemo(() => {
    if (!reg) return null;
    const q = query.trim().toLowerCase();
    const rows = reg.rows.filter((r) => {
      if (q) {
        const hay = [r.name, r.producer, r.catalogue?.beverageType, r.catalogue?.region, r.catalogue?.country]
          .filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (scope === 'ours' && r.house === null) return false;
      if (scope === 'catalogue' && r.house !== null) return false;
      if (book !== 'all' && !(r.house?.books ?? []).includes(book as HouseBookId)) return false;
      if (type !== 'all' && r.catalogue?.beverageType !== type) return false;
      if (match === 'exact' && r.catalogue?.matchedBy !== 'exact') return false;
      if (match === 'contains' && r.catalogue?.matchedBy !== 'contains') return false;
      if (match === 'none' && r.catalogue !== null) return false;
      return true;
    });
    return rows.sort((a, z) => {
      const av = sortValueFor(a, sortKey);
      const zv = sortValueFor(z, sortKey);
      if (av === null && zv === null) return a.name.localeCompare(z.name);
      if (av === null) return 1; // unknowns sink in both directions
      if (zv === null) return -1;
      const c = typeof av === 'number' && typeof zv === 'number'
        ? av - zv
        : String(av).localeCompare(String(zv));
      return asc ? c : -c;
    });
  }, [reg, query, scope, book, type, match, sortKey, asc]);

  const keys = useMemo(() => (shown ?? []).map((r) => r.key), [shown]);
  const openAt = openKey === null ? -1 : keys.indexOf(openKey);
  const near = useNearRows<HTMLTableSectionElement>(keys, 56, openAt < 0 ? null : openAt);

  // Cocktails are the one register a house can WRITE, and their columns are a
  // recipe's, not a bottle's — so they get their own component rather than a
  // pile of conditionals in this one.
  if (id === 'cocktails') {
    return (
      <div data-testid="catalogue-cocktails">
        <Head id={id} readout={data.registers} />
        {/* The held room is the register's own first paint (its note, its strip), so the list landing moves nothing; plain text, no fade (ADR 0112). */}
        <LoadBoundary onFail={COCKTAILS_LOAD_FAILED}>
          <Suspense fallback={<CocktailsOpening />}>
            <CocktailRegister register={reg} registerLoading={register.loading} />
          </Suspense>
        </LoadBoundary>
        <About id={id} readout={data.registers} />
      </div>
    );
  }

  const toggleSort = (k: string) => {
    if (k === sortKey) setAsc((v) => !v);
    else {
      setSortKey(k);
      // Words read forwards, figures read biggest-first: the answer somebody
      // sorting by Paid wants is the most expensive line, not the cheapest.
      const col = vocabulary.find((c) => c.id === k);
      setAsc(col?.kind === 'word');
    }
  };
  const open = shown?.find((r) => r.key === openKey) ?? null;
  const sifted = [book, type, match].filter((v) => v !== 'all').length;

  return (
    <div data-testid={`catalogue-${id}`}>
      <Head
        id={id}
        readout={data.registers}
        status={
          register.loading ? 'Reading this house’s books…'
          : !reg ? 'Not read just now.'
          : !reg.house.readable ? 'This house’s own record was not read.'
          : reg.counts.houseRows === 0 ? 'None of yours yet. The shared catalogue is below.'
          : `${count(reg.counts.houseRows)} on this house’s books`
        }
      />

      {register.loading ? (
        <div data-testid="register-loading">
          <Arriving ready={false} label="Reading this house’s books, and the shared catalogue…" shape={<SkeletonRows rows={10} rowHeight={56} />}>
            {null}
          </Arriving>
        </div>
      ) : register.error || !reg ? (
        <p className="cl-said" role="alert" data-testid="register-error">
          <AlertTriangle size={13} aria-hidden style={{ verticalAlign: '-2px', marginRight: 5 }} />
          The {REGISTER_TITLE[id].toLowerCase()} register could not be read
          {register.error ? ` (${register.error})` : ''}. This is unread, not empty
          — an empty table here would say this house pours none, which is a claim
          nothing on this page can support.{' '}
          <button type="button" className="cl-btn cl-focus" onClick={register.refetch}>
            Try again
          </button>
        </p>
      ) : (
        <>
          {/* ── the control rail ─────────────────────────────────────────── */}
          <div className="cl-find">
            <label htmlFor="cl-r-search" className="cl-sr">Search this register</label>
            <span className="cl-find__search">
              <Search size={16} aria-hidden />
              <input
                id="cl-r-search"
                className="cl-field cl-focus"
                type="search"
                placeholder="Find a bottle or a producer"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </span>
            <SlidingPill<Scope>
              ariaLabel="Whose"
              value={scope}
              onChange={setScope}
              options={[
                { value: 'ours', label: 'Ours', count: reg.counts.houseRows },
                { value: 'catalogue', label: 'Catalogue' },
                { value: 'all', label: 'All', count: reg.counts.total },
              ]}
            />
            <button
              type="button"
              className="cl-btn cl-focus"
              aria-expanded={sifting}
              aria-controls="cl-r-sifts"
              data-on={sifted > 0}
              onClick={() => setSifting((v) => !v)}
            >
              <SlidersHorizontal size={16} aria-hidden /> Filters{sifted > 0 ? ` (${sifted})` : ''}
            </button>
          </div>
          <div id="cl-r-sifts">
            <Collapse open={sifting}>
              <div className="cl-sifts">
                <Sift
                  id="cl-r-book" label="In" value={book} onChange={setBook}
                  options={[ANY, ...BOOK_ORDER.map((b) => ({ value: b, label: BOOK_LABEL[b] }))]}
                />
                <Sift
                  id="cl-r-type" label="Type" value={type} onChange={setType}
                  options={[ANY, ...types.map((t) => ({ value: t, label: t }))]}
                />
                <Sift
                  id="cl-r-match" label="Match" value={match}
                  onChange={(v) => setMatch(v as MatchFilter)}
                  options={[
                    { value: 'all', label: 'Any' },
                    { value: 'exact', label: 'Exact' },
                    { value: 'contains', label: 'Loose' },
                    { value: 'none', label: 'Not catalogued' },
                  ]}
                />
                <Sift
                  id="cl-r-sort" label="Sort by" value={sortKey} onChange={toggleSort}
                  options={columns.map((x) => ({ value: x.id, label: x.label }))}
                />
              </div>
            </Collapse>
          </div>
          <p className="cl-count" role="status" style={{ margin: '8px 0' }}>
            {count(shown?.length ?? null)} of {count(reg.counts.total)}
            {reg.catalogue.truncated ? ' · the catalogue holds more than is read' : ''}
          </p>
          {shown && shown.length > 0 && columns.some((c) => c.id === 'books') ? (
            <p className="cl-count cl-desk-only" data-testid="book-marks-key">
              Marks: {BOOK_ORDER.map((b) => BOOK_LABEL[b]).join(', ')}
            </p>
          ) : null}

          <Unread data={reg} />

          {/* ── the register itself ──────────────────────────────────────── */}
          <div style={{ marginTop: 8 }}>
            {shown === null || shown.length === 0 ? (
              <p className="cl-said cl-dim" data-testid="register-empty">
                {reg.counts.total === 0
                  ? noHouseRowsLine(id)
                  : 'No row in this register matches this reading. Widen the filters.'}
              </p>
            ) : (
              <div className="cl-frame">
                <table className="cl-table cl-rows" aria-rowcount={shown.length + 1}>
                  <thead>
                    <tr>
                      {columns.map((c) => (
                        <th
                          key={c.id}
                          style={{ textAlign: c.kind === 'figure' ? 'right' : 'left' }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setMenu({ column: c, x: e.clientX, y: e.clientY });
                          }}
                        >
                          <span
                            style={{
                              display: 'inline-flex',
                              gap: 3,
                              alignItems: 'center',
                              flexDirection: c.kind === 'figure' ? 'row-reverse' : 'row',
                            }}
                          >
                            <button
                              type="button"
                              className="cl-focus"
                              onClick={() => toggleSort(c.id)}
                              aria-label={`Sort by ${c.label}`}
                              style={{
                                background: 'none', border: 0, padding: 0, font: 'inherit',
                                cursor: 'pointer',
                                color: sortKey === c.id ? 'var(--seal-deep)' : 'inherit',
                              }}
                            >
                              {c.label}
                              {sortKey === c.id ? (asc ? ' \u25B2' : ' \u25BC') : ''}
                            </button>
                            {/* Right-click's keyboard- and touch-reachable twin.
                                Right-click alone would put the column's own
                                account behind a gesture a keyboard cannot make. */}
                            <button
                              type="button"
                              className="cl-caret cl-focus"
                              aria-haspopup="menu"
                              aria-label={`What ${c.label} is, and how to sort it`}
                              onClick={(e) => {
                                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                                setMenu({ column: c, x: r.left, y: r.bottom + 4 });
                              }}
                            >
                              <ChevronDown size={11} aria-hidden />
                            </button>
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody ref={near.listRef} {...near.listProps}>
                    {near.parts.flatMap((part) => {
                      if ('gap' in part) return [<GapRow key={part.at} height={part.gap} cols={columns.length} />];
                      const r = shown[part.row];
                      return [
                      <tr
                        key={r.key}
                        data-row={part.row}
                        aria-rowindex={part.row + 2}
                        aria-expanded={r.key === openKey}
                        data-selected={r.key === openKey}
                        data-ours={r.house !== null ? 'true' : 'false'}
                        tabIndex={0}
                        onClick={() => setOpenKey((k) => (k === r.key ? null : r.key))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setOpenKey((k) => (k === r.key ? null : r.key));
                          }
                        }}
                      >
                        {columns.map((c) => (
                          <td
                            key={c.id}
                            data-key={c.id === 'sold' ? 'true' : undefined}
                            data-label={c.id === 'sold' ? 'sold' : undefined}
                            className={c.kind === 'figure' ? 'cl-num' : undefined}
                            style={{ textAlign: c.kind === 'figure' ? 'right' : 'left' }}
                            data-series={c.series !== null ? 'true' : undefined}
                            title={
                              c.series === null
                                ? undefined
                                : `Double-click for ${c.label.toLowerCase()} — the whole record behind this line`
                            }
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              openSeriesFor(r.name, c);
                            }}
                            onContextMenu={(e) => {
                              if (c.series === null) return;
                              e.preventDefault();
                              e.stopPropagation();
                              openSeriesFor(r.name, c);
                            }}
                          >
                            {cellFor(r, c.id)}
                          </td>
                        ))}
                      </tr>,
                      r.key === openKey ? (
                        /* THE DROPDOWN THE FOUNDER NAMED. `/inventory`'s row
                           expansion opens IN PLACE and "shows everything you
                           need to see" (MAKEOVER-VERDICTS.md:66-72); this is
                           that shape, with the cards this register's books can
                           actually fill and the two it cannot drawn as
                           withheld rather than dropped. */
                        <tr key={`${r.key}-open`} className="cl-openrow" data-under="true">
                          <td colSpan={columns.length}>
                            <div ref={leafRef} className="cl-stack">
                              <HouseRecordLeaf
                                row={r}
                                stockingReason={reg.stocking.reason}
                                onClose={() => setOpenKey(null)}
                              />
                              <RowExpander
                                row={r}
                                register={id}
                                record={record.data}
                                loading={record.loading}
                                error={record.error}
                                stockingReason={reg.stocking.reason}
                                onOpenSeries={(b) => {
                                  const col =
                                    vocabulary.find((c) => c.series === b) ?? null;
                                  if (col !== null) openSeriesFor(r.name, col);
                                }}
                              />
                            </div>
                          </td>
                        </tr>
                      ) : null,
                      ];
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* ── the series behind a cell: the graph, then the ledger ─────── */}
          {series !== null ? (
            <div style={{ marginTop: 16 }}>
              <SeriesPanel
                label={series.label}
                columnLabel={series.column.label}
                columnId={series.column.id}
                book={series.column.series}
                record={record.data}
                loading={record.loading}
                error={record.error}
                onClose={() => setSeries(null)}
              />
            </div>
          ) : null}

          {menu !== null ? (
            <ColumnMenu
              column={menu.column}
              at={{ x: menu.x, y: menu.y }}
              sorted={sortKey === menu.column.id ? (asc ? 'asc' : 'desc') : null}
              onSort={(dir) => {
                setSortKey(menu.column.id);
                setAsc(dir === 'asc');
                setMenu(null);
              }}
              onOpenSeries={
                menu.column.series !== null && open !== null
                  ? () => openSeriesFor(open.name, menu.column)
                  : null
              }
              onHide={
                menu.column.on
                  ? () => {
                      setHidden((h) => new Set([...h, menu.column.id]));
                      setMenu(null);
                    }
                  : null
              }
              onClose={() => setMenu(null)}
            />
          ) : null}

          {/* Columns this register knows about and does not draw, each with the
              measured reason. An operator can turn one on and get the em dash
              WITH its explanation — which is a decision, not a blank cell. */}
          {vocabulary.some((c) => !columns.includes(c)) ? (
            <details className="cl-fold" data-testid="register-more-columns" style={{ marginTop: 24 }}>
              <summary className="cl-focus">
                More columns <small>{vocabulary.length - columns.length}</small>
              </summary>
              <ul style={{ paddingLeft: 0, listStyle: 'none' }}>
                {vocabulary
                  .filter((c) => !columns.includes(c))
                  .map((c) => (
                    <li key={c.id} style={{ marginBottom: 12 }}>
                      <button
                        type="button"
                        className="cl-btn cl-focus"
                        onClick={() =>
                          setHidden((h) => {
                            const next = new Set(h);
                            next.delete(c.id);
                            if (!c.on) next.add(`show:${c.id}`);
                            return next;
                          })
                        }
                      >
                        {c.label}
                      </button>{' '}
                      <span className="cl-dim" style={{ fontSize: 12 }}>
                        {c.why || c.meaning}
                        {c.fill ? ` (${c.fill})` : ''}
                      </span>
                    </li>
                  ))}
              </ul>
              {/* A phone draws no column heads, so what each drawn figure means is read here. */}
              <dl className="cl-phone-only" style={{ marginBottom: 0 }}>
                {columns.map((c) => (
                  <div key={c.id} style={{ marginBottom: 8 }}>
                    <dt style={{ fontWeight: 600 }}>{c.label}</dt>
                    <dd className="cl-dim" style={{ margin: 0 }}>{c.meaning}</dd>
                  </div>
                ))}
              </dl>
            </details>
          ) : null}

          <About id={id} readout={data.registers}><SourceNotes data={reg} /></About>
        </>
      )}
    </div>
  );
}
