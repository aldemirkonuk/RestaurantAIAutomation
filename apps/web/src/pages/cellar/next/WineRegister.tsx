/**
 * The wine register — the child the founder actually uses.
 *
 * The verdict says the redesign was rejected for crowding and today's page was
 * liked "where we could see everything". So the breadth is kept in full —
 * every title, every column, search, six filters, sortable headers, two view
 * modes — and the crowding is removed by moving *depth* off the row: a row
 * carries only facts of record, and everything learned about a bottle opens
 * one bottle at a time (BottleLeaf).
 *
 * WHERE it opens changed 2026-09-19 (sketch 121, founder-decided — his own
 * words, "the register buttons open full-page lists, and a bottle opens
 * beside the list"). It used to open in a reading stand ABOVE the full table
 * (`.cl-stand`, still correct for `CatalogueRegister`/`CocktailRegister` —
 * MOTIONS.md's third pass, out of this page's scope). Here it now opens
 * BESIDE a narrowed index of the same filtered list — `.cl-split` below —
 * so a reader can move between titles without losing the record they are
 * reading. The full table/shelf returns the moment nothing is open.
 *
 * Every filter here is built from values that arrived in the data. The legacy
 * Body filter is gone on purpose: `body` was hard-coded to 'medium' for all 442
 * rows, so the control could only ever match everything or nothing
 * (lib/wine-library.ts:32, useWineLibraryPage.ts:204-206).
 */

import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Camera, Search, SlidersHorizontal } from 'lucide-react';
import { Collapse } from '@/components/mudavym/Collapse';
import { PageHead } from '@/components/mudavym/PageHead';
import { SlidingPill } from '@/components/mudavym/SlidingPill';
import { Why } from '@/components/mudavym/Why';
import { useQueryClient } from '@tanstack/react-query';
import { animate, turn } from '../../../lib/mudavym/motion';
import { queryKeys } from '../../../lib/query-keys';
import BottleLeaf from './BottleLeaf';
import { GapRow } from './GapRow';
import PhotographLabel from './PhotographLabel';
import Sift, { ANY } from './Sift';
import { useNearRows } from './useNearRows';
import {
  BOOK_READ_LIMIT,
  useInkOnChange,
  type BottleVM,
  type CellarData,
} from './useCellarNextData';
import { byWhom, count, EM, volume, year } from './cellar-format';
import { sayReference } from './useHouseMoney';
import IsThisTheBottlePanel, { type BottleReading } from './IsThisTheBottlePanel';
import { readingsFrom } from './readings';

/**
 * The menu scanner ships today and its detection half is real (`scanMenuImage`
 * → the orchestrator's 4-layer pipeline). Its *add* half is not: both the
 * scanner tab's approve handler and the legacy page's `onWinesDetected` only
 * move rows around in component state — nothing is written to the library
 * (MenuScannerTab.tsx:160-172, WineLibrary.tsx:1813-1822). So the control here
 * is called "Read a menu", not "add wines", and says exactly what did not
 * happen when it finishes.
 *
 * DISCLOSED EXCEPTION — framer-motion. This is the ONE import on the page that
 * reaches a motion library, and it is deliberate and bounded:
 *
 *  - it is **shipped legacy code**, not new work — `MenuScannerModal.tsx:1` and
 *    `MenuScannerTab.tsx:2` both `import { motion } from 'framer-motion'`
 *    already, and they are outside this page's owned paths;
 *  - there is **no lighter path inside this directory**: dropping the modal
 *    wrapper and rendering `MenuScannerTab` in a Mudavym dialog would not help,
 *    because the tab imports framer-motion itself. Removing it means rebuilding
 *    the scanner, which is a separate piece of work (page note §13.8);
 *  - it is **code-split** (`lazy()`), so nothing about it reaches this page's
 *    first paint or its bundle until an operator opens the scanner;
 *  - it is **not part of this page's motion system**. Every motion CellarNext
 *    owns comes from `lib/mudavym/motion.ts` and is listed in MOTIONS.md; the
 *    scanner's animations are the legacy component's own and are not in that
 *    table, not tuned here, and not claimed as house motion.
 *
 * Its legacy white/indigo chrome inside the İznik page is filed in the page
 * note §9.8 rather than patched over with CSS overrides.
 */
const MenuScannerModal = lazy(() =>
  import('../../../components/wines/MenuScannerModal').then((m) => ({ default: m.MenuScannerModal })),
);

