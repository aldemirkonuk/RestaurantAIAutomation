/**
 * The front matter of the cellar book: the registers THIS house carries, and
 * what the building holds tonight.
 *
 * SECOND PASS, 2026-09-03. The four registers used to be a global constant, so
 * a non-alcoholic house was shown an empty whiskey programme — presence
 * asserted where there was none, then reported as emptiness. The set is now the
 * house's own (`GET /cellar/:rid/registers`), and the surface renders four
 * different screens for four genuinely different states:
 *
 *   confirmed / manual — the house said so. Its registers, and no others.
 *   inferred           — read from this house's own cellar and menu, unconfirmed.
 *   unknown            — nothing to read it off. ALL SEVEN are shown, greyed,
 *                        with the ask — because hiding six registers from a
 *                        house nobody has asked is the same lie in reverse.
 *   unread             — the readout failed. Words, and the wine register only,
 *                        which is the one this page can serve without it.
 */

import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ChevronRight } from 'lucide-react';
import { PageHead } from '@/components/mudavym/PageHead';
import { Why } from '@/components/mudavym/Why';
import { springs, tally, useReducedMotion } from '../../../lib/mudavym/motion';
import RegisterNotice from './NeedsItemsNotice';
import {
  EM,
  REGISTER_ORDER,
  REGISTER_TITLE,
  count,
  decidedLine,
  parentView,
  registerHref,
  type RegisterId,
} from './cellar-format';
import { REGISTER_SOURCE } from './registerShapes';
import {
  BOOK_READ_LIMIT,
  useCellarSettings,
  type CellarData,
  type GazetteerMeasureId,
  type RegisterReadoutVM,
} from './useCellarNextData';
import FloorStrip from './FloorStrip';
import UnplacedMenuLines from './UnplacedMenuLines';
import WholeCellar from './WholeCellar';

/**
 * Every measure "In the building tonight" can show, and how to read it off
 * `CellarData`. ADR 0160 sec110 item 2 — the founder: "these boxes with the
 * analytics should be able to be configured based on customer needs" — so the
 * SET drawn is `useCellarSettings().gazetteerMeasures`, and this map is the
 * only place that has to change to add a seventh. `bottles`/`titles`/`par`/
 * `offbook` are the page's long-standing four (unconfigured default);
 * `parUnset`/`registers` are the "one or two more" — both read from data this
 * page fetches for every house already, so neither cost a new endpoint.
 */
const MEASURE_LABEL: Record<GazetteerMeasureId, string> = {
  bottles: 'Bottles on hand',
  titles: 'Titles carried',
  par: 'At or under their own par',
  // ADR 0293: the figure counts rows with no wine-library link (A-053), so
  // the label says that, not "off this read". The id `offbook` is unchanged.
  offbook: 'Carried, not in the wine library',
  parUnset: 'No par recorded',
  registers: 'Registers carried',
};

/**
 * Where each tile's figure was counted from — ADR 0160 sec110's own rule
 * ("every tile names the table it was counted from"), which the first pass
 * of `parUnset`/`registers` did not carry. Every tile but `registers` is
 * counted off this house's whole inventory read (`data.building`, every
 * active `restaurant_inventory` row, wine or not), so those lines say
 * "items", not "wine rows" (ADR 0293 F2 and F3), and a figure that looks only
 * at items with a par says so. `registers` is the separate carried-registers
 * readout.
 */
const MEASURE_SOURCE: Record<GazetteerMeasureId, string> = {
  // ADR 0293 F3: "items" on these four too. Each figure is counted over
  // every item, wine or not; `par` looks only at items with a par recorded,
  // and `parUnset` counts the items with none.
  bottles: 'this house’s items',
  titles: 'this house’s items',
  par: 'this house’s items with a par recorded, against each item’s own par',
  // ADR 0293 F2: "items", not "wine rows". The figure counts every item with
  // no wine-library link, and a beer or a spirit never gets one.
  offbook: 'this house’s items with no wine-library link',
  parUnset: 'this house’s items with no par recorded',
  registers: 'restaurant_cellar_registers',
};