type SortKey = 'name' | 'style' | 'vintage' | 'country' | 'format' | 'list' | 'market' | 'onhand';
type Cellar = 'all' | 'in' | 'out' | 'par';

/** Bottles the shelf view draws at a time. */
const SHELF_STEP = 40;

/**
 * Everything the list can be ordered by. A row shows five of them; the rest is
 * on the bottle's own record, and in the "Sort by" list under Filters.
 */
const COLUMNS: { id: SortKey; label: string; kind: 'figure' | 'word' }[] = [
  { id: 'name', label: 'Bottle', kind: 'word' },
  { id: 'style', label: 'Style', kind: 'word' },
  { id: 'country', label: 'Origin', kind: 'word' },
  { id: 'list', label: 'List', kind: 'figure' },
  { id: 'onhand', label: 'On hand', kind: 'figure' },
  { id: 'vintage', label: 'Vintage', kind: 'figure' },
  { id: 'format', label: 'Format', kind: 'figure' },
  { id: 'market', label: 'Market', kind: 'figure' },
];
const ON_THE_ROW: SortKey[] = ['name', 'style', 'country', 'list', 'onhand'];
const DRAWN = COLUMNS.filter((c) => ON_THE_ROW.includes(c.id));

/** Name's second line: who made it, what of, which year, and the size when it is not the usual 750 ml. */
function underName(b: BottleVM): string {
  return [byWhom(b), b.grape, b.vintage === null ? null : year(b.vintage), b.bottleSizeMl === null || b.bottleSizeMl === 750 ? null : volume(b.bottleSizeMl)]
    .filter(Boolean)
    .join(' · ') || 'unattributed';
}

const isLow = (b: BottleVM) =>
  Boolean(b.cellar) && b.cellar!.thresholdMin !== null && b.cellar!.stockLive <= b.cellar!.thresholdMin;

/** Sort value, or null for unknown. Unknowns sink in BOTH directions. */
function sortValue(b: BottleVM, key: SortKey): string | number | null {
  switch (key) {
    case 'style': return b.style?.toLowerCase() ?? null;
    case 'vintage': return b.vintage;
    case 'country': return b.country?.toLowerCase() ?? null;
    case 'format': return b.bottleSizeMl;
    case 'list': return b.listPrice;
    case 'market': return b.marketPrice;
    case 'onhand': return b.cellar ? b.cellar.stockLive : null;
    default: return b.name.toLowerCase();
  }
}

/**
 * One row of the wine register, which is the only register whose figures MOVE
 * while somebody is looking at them.
 *
 * A stock move arrives on the socket, `useCellarLive` patches the cached row
 * with the figure the event already carried, and this row flashes `ink` —
 * 160ms, one paper step, nothing translating, so a row that changes under the
 * reader's eye does not push the rows below it. The alternative the page had
 * until this pass was to invalidate the query and wait for a whole HTTP round
 * trip before the number changed, which is what "not smooth" meant.
 */
function LiveRow({
  bottle,
  selected,
  stamp,
  row,
  onChoose,
  children,
}: {
  bottle: BottleVM;
  /** Its place in the whole list, drawn or not. */
  row: number;
  selected: boolean;
  stamp: number | undefined;
  onChoose: () => void;
  children: React.ReactNode;
}) {
  const [el, setEl] = useState<HTMLTableRowElement | null>(null);
  useInkOnChange(el, stamp);
  return (
    <tr
      ref={setEl}
      key={bottle.id}
      id={rowElId(bottle.id)}
      data-row={row}
      aria-rowindex={row + 2}
      data-selected={selected}
      data-live={stamp === undefined ? undefined : 'true'}
      tabIndex={0}
      onClick={onChoose}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onChoose();
        }
      }}
    >
      {children}
    </tr>
  );
}

/**
 * A stable DOM id for a bottle's row/card/index-entry, shared across every
 * place one can be chosen from (table row, shelf card, sketch 121's narrowed
 * index) so closing the leaf can return focus to whichever of them opened it
 * — a keyboard reader should not lose their place in a 500-title book.
 */
function rowElId(id: string): string {
  return `wr-row-${id}`;
}

function distinct(bottles: BottleVM[], pick: (b: BottleVM) => string | null): string[] {
  const s = new Set<string>();
  for (const b of bottles) {
    const v = pick(b);
    if (v) s.add(v);
  }
  return [...s].sort((a, z) => a.localeCompare(z));
}