function measureValue(id: GazetteerMeasureId, data: CellarData): number | null {
  switch (id) {
    case 'bottles':
      return data.building.bottles;
    case 'titles':
      return data.building.titles;
    case 'par':
      return data.building.belowPar;
    case 'offbook':
      return data.building.offBook;
    case 'parUnset':
      return data.building.parUnset;
    case 'registers': {
      if (data.registers?.decidedBy === 'unknown') return null;
      const carried = data.registers?.carried;
      if (!carried) return null;
      // `soft_drinks` is the adaptive NAME an alcohol-free house sees for the
      // non-alcoholic register, not a second classification (ADR 0149 row
      // 24) — but a house whose `restaurant_cellar_registers` rows predate
      // that naming can carry BOTH ids for the one register it actually
      // pours. Counting raw `.length` read that house as carrying 2 where it
      // carries 1; collapsing the alias to its parent before counting keeps
      // this tile a register count rather than a row count. See not_fixed
      // for whether the stored duplicate rows should themselves be folded.
      const distinct = new Set(carried.map((id) => (id === 'soft_drinks' ? 'non_alcoholic' : id)));
      return distinct.size;
    }
  }
}

/* ── the tally: figures arrive overdamped, and an unknown never counts ──── */

function tallyProgress(t: number): number {
  const s = springs.tally.samples;
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const pos = t * (s.length - 1);
  const i = Math.floor(pos);
  return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (pos - i);
}

export function Tally({ value }: { value: number | null }) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState<number | null>(value);
  const raf = useRef(0);
  const land = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    cancelAnimationFrame(raf.current);
    if (land.current) clearTimeout(land.current);
    // An unknown appears as the dash instantly. Nothing eases to a dash.
    if (value === null || reduced) {
      setShown(value);
      return;
    }
    const start = performance.now();
    const step = (now: number) => {
      const p = tallyProgress((now - start) / tally.ms);
      setShown(value * p);
      if (p < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    // rAF is throttled to nothing in a hidden tab; the figure must still land.
    land.current = setTimeout(() => {
      cancelAnimationFrame(raf.current);
      setShown(value);
    }, tally.ms + 120);
    return () => {
      cancelAnimationFrame(raf.current);
      if (land.current) clearTimeout(land.current);
    };
  }, [value, reduced]);

  return <span className="cl-num">{shown === null ? EM : count(Math.round(shown))}</span>;
}

/* ── one register card ─────────────────────────────────────────────────── */

function figuresFor(
  id: RegisterId,
  data: CellarData,
  readout: RegisterReadoutVM | undefined,
): [string, number | null][] {
  if (id === 'wines') {
    const inBook = data.bookTotal;
    return [
      // Measured live 2026-09-02: the catalogue read returns exactly its
      // 500-row cap, so "titles in the book" would be a claim about the library
      // when it is only a claim about this read. The label says which.
      ['in the cellar', data.building.wines.titles],
      ['bottles on hand', data.building.wines.bottles],
      [data.bookTruncated ? 'read, capped' : 'in the book', inBook],
    ];
  }
  // Every other register is a shared catalogue today — `restaurant_inventory`
  // is keyed on the wine library, so nothing of the kind can be stock yet. The
  // label says "in the catalogue", never "on hand".
  const list = readout?.evidence.listRows;
  return [
    ...(list !== undefined ? ([['on your list', list]] as [string, number | null][]) : []),
    ['on your menu', readout?.evidence.menuRows ?? null],
    ['in the catalogue', readout?.evidence.catalogueRows ?? null],
  ];
}

function RegisterCard({
  id,
  data,
  readout,
  muted,
}: {
  id: RegisterId;
  data: CellarData;
  readout: RegisterReadoutVM | undefined;
  /** True in the `unknown` state: shown, but not claimed to be carried. */
  muted?: boolean;
}) {
  const source = REGISTER_SOURCE[id];
  const figures = figuresFor(id, data, readout);

  return (
    <Link
      to={registerHref(id)}
      className="cl-reg cl-focus"
      data-wired={source.wired ? 'true' : 'false'}
      data-muted={muted ? 'true' : 'false'}
      data-testid={`register-${id}`}
    >
      <span className="cl-name">{REGISTER_TITLE[id]}</span>
      <ChevronRight size={16} aria-hidden style={{ gridRow: '1 / span 2', gridColumn: 2, color: 'var(--ink-4)' }} />
      {source.wired ? (
        <span className="cl-reg__figs">
          {figures.map(([label, v]) => (
            <span key={label}>
              <b><Tally value={v} /></b> <span>{label}</span>
            </span>
          ))}
        </span>
      ) : (
        <span className="cl-small">{source.oneLine} Open it to see what is missing.</span>
      )}
    </Link>
  );
}

/* ── the parent surface ────────────────────────────────────────────────── */

export default function Registers({ data, name }: { data: CellarData; name: string }) {
  const { registers } = data;
  const settings = useCellarSettings();

  const tiles: [GazetteerMeasureId, string, number | null][] = settings.data.gazetteerMeasures.map(
    (id) => [id, MEASURE_LABEL[id], measureValue(id, data)],
  );

  // Which cards to draw. Four states, four answers — never an empty grid.
  const readoutById = new Map((registers?.registers ?? []).map((r) => [r.id, r]));
  const unread = data.registersError !== null || (!data.registersLoading && registers === null);
  const unknown = registers?.decidedBy === 'unknown';
  const shown: RegisterId[] = unread
    ? ['wines']
    : unknown
      ? REGISTER_ORDER
      : REGISTER_ORDER.filter((id) => readoutById.get(id)?.carried === true);

  const { bottles, titles, belowPar, wines } = data.building;
  // Nobody has said what this house pours and its books hold nothing: one next step, not a page of zeros.
  const fresh = unknown && data.cellarKnown && titles === 0;
  const stranded = registers?.stranded ?? [];

  const cards = (
    <div className="cl-regs" data-testid="registers-grid">
      {/* Held frames keep the room while the readout is on its way, so the cards replace them in place. */}
      {data.registersLoading && shown.length === 0
        ? [0, 1, 2, 3].map((i) => (
            <div key={i} className="cl-reg" aria-hidden="true" data-held="true" data-testid="register-held" />
          ))
        : null}
      {shown.map((id) => (
        <RegisterCard key={id} id={id} data={data} readout={readoutById.get(id)} muted={unknown} />
      ))}
    </div>
  );

  const registersWhy = data.registersLoading || unread ? null : (
    <Why label="How these registers were chosen">
      <p data-testid="registers-decided">{decidedLine(registers?.decidedBy ?? 'unknown')}</p>
      {!unknown && registers && registers.carried.length < REGISTER_ORDER.length ? (
        <p data-testid="registers-hidden-note">
          {REGISTER_ORDER.length - registers.carried.length - registers.stranded.length} of
          the seven registers are not drawn at all: this house does not carry them
          and its books hold nothing in them. Turn one on in Settings and it
          appears here.
        </p>
      ) : null}
      {/* What the library itself knows, per `beverage_kind`: a catalogue figure, never stock. */}
      {data.libraryByKind && data.libraryByKind.size > 0 ? (
        <p data-testid="library-by-kind">
          This read of the wine library classifies its titles as{' '}
          {[...data.libraryByKind.entries()]
            .sort((a, z) => z[1] - a[1])
            .map(([kind, n]) => `${count(n)} ${kind.replace(/_/g, ' ')}`)
            .join(', ')}
          . That is the library, not this cellar.
        </p>
      ) : null}
      {data.bookTruncated ? (
        <p>
          The catalogue read is capped at {BOOK_READ_LIMIT} titles and came back full, so “titles
          read” is a floor, not the size of the library.
        </p>
      ) : null}
    </Why>
  );

  const building = (
    <section className="cl-section">
      <h2>In the building tonight</h2>
      {settings.loading ? (
        // Held rather than drawing the unconfigured default four and then swapping to the house's real choice.
        <p className="cl-said" role="status" data-testid="gazetteer-measures-loading">
          Reading which measures this house shows here…
        </p>
      ) : !settings.data.readable ? (
        <p className="cl-said" role="alert" data-testid="gazetteer-measures-unread">
          <AlertTriangle size={14} aria-hidden style={{ verticalAlign: '-2px', marginRight: 8 }} />
          Which figures this house chose could not be read
          {settings.data.readError ? ` (${settings.data.readError})` : ''}, so none are drawn.
        </p>
      ) : tiles.length === 0 ? (
        <p className="cl-said" data-testid="gazetteer-measures-none">
          This house chose to show no figures here. Change that in Settings, Cellar.
        </p>
      ) : (
        <>
          <div className="cl-tiles">
            {tiles.map(([k, label, v]) => (
              <div key={k} className="cl-tile">
                <p className="cl-tile-fig"><Tally value={v} /></p>
                <p className="cl-tile-label">{label}</p>
              </div>
            ))}
          </div>
          <Why label="What each figure counts">
            <dl style={{ margin: 0 }}>
              {tiles.map(([k, label]) => (
                <div key={k} data-testid={`measure-source-${k}`}>
                  <dt style={{ fontWeight: 600 }}>{label}:</dt>
                  <dd style={{ margin: '0 0 8px' }}>{MEASURE_SOURCE[k]}</dd>
                </div>
              ))}
            </dl>
            <p>
              Par is only claimed for a row that records its own minimum. Everything the cellar holds
              is booked against the wine library today, so beer, spirits and cocktails can be browsed
              here but not yet counted as stock.
              {settings.data.gazetteerMeasuresConfigured
                ? ' This house configured which measures show here; change it in Settings, Cellar.'
                : ''}
            </p>
          </Why>
        </>
      )}
    </section>
  );

  const rest = (
    <>
      {building}
      <FloorStrip />
      {/* The whole book in one list, with only the columns that mean the same in every
          register. Opened deliberately: it is one read per register. */}
      <WholeCellar
        carried={unread || unknown ? null : shown.filter((r) => r !== 'wines')}
        defaultOpen={parentView(unread ? null : registers).whole}
      />
    </>
  );

  return (
    <>
      <PageHead
        title={<span data-testid="cellar-headline">{name}</span>}
        status={
          data.registersLoading ? 'Working out what this house keeps…'
          : data.cellarError ? 'Stock could not be read, so nothing here claims a count.'
          : !data.cellarKnown ? 'Counting the cellar…'
          : fresh ? 'Nothing here yet.'
          : <><b>{count(bottles)}</b> bottles on hand · <b className={belowPar ? 'cl-low' : undefined}>{count(belowPar)}</b> running low</>
        }
        action={data.registersLoading ? (
          // The button's room, so the cards under the head stay where they are when it comes.
          <span className="cl-btn" data-main="true" aria-hidden="true" style={{ visibility: 'hidden' }}>Open inventory</span>
        ) : fresh ? undefined : wines.belowPar && !data.cellarError && shown.includes('wines') ? (
          <Link to="/wines?show=low" className="cl-btn cl-focus" data-main="true" style={{ textDecoration: 'none' }}>See {count(wines.belowPar)} {wines.belowPar === 1 ? 'wine' : 'wines'} running low</Link>
        ) : (
          <Link to="/inventory" className="cl-btn cl-focus" data-main="true" style={{ textDecoration: 'none' }}>Open inventory</Link>
        )}
      />

      {data.cellarError ? (
        <p className="cl-said" role="alert" style={{ marginBottom: 16 }}>
          <AlertTriangle size={14} aria-hidden style={{ verticalAlign: '-2px', marginRight: 8 }} />
          The cellar could not be read ({data.cellarError}). A dash is unknown, not zero.
        </p>
      ) : null}
      {data.bookTotalError ? (
        <p className="cl-said" role="alert" data-testid="book-count-unread" style={{ marginBottom: 16 }}>
          The count of titles in the book could not be read ({data.bookTotalError}), so that figure
          shows a dash, not a zero.
        </p>
      ) : null}
      {unread ? (
        <p className="cl-said" role="alert" data-testid="registers-unread" style={{ marginBottom: 16 }}>
          <AlertTriangle size={14} aria-hidden style={{ verticalAlign: '-2px', marginRight: 8 }} />
          Which registers this house carries could not be read
          {data.registersError ? ` (${data.registersError})` : ''}. Only wine is shown; the rest are
          unread, not absent.
        </p>
      ) : null}

      {fresh ? (
        <>
          <div className="cl-start" data-testid="cellar-start">
            <div>
              <h2>Start with your menu</h2>
              <p>We read your drinks off it and open the registers you need.</p>
            </div>
            <Link to="/menu" className="cl-btn cl-focus" data-main="true" style={{ textDecoration: 'none' }}>Add your menu</Link>
          </div>
          <div className="cl-folds">
            <details className="cl-fold">
              <summary className="cl-focus">Browse the drinks library</summary>
              <section>
                <h2 className="cl-sr">The registers</h2>
                {cards}
                {registersWhy}
                <UnplacedMenuLines menuLines={registers!.menuLines} menuSource={registers!.sources?.menu} />
              </section>
            </details>
            <details className="cl-fold">
              <summary className="cl-focus">Figures and rooms <small>all empty so far</small></summary>
              <div>{rest}</div>
            </details>
          </div>
        </>
      ) : (
        <>
          <section>
            <h2 className="cl-sr">The registers</h2>
            {cards}
            {/* After the readout: before it, the cards above are not all here and would push this down. */}
            {data.registersLoading ? null : (
            <div className="cl-stack" style={{ marginTop: 12, gap: 8 }}>
              {/* One ask, however many registers need rows, and only once the readout is in. */}
              {registers && !unread ? (
                <UnplacedMenuLines menuLines={registers.menuLines} menuSource={registers.sources?.menu} />
              ) : null}
              {(registers?.needsEvidence ?? []).length > 0 ? (
                <RegisterNotice registers={registers!.needsEvidence} />
              ) : null}
              {/* Registers switched off with this house's items still behind them: said, never guarded. */}
              {stranded.length > 0 ? (
                <RegisterNotice
                  kind="stranded"
                  registers={stranded}
                  counts={Object.fromEntries((registers?.registers ?? []).map((r) => [r.id, r.strandedItems]))}
                />
              ) : null}
              {registersWhy}
              <Link to="/menu" className="cl-ink cl-focus cl-way">Open the menu</Link>
            </div>
            )}
          </section>

          {/* The register is off and its items are not lost: counted, reachable. */}
          {stranded.length > 0 ? (
            <section className="cl-section" data-testid="not-on-the-list">
              <h2>Not on the list</h2>
              <p className="cl-said" style={{ marginBottom: 12 }}>
                Switched off, with items still in the books. Nothing was deleted, and none of it is in
                the figures above.
              </p>
              <div className="cl-regs">
                {stranded.map((id) => (
                  <RegisterCard key={id} id={id} data={data} readout={readoutById.get(id)} muted />
                ))}
              </div>
            </section>
          ) : null}

          {/* Mounted after the registers' readout, so what is under it is new, not moved. */}
          {data.registersLoading ? null : rest}
        </>
      )}
    </>
  );
}