export default function WineRegister({ data }: { data: CellarData }) {
  const [query, setQuery] = useState('');
  const [style, setStyle] = useState('all');
  const [country, setCountry] = useState('all');
  const [region, setRegion] = useState('all');
  const [vintage, setVintage] = useState('all');
  const [format, setFormat] = useState('all');
  const [params, setParams] = useSearchParams();
  const shownBy = params.get('show');
  // Null until somebody chooses (or a link does): what is in the building when there is any, else the whole library.
  const [cellarSaid, setCellarFilter] = useState<Cellar | null>(
    shownBy === 'low' ? 'par' : shownBy === 'all' ? 'all' : shownBy === 'in' ? 'in' : null,
  );
  const [sifting, setSifting] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [asc, setAsc] = useState(true);
  const [shelf, setShelf] = useState(false);
  const [shelved, setShelved] = useState(SHELF_STEP);
  const [openId, setOpenId] = useState<string | null>(() => params.get('wineId'));
  const [lastId, setLastId] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanSaid, setScanSaid] = useState<string | null>(null);
  const [photographing, setPhotographing] = useState(() => params.get('add') === '1');
  /* THE QUEUE THE SCANNER NEVER HAD. Detection was real and the add half did
     not exist anywhere (see the header). The readings are asked about ONE AT A
     TIME — 'Is this the bottle?' — and each answer is its own write. */
  const [readings, setReadings] = useState<BottleReading[]>([]);
  const [carried, setCarried] = useState(0);
  const [turnedAway, setTurnedAway] = useState(0);

  const queryClient = useQueryClient();
  const bottles = data.bottles;
  const held = useMemo(() => (bottles ?? []).filter((b) => b.cellar !== null).length, [bottles]);
  const low = useMemo(() => (bottles ?? []).filter(isLow).length, [bottles]);
  const cellarFilter: Cellar = cellarSaid ?? (held > 0 ? 'in' : 'all');
  // A link followed while this page is open opens its bottle too.
  const linked = params.get('wineId');
  useEffect(() => {
    if (linked) setOpenId(linked);
  }, [linked]);
  const leafRef = useRef<HTMLDivElement | null>(null);

  // "The page turns" — the leaf's own contents when a different bottle is
  // chosen while one is already open. Unchanged by the sketch-121 move: the
  // leaf still turns its own page, it is only positioned beside the index now
  // instead of inside a stand above the table (CSS, `.cl-split-leaf`).
  useEffect(() => {
    if (openId && leafRef.current) {
      animate(
        leafRef.current,
        [{ opacity: 0.2, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }],
        turn,
      );
    }
  }, [openId]);

  // Focus follows the record, both ways, but only across the CLOSED↔OPEN
  // edge — not on every switch between bottles while it stays open, which
  // would wrench focus onto the leaf each time a mouse reader clicks through
  // several rows (`cl-leaf-turn` above already shows the content changed).
  // Opening from closed moves focus INTO the leaf (sketch 121's beside-the-
  // list panel is not a modal, but it is new content a keyboard reader just
  // revealed, and focus should land inside it, not stay on a row that may
  // have scrolled or narrowed away under them). Closing — Esc, or the leaf's
  // own Close button — returns focus to whichever control opened it, by the
  // one id every opener shares (`rowElId`), so a keyboard user never loses
  // their place in a 500-title book.
  const wasOpenRef = useRef(false);
  const lastOpenedIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (openId) {
      setLastId(openId);
      lastOpenedIdRef.current = openId;
      if (!wasOpenRef.current) leafRef.current?.focus();
    } else if (wasOpenRef.current && lastOpenedIdRef.current) {
      document.getElementById(rowElId(lastOpenedIdRef.current))?.focus();
    }
    wasOpenRef.current = openId !== null;
  }, [openId]);

  const facets = useMemo(() => {
    const bs = bottles ?? [];
    return {
      styles: distinct(bs, (b) => b.style),
      countries: distinct(bs, (b) => b.country),
      regions: distinct(bs, (b) => (country === 'all' || b.country === country ? b.region : null)),
      vintages: distinct(bs, (b) => (b.vintage === null ? null : String(b.vintage))).reverse(),
      formats: distinct(bs, (b) => (b.bottleSizeMl === null ? null : String(b.bottleSizeMl))).sort(
        (a, z) => Number(a) - Number(z),
      ),
    };
  }, [bottles, country]);

  const shown = useMemo(() => {
    if (!bottles) return null;
    const q = query.trim().toLowerCase();
    const rows = bottles.filter((b) => {
      if (q) {
        const hay = [b.name, byWhom(b), b.grape, b.region, b.country, b.appellation, b.style]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (style !== 'all' && b.style !== style) return false;
      if (country !== 'all' && b.country !== country) return false;
      if (region !== 'all' && b.region !== region) return false;
      if (vintage !== 'all' && String(b.vintage) !== vintage) return false;
      if (format !== 'all' && String(b.bottleSizeMl) !== format) return false;
      // Unread, no bottle can be placed in the cellar or out of it.
      if (cellarFilter !== 'all' && !data.cellarKnown) return false;
      if (cellarFilter === 'in' && !b.cellar) return false;
      if (cellarFilter === 'out' && b.cellar) return false;
      if (cellarFilter === 'par' && !isLow(b)) return false;
      return true;
    });
    return rows.sort((a, z) => {
      const av = sortValue(a, sortKey);
      const zv = sortValue(z, sortKey);
      if (av === null && zv === null) return a.name.localeCompare(z.name);
      if (av === null) return 1; // unknowns sink in both directions
      if (zv === null) return -1;
      const c =
        typeof av === 'number' && typeof zv === 'number' ? av - zv : String(av).localeCompare(String(zv));
      return asc ? c : -c;
    });
  }, [bottles, query, style, country, region, vintage, format, cellarFilter, sortKey, asc, data.cellarKnown]);

  // A bottle a link names opens whatever the list is narrowed to.
  const open = bottles?.find((b) => b.id === openId) ?? null;
  const keys = useMemo(() => (shown ?? []).map((b) => b.id), [shown]);
  const keepId = openId ?? lastId;
  const keepAt = keepId === null ? -1 : keys.indexOf(keepId);
  const keep = keepAt < 0 ? null : keepAt;
  const table = useNearRows<HTMLTableSectionElement>(keys, 57, keep);
  const index = useNearRows<HTMLDivElement>(keys, 58, keep);
  const choose = (id: string) => setOpenId((cur) => (cur === id ? null : id));
  // Non-toggling close, for the leaf's own Close button and Esc — both always
  // dismiss, they never re-open the same bottle the way clicking its row does.
  const closeLeaf = () => {
    setOpenId(null);
    if (params.has('wineId')) setParams((p) => { p.delete('wineId'); return p; }, { replace: true });
  };
  const toggleSort = (k: SortKey) => {
    if (k === sortKey) setAsc((v) => !v);
    else {
      setSortKey(k);
      setAsc(true);
    }
  };

  const sifted = [style, country, region, vintage, format].filter((v) => v !== 'all').length + (cellarFilter === 'out' ? 1 : 0);
  // This house's own bottles can sit past the part of the library read so far.
  const mine = data.building.wines;
  const beyond = data.bookTruncated && data.cellarKnown && (mine.titles ?? 0) > held;
  const none = data.cellarKnown && !data.cellarError && mine.titles === 0 && held === 0 && !data.bookError;
  // A failed re-read keeps the last rows but says nothing about now: neither an empty answer nor a count is claimed on it.
  const cellarUnread = !data.cellarKnown || Boolean(data.cellarError);
  const byCellar = cellarFilter !== 'all';
  const lowBeyond = Math.max(0, (mine.belowPar ?? 0) - low);
  // A named bottle the book does not hold is said, not ignored.
  const linkedMissing = Boolean(linked && openId === linked && bottles && !open && !data.bookError);
  const nothingShown = (): string => {
    if ((bottles?.length ?? 0) === 0) return 'The book is open and empty — the library holds no titles.';
    if (byCellar && cellarUnread) {
      const what = cellarFilter === 'par' ? 'What is running low' : 'What is in the cellar';
      return data.cellarError ? `${what} is not known: the cellar could not be read.` : `${what} is not known yet: the cellar is still being counted.`;
    }
    const plain = query.trim() === '' && sifted === 0;
    if (cellarFilter === 'par' && plain) {
      if (data.bookTruncated) {
        return lowBeyond > 0
          ? `None in the part of the library read so far. ${count(lowBeyond)} ${lowBeyond === 1 ? 'wine running low is' : 'wines running low are'} further down it.`
          : 'None in the part of the library read so far.';
      }
      if ((mine.parUnset ?? 0) > 0) {
        return mine.parUnset === mine.titles
          ? 'No wine here has a par set, so none can be said to run low.'
          : `No wine with a par set is running low. ${count(mine.parUnset)} ${mine.parUnset === 1 ? 'has' : 'have'} no par set.`;
      }
      return 'Nothing is running low.';
    }
    return data.bookTruncated ? 'No title in the part of the library read so far matches.' : 'No title in the book matches.';
  };
  const clearSifts = () => {
    setQuery('');
    setStyle('all');
    setCountry('all');
    setRegion('all');
    setVintage('all');
    setFormat('all');
    setCellarFilter('all');
  };

  return (
    <div data-testid="wine-register" data-settling={data.booking ? 'true' : undefined}>
      <PageHead
        title="Wines"
        status={
          shown === null ? (data.bookError ? 'Not read just now.' : 'Opening the book…')
          : data.cellarError ? 'What is in the cellar could not be read.'
          : !data.cellarKnown ? 'Counting the cellar…'
          : none ? 'None in your cellar yet.'
          : <><b>{count(mine.titles)}</b> in the cellar · <b className={mine.belowPar ? 'cl-low' : undefined}>{count(mine.belowPar)}</b> running low</>
        }
        more={none ? undefined : (
          <button type="button" className="cl-btn cl-focus" onClick={() => setScanning(true)}>Read a menu</button>
        )}
        action={none ? undefined : (
          <button type="button" className="cl-btn cl-focus" data-main="true" aria-label="Photograph the label" onClick={() => setPhotographing(true)}>
            <Camera size={16} aria-hidden /> Add a bottle
          </button>
        )}
      />

      {none ? (
        <div className="cl-start" data-testid="wine-start" style={{ marginBottom: 24 }}>
          <div>
            <h2>Bring in your first bottle</h2>
            <p>Photograph its label, or open one from the library below.</p>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" className="cl-btn cl-focus" data-main="true" onClick={() => setPhotographing(true)}>
              <Camera size={16} aria-hidden /> Photograph the label
            </button>
            <button type="button" className="cl-btn cl-focus" onClick={() => setScanning(true)}>Read a menu</button>
          </div>
        </div>
      ) : null}

      {/* ── find one: search, whose, filters ─────────────────────────────── */}
      <div className="cl-find">
        <label htmlFor="cl-search" className="cl-sr">
          Search the register
        </label>
        <span className="cl-find__search">
          <Search size={16} aria-hidden />
          <input
            id="cl-search"
            className="cl-field cl-focus"
            type="search"
            placeholder="Find a bottle, producer or grape"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </span>
        <SlidingPill<Cellar>
          ariaLabel="Cellar"
          value={cellarFilter === 'out' ? 'all' : cellarFilter}
          onChange={setCellarFilter}
          options={[
            { value: 'in', label: 'In the cellar', count: cellarUnread ? EM : (mine.titles ?? EM) },
            { value: 'par', label: 'Low', count: cellarUnread ? EM : (mine.belowPar ?? EM) },
            { value: 'all', label: 'Library' },
          ]}
        />
        <button
          type="button"
          className="cl-btn cl-focus"
          aria-expanded={sifting}
          aria-controls="cl-wine-sifts"
          data-on={sifted > 0}
          onClick={() => setSifting((v) => !v)}
        >
          <SlidersHorizontal size={16} aria-hidden /> Filters{sifted > 0 ? ` (${sifted})` : ''}
        </button>
      </div>
      <div id="cl-wine-sifts">
        <Collapse open={sifting}>
          <div className="cl-sifts">
            <Sift
              id="cl-f-style"
              label="Style"
              value={style}
              onChange={setStyle}
              options={[ANY, ...facets.styles.map((v) => ({ value: v, label: v }))]}
            />
            <Sift
              id="cl-f-country"
              label="Country"
              value={country}
              onChange={(v) => {
                setCountry(v);
                setRegion('all');
              }}
              options={[ANY, ...facets.countries.map((v) => ({ value: v, label: v }))]}
            />
            <Sift
              id="cl-f-region"
              label="Region"
              value={region}
              onChange={setRegion}
              options={[ANY, ...facets.regions.map((v) => ({ value: v, label: v }))]}
            />
            <Sift
              id="cl-f-vintage"
              label="Vintage"
              value={vintage}
              onChange={setVintage}
              options={[ANY, ...facets.vintages.map((v) => ({ value: v, label: v }))]}
            />
            <Sift
              id="cl-f-format"
              label="Format"
              value={format}
              onChange={setFormat}
              options={[ANY, ...facets.formats.map((v) => ({ value: v, label: volume(Number(v)) }))]}
            />
            <Sift
              id="cl-f-sort"
              label="Sort by"
              value={sortKey}
              onChange={(v) => toggleSort(v as SortKey)}
              options={COLUMNS.map((c) => ({ value: c.id, label: c.label }))}
            />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '8px 0 4px' }}>
            <button type="button" className="cl-btn cl-focus" aria-pressed={cellarFilter === 'out'} data-on={cellarFilter === 'out'} onClick={() => setCellarFilter(cellarFilter === 'out' ? 'all' : 'out')}>
              Not in the building
            </button>
            <button type="button" className="cl-btn cl-focus" onClick={() => setAsc((v) => !v)}>
              {asc ? 'Lowest first' : 'Highest first'}
            </button>
            <button type="button" className="cl-btn cl-focus" aria-pressed={shelf} data-on={shelf} onClick={() => setShelf((v) => !v)}>
              Shelf view
            </button>
          </div>
        </Collapse>
      </div>
      {/* One line from first paint; its words change in place. */}
      <p className="cl-count" data-testid="wine-register-count" role="status" style={{ margin: '8px 0' }}>
        {shown === null
          ? 'Opening the book…'
          : byCellar && !data.cellarKnown
            ? `${(bottles?.length ?? 0).toLocaleString('en-US')} titles read`
          : `${shown.length.toLocaleString('en-US')} of ${(bottles?.length ?? 0).toLocaleString('en-US')} titles`}
        {data.bookTruncated ? ` · first ${data.bookLimit.toLocaleString('en-US')} read` : ''}
      </p>
      {beyond ? (
        <p className="cl-said" data-testid="wine-beyond" style={{ marginBottom: 12 }}>
          Some of your bottles are further down the library. Load more, below, to see them.
        </p>
      ) : null}
      {linkedMissing ? (
        <p className="cl-said" role="status" data-testid="wine-link-missing" style={{ marginBottom: 12 }}>
          {data.bookTruncated
            ? 'The bottle that link names is not in the part of the library read so far. Load more, below, to look for it.'
            : 'The bottle that link names is not in the library.'}
        </p>
      ) : null}

      {scanSaid ? (
        <p role="status" className="cl-note">
          {scanSaid}
        </p>
      ) : null}
      {scanning ? (
        <Suspense fallback={null}>
          <MenuScannerModal
            isOpen
            onClose={() => setScanning(false)}
            onWinesDetected={(detected: unknown[]) => {
              const n = Array.isArray(detected) ? detected.length : 0;
              const rows = readingsFrom(detected);
              setCarried(0);
              setTurnedAway(0);
              setReadings(rows);
              setScanSaid(
                rows.length === 0
                  ? `The scanner read ${n} ${n === 1 ? 'title' : 'titles'} off that menu and none of them ` +
                      'carried a name and a producer, so there is nothing to ask about. Nothing was written.'
                  : `The scanner read ${n} ${n === 1 ? 'title' : 'titles'} off that menu. ` +
                      `${rows.length} can be asked about one at a time — nothing is written until you answer.`,
              );
              setScanning(false);
              void queryClient.invalidateQueries({ queryKey: queryKeys.wines.all });
            }}
          />
        </Suspense>
      ) : null}

      {/* One reading at a time, and only a "yes" writes: the reading enters the
          library's staging, and no bottle reaches a shelf. */}
      <IsThisTheBottlePanel
        open={readings.length > 0}
        reading={readings[0] ?? null}
        onClose={() => setReadings([])}
        onRejected={() => {
          setTurnedAway((n) => n + 1);
          setReadings((rows) => rows.slice(1));
        }}
        onConfirmed={() => {
          setCarried((n) => n + 1);
          setReadings((rows) => rows.slice(1));
          void queryClient.invalidateQueries({ queryKey: queryKeys.wines.all });
        }}
      />
      {readings.length === 0 && carried + turnedAway > 0 ? (
        <p role="status" className="cl-note" data-testid="cl-reading-tally">
          {`${carried} added to the library, ${turnedAway} turned away. A bottle in the library is ` +
            'not a bottle on a shelf — carrying stock is its own act.'}
        </p>
      ) : null}

      <PhotographLabel
        open={photographing}
        onClose={() => setPhotographing(false)}
        restaurantId={data.activeRestaurantId}
      />

      {/* ── honesty notices ──────────────────────────────────────────────── */}
      {data.bookError ? (
        <div role="alert" className="cl-panel" style={{ display: 'grid', gap: 12, justifyItems: 'start', marginBottom: 12 }}>
          <p className="cl-said">
            The book could not be read ({data.bookError}). It is unread, not empty.
          </p>
          <button type="button" className="cl-btn cl-focus" onClick={data.refetch}>
            Try again
          </button>
        </div>
      ) : null}
      {data.cellarError ? (
        <p role="alert" className="cl-said" style={{ marginBottom: 12 }}>
          The cellar could not be read ({data.cellarError}) —{' '}
          {data.cellarKnown ? '“on hand” below is from the read before it.' : '“on hand” is unknown for every title below, not zero.'}
        </p>
      ) : null}

      {open ? (
        /* The record opens beside a narrowed list (sketch 121). Escape is bound here, not on
           the record alone: after a switch, focus is on the list's row, its sibling. */
        <div
          className="cl-split"
          data-testid="wine-split"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              closeLeaf();
            }
          }}
        >
          <div className="cl-split-grid">
            <div
              className="cl-split-index"
              data-testid="wine-split-index"
              aria-label={`${(shown ?? []).length} ${(shown ?? []).length === 1 ? 'title' : 'titles'}, narrowed to this reading`}
            >
              <div ref={index.listRef} {...index.listProps}>
              {index.parts.map((part) => {
                if ('gap' in part) return <div key={part.at} aria-hidden="true" style={{ height: part.gap }} />;
                const b = shown![part.row];
                return (
                <button
                  key={b.id}
                  data-row={part.row}
                  type="button"
                  id={rowElId(b.id)}
                  className="cl-index-row cl-ink cl-focus"
                  data-selected={b.id === open.id}
                  onClick={() => choose(b.id)}
                >
                  <span className="cl-index-row-name">{b.name}</span>
                  <span className="cl-dim cl-index-row-meta">
                    <span>{year(b.vintage)}</span>
                    <span className="cl-num">
                      {b.cellar ? (
                        <span className={isLow(b) ? 'cl-low' : undefined}>
                          {b.cellar.stockLive}<span className="cl-sr"> on hand</span>
                          {isLow(b) ? (b.cellar.stockLive === 0 ? ', none left' : ' low') : null}
                        </span>
                      ) : sayReference(b.listPrice, false)}
                    </span>
                  </span>
                </button>
                );
              })}
              </div>
            </div>
            <div
              ref={leafRef}
              className="cl-split-leaf cl-focus"
              tabIndex={-1}
              aria-label={`${open.name} record`}
            >
              <BottleLeaf
                bottle={open}
                providers={data.providers}
                vendorsError={data.vendorsError}
                restaurantId={data.activeRestaurantId}
                onClose={closeLeaf}
              />
            </div>
          </div>
        </div>
      ) : (
        /* ── the register itself ──────────────────────────────────────── */
        <div>
          {shown === null ? (
            <div className="cl-frame" data-testid="wine-wait" data-wait={data.bookError ? undefined : 'true'} style={{ padding: 16 }}>
              <p className="cl-said">{data.bookError ? 'The register is unread.' : 'Opening the book…'}</p>
            </div>
          ) : shown.length === 0 ? (
            <div className="cl-start">
              <p style={{ margin: 0 }} data-testid="wine-none-shown">{nothingShown()}</p>
              {(bottles?.length ?? 0) > 0 ? (
                <button type="button" className="cl-btn cl-focus" onClick={clearSifts}>Show every title</button>
              ) : null}
            </div>
          ) : shelf ? (
            <div className="cl-shelf">
              {shown.slice(0, shelved).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  id={rowElId(b.id)}
                  className="cl-bottle cl-ink cl-focus"
                  data-selected={b.id === openId}
                  onClick={() => choose(b.id)}
                >
                  <span className="cl-name">{b.name}</span>
                  <span className="cl-dim" style={{ fontSize: 12 }}>
                    {[byWhom(b), b.style].filter(Boolean).join(' · ') || 'unattributed'}
                  </span>
                  <span className="cl-num" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                    <span>{year(b.vintage)}</span>
                    <span>{sayReference(b.listPrice, false)}</span>
                    <span>{b.cellar ? `${b.cellar.stockLive} on hand` : EM}</span>
                  </span>
                </button>
              ))}
              {shelved < shown.length ? (
                <button type="button" className="cl-btn cl-focus" onClick={() => setShelved((n) => n + SHELF_STEP)}>
                  Show {Math.min(SHELF_STEP, shown.length - shelved)} more
                </button>
              ) : null}
            </div>
          ) : (
            <div className="cl-frame">
              <table className="cl-table cl-rows" aria-rowcount={shown.length + 1}>
                <thead>
                  <tr>
                    {DRAWN.map((c) => (
                      <th
                        key={c.id}
                        className={c.id === 'onhand' ? 'cl-col-onhand' : undefined}
                        style={{ textAlign: c.kind === 'figure' ? 'right' : 'left' }}
                      >
                        <button
                          type="button"
                          className="cl-focus"
                          onClick={() => toggleSort(c.id)}
                          aria-label={`Sort by ${c.label}`}
                          style={{
                            background: 'none',
                            border: 0,
                            padding: 0,
                            font: 'inherit',
                            cursor: 'pointer',
                            color: sortKey === c.id ? 'var(--seal-deep)' : 'inherit',
                          }}
                        >
                          {c.label}
                          {sortKey === c.id ? (asc ? ' ▲' : ' ▼') : ''}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody ref={table.listRef} {...table.listProps}>
                  {table.parts.map((part) => {
                    if ('gap' in part) return <GapRow key={part.at} height={part.gap} cols={DRAWN.length} />;
                    const b = shown[part.row];
                    return (
                    <LiveRow
                      key={b.id}
                      row={part.row}
                      bottle={b}
                      selected={b.id === openId}
                      stamp={
                        b.cellar ? data.live.touched[b.cellar.inventoryId] : undefined
                      }
                      onChoose={() => choose(b.id)}
                    >
                      <td>
                        <span className="cl-name">{b.name}</span>
                        <span className="cl-sub">{underName(b)}</span>
                      </td>
                      <td>{b.style ?? <span className="cl-dim">{EM}</span>}</td>
                      <td>{[b.region, b.country].filter(Boolean).join(', ') || <span className="cl-dim">{EM}</span>}</td>
                      <td className="cl-num">{sayReference(b.listPrice, false)}</td>
                      <td className="cl-num cl-col-onhand" data-key="true">
                        {!data.cellarKnown ? (
                          <span className="cl-dim">{EM}</span>
                        ) : b.cellar ? (
                          <span className={isLow(b) ? 'cl-low' : 'cl-name'}>
                            {b.cellar.stockLive}
                            {isLow(b) ? <span className="cl-sub">{b.cellar.stockLive === 0 ? 'none left' : 'low'}</span> : null}
                          </span>
                        ) : (
                          <span className="cl-small">not in the cellar</span>
                        )}
                      </td>
                    </LiveRow>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {data.bookTruncated ? (
        <button
          type="button"
          className="cl-btn cl-focus"
          style={{ marginTop: 16 }}
          disabled={data.loadingMoreBook}
          aria-busy={data.loadingMoreBook}
          onClick={data.loadMoreBook}
          data-testid="wine-register-load-more"
        >
          {data.loadingMoreBook ? 'Reading more…' : `Load ${BOOK_READ_LIMIT} more`}
        </button>
      ) : null}

      {/* The library's prices name no currency, so none is printed beside them. */}
      <div style={{ marginTop: 16, visibility: shown === null && !data.bookError ? 'hidden' : undefined }}>
        <Why label="About these prices and counts">
          <p data-testid="wine-reference-note">
            List and Market are the wine library’s reference prices, not this
            house’s. Their rows name no currency, so none is printed beside them.
          </p>
          {data.booking ? null : (
            <p data-testid="wine-live-note">
              {data.live.lastApplyMs === null
                ? 'Stock moves arrive as they happen and are written straight into the row that changed. Nothing has moved since this page opened, so no time has been measured.'
                : `A stock move landed and was on screen ${data.live.lastApplyMs} ms later — measured in this tab, from the event to the painted frame.`}
            </p>
          )}
        </Why>
      </div>
    </div>
  );
}
