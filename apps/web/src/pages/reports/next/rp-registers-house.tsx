/**
 * The house registers — the cellar, the room, the people, and the desk that
 * points at where a cutting is written up (OD-81, `ExportsShelf.tsx`).
 *
 * Six of the eleven catalogue entries (`rp-catalogue.tsx` assembles them all).
 * Same contract as the trade registers: a path, a window, the drawings that are
 * true of the data, and one `view` builder that reduces the payload to the
 * shape `Cutting.tsx` draws.
 *
 * Every `basis` array below holds the SERVER's own sentences, verbatim.
 */

import { Link } from 'react-router-dom';
import { EM, countOf, figure, moneyIn, num, ratioPct, shortLabels, figureTo } from './rp-format';
import { FigureRow } from './rp-plot-chrome';
import { analysis, arr, obj, str } from './rp-spec';
import { runningShare } from './rp-pareto';
import type { Measure, PointShape } from './rp-view';

/* ────────────────────────────────────────── 6. margin against movement ── */

export interface QuadrantItem {
  id: string;
  name: string;
  /** null when a sale carried no bottle figure: unmeasured, not 0 (r111 g3). */
  velocityPerDay: number | null;
  /** null when the row has no recorded cost — it has NO quadrant, not "dog". */
  marginPerBottle: number | null;
  marginPct: number | null;
  quadrant: string | null;
  /** The server's own action for the quadrant; null with no quadrant. */
  action: string | null;
}

/** The server's quadrant, its name, and its mark (r111 g3). Never re-derived here from the medians. */
const QUADRANT: Record<string, { name: string; shape: PointShape }> = {
  star: { name: 'Star', shape: 'star' },
  puzzle: { name: 'Puzzle', shape: 'diamond' },
  plowhorse: { name: 'Plowhorse', shape: 'square' },
  dog: { name: 'Dog', shape: 'circle' },
};

export interface QuadrantRegister {
  basis?: { velocity?: string; margin?: string };
  costCoverage?: { total: number; priced: number; unpriced: number; complete: boolean };
  medians: { velocityPerDay: number | null; marginPerBottle: number | null };
  counts: Record<string, number>;
  items: QuadrantItem[];
}

const quadrants = analysis<QuadrantRegister>({
  title: 'Margin against movement',
  register: 'menu-engineering register',
  answers: 'Which wines earn their place: margin against how fast they move',
  window: () => 'the list as it stands, against 90 days of movement',
  path: (rid) => `/analytics/menu-engineering/${rid}`,
  // Margin is money and movement against price is sales (ADR 0348): staff
  // keep the page, and this register is held back for them, never asked.
  readers: ['owner', 'manager'],
  graphs: ['scatter', 'bars', 'table'],
  graphNote:
    'The scatter is the only drawing that shows both measures at once; bars and the table rank on margin alone. No line or area — these are wines, not a sequence, and joining them would draw a trend through an alphabet.',
  select: (raw) => {
    const d = obj(raw);
    const medians = obj(d.medians);
    return {
      basis: d.basis as QuadrantRegister['basis'],
      costCoverage: d.costCoverage as QuadrantRegister['costCoverage'],
      medians: {
        velocityPerDay: num(medians.velocityPerDay),
        marginPerBottle: num(medians.marginPerBottle),
      },
      counts: (d.counts ?? {}) as Record<string, number>,
      items: arr(d.items).map((i) => ({
        id: str(i.id),
        name: str(i.name),
        velocityPerDay: num(i.velocityPerDay),
        marginPerBottle: num(i.marginPerBottle),
        marginPct: num(i.marginPct),
        quadrant: (i.quadrant ?? null) as string | null,
        action: typeof i.action === 'string' ? i.action : null,
      })),
    };
  },
  view: (q, ctx) => {
    const money = moneyIn(ctx.currency);
    const unclassified = q.counts.unclassified ?? 0;
    const priced = q.items.filter((i) => i.marginPerBottle != null);
    const basis = [q.basis?.velocity, q.basis?.margin];
    const figures = [
      { label: 'Stars', value: figure(q.counts.star ?? 0) },
      { label: 'Plowhorses', value: figure(q.counts.plowhorse ?? 0) },
      { label: 'Puzzles', value: figure(q.counts.puzzle ?? 0) },
      { label: 'Dogs', value: figure(q.counts.dog ?? 0) },
      { label: 'No quadrant', value: figure(unclassified) },
    ];
    if (priced.length === 0)
      return {
        say: `No wine on the list carries both a recorded cost and a menu price, so there is no margin axis to plot against.${
          unclassified > 0
            ? ` ${countOf(unclassified, 'wine is', 'wines are')} unclassified for that reason — not because they sell badly.`
            : ' Nothing is filed in a quadrant, and nothing is guessed into one.'
        }`,
        glance: unclassified > 0 ? { label: 'Wines with no cost or menu price', value: figure(unclassified) } : undefined,
        figures,
        notes: [],
        basis,
      };
    const ranked = [...priced].sort(
      (a, b) => (b.marginPerBottle as number) - (a.marginPerBottle as number),
    );
    // Every priced wine, highest margin first: the drawing cuts it (rp-rank.ts), ties kept at the edge.
    const wineLabels = shortLabels(
      ranked.map((i) => i.name),
      14,
    );
    // r111 g3: a wine with no measured movement is not plotted at 0 bottles a
    // day (that would file it as a Dog); it is counted in a line instead.
    const plotted = priced
      .filter((i): i is QuadrantItem & { velocityPerDay: number } => i.velocityPerDay != null)
      .sort((a, b) => (b.marginPerBottle as number) - (a.marginPerBottle as number));
    const unmeasured = priced.length - plotted.length;
    const bothRules = q.medians.velocityPerDay != null && q.medians.marginPerBottle != null;
    return {
      points: {
        data: plotted.map((i) => {
          const quad = i.quadrant ? QUADRANT[i.quadrant] : undefined;
          return {
            x: Number(i.velocityPerDay.toFixed(3)),
            y: Number((i.marginPerBottle as number).toFixed(2)),
            name: i.name,
            ...(quad ? { shape: quad.shape, kind: quad.name } : { kind: 'No quadrant' }),
            ...(i.action ? { note: i.action } : {}),
          };
        }),
        xLabel: 'bottles/day',
        yLabel: 'margin/bottle',
        formatX: (v) => figure(v),
        formatY: (v, d) => money(v, 'compact', d),
        refX: q.medians.velocityPerDay,
        refY: q.medians.marginPerBottle,
        ...(bothRules
          ? { corners: { topRight: 'Stars', topLeft: 'Puzzles', bottomRight: 'Plowhorses', bottomLeft: 'Dogs' } }
          : {}),
      },
      cats: {
        data: ranked.map((i, k) => ({
          label: wineLabels[k],
          value: i.marginPerBottle,
          full: i.name,
        })),
        rank: { cap: 12, noun: 'wines', by: 'margin', ends: true },
        xLabel: 'wine',
        yLabel: 'margin/bottle',
        unit: 'margin per bottle',
        format: (v, d) => money(v, 'compact', d),
        refs:
          q.medians.marginPerBottle != null
            ? [{ y: q.medians.marginPerBottle, label: 'median margin' }]
            : undefined,
      },
      table: {
        cols: [
          { key: 'n', label: 'Wine' },
          { key: 'v', label: 'Bottles/day', numeric: true },
          { key: 'm', label: 'Margin', numeric: true },
          { key: 'q', label: 'Quadrant' },
        ],
        rows: q.items.slice(0, 40).map((i) => ({
          key: i.id,
          cells: [
            i.name,
            figure(i.velocityPerDay),
            money(i.marginPerBottle, 'table'),
            i.quadrant ?? EM,
          ],
          raw: [i.name, i.velocityPerDay ?? null, i.marginPerBottle ?? null, i.quadrant ?? null],
        })),
        whole: q.items.length <= 40,
        more:
          [
            q.items.length > 40 ? `Showing 40 of ${figure(q.items.length)}, in the register’s own order.` : null,
            unclassified > 0
              ? `${countOf(unclassified, 'wine has', 'wines have')} no quadrant because no cost was ever recorded for them.`
              : null,
          ]
            .filter((m): m is string => m !== null)
            .join(' ') || undefined,
      },
      figures,
      notes: [
        `Fast is right of the vertical rule, fat-margin is above the horizontal one; both rules are the engine’s own medians. ${countOf(unclassified, 'wine is', 'wines are')} off the plot for want of a recorded cost — an uncosted wine is unknown, not a dog.`,
        ...(unmeasured > 0
          ? [
              `${countOf(unmeasured, 'costed wine is', 'costed wines are')} off the plot because a sale carried no bottle figure, so its movement is unmeasured, not 0. The table shows a dash.`,
            ]
          : []),
        'Each point’s mark is the engine’s own filing: a star for a Star, a diamond for a Puzzle, a square for a Plowhorse, a circle for a Dog.',
      ],
      basis,
    };
  },
});

/* ──────────────────────────────────────────────── 7. figures of record ── */

export interface LedgerRegister {
  basis?: Record<string, string>;
  costCoverage?: { total: number; priced: number; unpriced: number; complete: boolean };
  /** Cost-math lane 3.1: how much of what sold carries its cost. */
  cogsCoverage?: {
    itemsMoved: number;
    itemsCosted: number;
    bottlesUncosted: number;
  } | null;
  salesWithheld?: boolean;
  inventoryValue: number | null;
  /**
   * The stock base of turns, days of inventory and GMROI: the goods the till
   * reaches (reports lane r2). Null without sales or an unread till.
   */
  tillStock: {
    value: number | null;
    goodsOnHand: number;
    goodsOnTill: number;
    uncostedOnTill: number;
    /** Of those the till sells, how many sold nothing in the window: counted, and named. */
    idleOnTill: number;
    idleOnTillValue: number | null;
    goodsOffTill: number;
    offTillValue: number | null;
  } | null;
  cogs: number | null;
  cogsSettledAfterSale: number | null;
  /** Late prices settled in the window on bottles sold before it: not in cogs, feeds no ratio. */
  settledOnEarlierSales: number | null;
  /** While cogs is withheld: the exact cost of the items whose every bottle is costed. Feeds no ratio. */
  costOfCostedItems: { amount: number; items: number; of: number } | null;
  revenue: number | null;
  grossMarginDollars: number | null;
  grossMargin: number | null;
  cogsRatio: number | null;
  inventoryTurnover: number | null;
  daysInventoryOutstanding: number | null;
  gmroi: number | null;
  deliveredPurchases: number | null;
  deadStockCapital: number | null;
}

const ledger = analysis<LedgerRegister>({
  title: 'Figures of record',
  register: 'financial register',
  answers: 'What sold, what it cost, what was kept, and how hard the cellar works',
  window: () => '365 days of the till; the cellar as it stands today',
  path: (rid) => `/analytics/financial/${rid}`,
  // The register's cost and margin are the house's money (ADR 0348, r108):
  // staff keep the page, not these figures, and the card says so.
  readers: ['owner', 'manager'],
  graphs: ['table', 'figure'],
  graphNote:
    'No bars, line or area: these figures are in four different units — money, a ratio, a count of turns, a count of days — and one axis across them would compare dollars with days.',
  select: (raw) => {
    const d = obj(raw);
    const cg = d.cogsCoverage == null ? null : obj(d.cogsCoverage);
    const kp = d.costOfCostedItems == null ? null : obj(d.costOfCostedItems);
    const kpAmount = kp ? num(kp.amount) : null;
    const ts = d.tillStock == null ? null : obj(d.tillStock);
    return {
      basis: d.basis as Record<string, string>,
      costCoverage: d.costCoverage as LedgerRegister['costCoverage'],
      cogsCoverage: cg
        ? {
            itemsMoved: num(cg.itemsMoved) ?? 0,
            itemsCosted: num(cg.itemsCosted) ?? 0,
            bottlesUncosted: num(cg.bottlesUncosted) ?? 0,
          }
        : null,
      salesWithheld: d.salesWithheld === true,
      inventoryValue: num(d.inventoryValue),
      tillStock: ts
        ? {
            value: num(ts.value),
            goodsOnHand: num(ts.goodsOnHand) ?? 0,
            goodsOnTill: num(ts.goodsOnTill) ?? 0,
            uncostedOnTill: num(ts.uncostedOnTill) ?? 0,
            idleOnTill: num(ts.idleOnTill) ?? 0,
            idleOnTillValue: num(ts.idleOnTillValue),
            goodsOffTill: num(ts.goodsOffTill) ?? 0,
            offTillValue: num(ts.offTillValue),
          }
        : null,
      cogs: num(d.cogs),
      cogsSettledAfterSale: num(d.cogsSettledAfterSale),
      settledOnEarlierSales: num(d.settledOnEarlierSales),
      costOfCostedItems:
        kp && kpAmount != null
          ? { amount: kpAmount, items: num(kp.items) ?? 0, of: num(kp.of) ?? 0 }
          : null,
      revenue: num(d.revenue),
      grossMarginDollars: num(d.grossMarginDollars),
      grossMargin: num(d.grossMargin),
      cogsRatio: num(d.cogsRatio),
      inventoryTurnover: num(d.inventoryTurnover),
      daysInventoryOutstanding: num(d.daysInventoryOutstanding),
      gmroi: num(d.gmroi),
      deliveredPurchases: num(d.deliveredPurchases),
      deadStockCapital: num(d.deadStockCapital),
    };
  },
  view: (f, ctx) => {
    const money = moneyIn(ctx.currency);
    const cc = f.costCoverage;
    const cg = f.cogsCoverage;
    const withheld = 'Owners and managers see the till’s figures';
    const costGap =
      cg && cg.itemsMoved > 0 && cg.itemsCosted < cg.itemsMoved
        ? `Cost known for ${figure(cg.itemsCosted)} of ${figure(cg.itemsMoved)} items sold`
        : undefined;
    const figures = [
      {
        label: 'Sold, net (365d)',
        value: money(f.revenue),
        note: f.salesWithheld ? withheld : 'No closed check, no till line names a stocked item, or a till line could not be read',
      },
      {
        label: 'What it cost (365d)',
        value: money(f.cogs),
        note: f.salesWithheld ? withheld : (costGap ?? 'The till moved no stocked item, or its movements could not be read'),
      },
      {
        label: 'Kept',
        value: money(f.grossMarginDollars),
        note: 'Needs what sold and what it cost',
      },
      { label: 'Kept, of sales', value: ratioPct(f.grossMargin), note: 'Needs what sold and what it cost' },
      { label: 'Cost of sales', value: ratioPct(f.cogsRatio), note: 'Needs what sold and what it cost' },
      {
        label: 'Cellar at cost',
        value: money(f.inventoryValue),
        note: 'Not every on-hand row carries a recorded cost',
      },
      { label: 'Inventory turns', value: figureTo(f.inventoryTurnover, 2), note: 'Needs the till’s goods at cost, what it cost, and 28 days of the till' },
      { label: 'Days of inventory', value: figureTo(f.daysInventoryOutstanding, 1), note: 'Needs the till’s goods at cost, what it cost, and 28 days of the till' },
      { label: 'GMROI', value: figureTo(f.gmroi, 2), note: 'Needs the till’s goods at cost, what was kept, and 28 days of the till' },
      {
        label: 'Bought (365d)',
        value: money(f.deliveredPurchases),
        note: 'No delivered order came back, or one carries no recorded cost',
      },
      {
        label: 'Capital sitting still',
        value: money(f.deadStockCapital),
        note: 'No movement signal recorded, or an idle row has no cost',
      },
    ];
    const notes: string[] = [];
    if (costGap)
      notes.push(
        `${costGap}; ${figure(cg!.bottlesUncosted)} bottle${cg!.bottlesUncosted === 1 ? '' : 's'} left or came back with no invoice cost yet, so what it cost reads ${EM} rather than a smaller number.`,
      );
    // The known part, by name and apart: exact for those items, not what it
    // cost, and divided into nothing (batch review 2026-11-11, finding 2).
    const kp = f.costOfCostedItems;
    if (costGap && kp && kp.items > 0)
      notes.push(
        `The ${figure(kp.items)} of ${figure(kp.of)} items sold whose every bottle carries its cost came to ${money(kp.amount)} at cost. That is not the cost of everything sold, and no figure above divides by it.`,
      );
    if (f.cogsSettledAfterSale != null && f.cogsSettledAfterSale !== 0)
      notes.push(`${money(f.cogsSettledAfterSale)} of what it cost is late prices on this window’s sales, settled when invoices were verified after the bottles sold.`);
    if (f.settledOnEarlierSales != null && f.settledOnEarlierSales !== 0)
      notes.push(
        `${money(f.settledOnEarlierSales)} of late prices was settled in this window on bottles sold before it. It is not in what it cost: those sales are not in this window’s sales.`,
      );
    // Turns, days and GMROI divide by the goods the till reaches, not the
    // whole cellar: a good the till cannot sell has no cost of what sold to
    // set against it (reports lane r2). Said whenever some are left out.
    const ts = f.tillStock;
    if (ts && ts.goodsOffTill > 0)
      notes.push(
        `Inventory turns, days of inventory and GMROI count the ${figure(ts.goodsOnTill)} of ${figure(ts.goodsOnHand)} goods on hand the till sells. The ${figure(ts.goodsOffTill)} not on the till${ts.offTillValue != null ? `, ${money(ts.offTillValue)} at cost,` : ''} ${ts.goodsOffTill === 1 ? 'is' : 'are'} left out: nothing ${ts.goodsOffTill === 1 ? 'it sells reaches' : 'they sell reaches'} what it cost.`,
      );
    if (ts && ts.uncostedOnTill > 0)
      notes.push(
        `${figure(ts.uncostedOnTill)} of the ${figure(ts.goodsOnTill)} goods on hand the till sells carry no recorded cost, so inventory turns, days of inventory and GMROI read ${EM}.`,
      );
    // A mapped good that sold nothing stays in the base, since the till can
    // sell it; named so a long days of inventory reads for what it is.
    if (ts && ts.idleOnTill > 0)
      notes.push(
        `${figure(ts.idleOnTill)} of the ${figure(ts.goodsOnTill)} goods on hand the till sells sold nothing in this window${ts.idleOnTillValue != null ? ` (${money(ts.idleOnTillValue)} at cost)` : ''}. ${ts.idleOnTill === 1 ? 'It is' : 'They are'} counted: the till can sell ${ts.idleOnTill === 1 ? 'it' : 'them'}, so ${ts.idleOnTill === 1 ? 'it lengthens' : 'they lengthen'} days of inventory.`,
      );
    // Only the cellar-based figures wait on the cellar's cost; what sold,
    // what it cost and what was kept come from the till (finding 3).
    if (cc && !cc.complete)
      notes.push(
        cc.total === 0
          ? `No on-hand good carries a recorded cost, so the cellar at cost reads ${EM} rather than a total assembled from nothing.`
          : `${figure(cc.priced)} of ${figure(cc.total)} on-hand goods carry a recorded cost, so the cellar at cost reads ${EM} rather than a total assembled from part of the cellar.`,
      );
    notes.push('Before tax. Bought is what was bought, not what sold: it feeds no ratio.');
    return {
      // The "table" of this register IS its figures — one label, one figure of
      // record — so it is rendered as the figure list rather than as a grid
      // repeating every label twice.
      node: (
        <dl className="rp-dl">
          {figures.map((x) => (
            <FigureRow key={x.label} label={x.label} value={x.value} note={x.note} />
          ))}
        </dl>
      ),
      glance:
        cc && cc.priced < cc.total && figures.every((x) => x.value === EM)
          ? { label: 'Goods with no recorded cost', value: figure(cc.total - cc.priced) }
          : undefined,
      figures,
      notes,
      basis: [
        f.basis?.revenue,
        f.basis?.cogs,
        f.basis?.inventoryValue,
        f.basis?.deliveredPurchases,
        f.basis?.deadStock,
        f.basis?.costDerived,
      ],
    };
  },
});

/* ──────────────────────────── 8–9. what an empty POS window means ──── */

/**
 * The two POS registers below (the room, who served it) used to read "no check
 * in the window names a table / a server" as a fault in the feed — "an absent
 * field on the POS feed", "an absent attribution". The page is fixed at 90
 * days, so a window that simply holds no check (the feed stopped, the house
 * closed for a season) printed the same accusation. Analytics walk, 2026-10-03
 * (A-040): a window starting after Aug 30 on Tuzlu Rüzgar holds 0 checks
 * because the feed stops there, not because a field is missing.
 *
 * The gateway now says which it is (`table-analytics.service.ts` feedStatus):
 * `checksInWindow` counts the non-voided checks it read, and `latestCheckAt`
 * is the newest one this house has — null only when it has none at all. An
 * older gateway sends neither, and then this page asserts neither cause.
 */
export interface PosWindow {
  sinceDays: number;
  /** null: the gateway did not say (it predates the field). */
  checksInWindow: number | null;
  /** The newest non-voided check's `opened_at`; null when none is on record. */
  latestCheckAt: string | null;
}

function posWindowOf(d: Record<string, unknown>): PosWindow {
  return {
    sinceDays: num(d.sinceDays) ?? 90,
    checksInWindow: num(d.checksInWindow),
    latestCheckAt: typeof d.latestCheckAt === 'string' && d.latestCheckAt ? d.latestCheckAt : null,
  };
}

/** "Aug 30, 2026" from an ISO timestamp, in the reader's own calendar. */
function onDay(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * The sentence for a window that holds NO check, or null when it holds some
 * (or the gateway did not say). Only the caller's `checksInWindow > 0` branch
 * may blame a missing field — there are checks, and none of them carries it.
 */
export function emptyWindowLine(w: PosWindow): string | null {
  if (w.checksInWindow !== 0) return null;
  return w.latestCheckAt
    ? `No POS check was opened in the last ${w.sinceDays} days — the latest this house has is from ${onDay(w.latestCheckAt)}. The window is empty; no field is missing.`
    : 'No POS check has reached Mudavym for this house yet (voided checks are not counted), so there is nothing to attribute.';
}

/* ──────────────────────────────────────────────────────── 8. the room ─── */

export interface SeatsRegister extends PosWindow {
  dataStatus: string;
  /** Checks in the window with no table: the till named none, or a word no table answers (ADR 0303); null from an older gateway. */
  checksWithoutTable: number | null;
  /** Checks in the window at a hidden (or retired) table; null from an older gateway. */
  checksAtHiddenTables: number | null;
  /** How many hidden (or retired) tables those checks were at. */
  hiddenTables: number | null;
  /** The house's tables hidden now, whatever the window held; null from an older gateway. */
  hiddenTablesInHouse: number | null;
  tables: Array<{
    tableId: string;
    label: string;
    zone: string | null;
    seats: number | null;
    checks: number;
    /** null: the table took checks and none carried a total (r111 g5). Never read as $0. */
    revenue: number | null;
    /** Checks the till sent with no total; null from a gateway that does not say. */
    unpricedChecks: number | null;
    covers: number;
    avgCheck: number | null;
    revenuePerSeat: number | null;
    seatUtilization: number | null;
    wineAttachRate: number | null;
  }>;
}

const seats = analysis<SeatsRegister>({
  title: 'The room',
  register: 'table register',
  answers: 'Which tables earn, and which seats sit idle',
  window: () => 'the last 90 days of POS checks',
  path: (rid) => `/analytics/table-performance/${rid}?sinceDays=90`,
  // The endpoint's @Roles (ADR 0348): staff keep the page, not this register.
  readers: ['owner', 'manager'],
  graphs: ['bars', 'combo', 'scatter', 'table'],
  graphNote:
    'The scatter puts seats against average check, which is the question this register exists for. Bars and a line can add the running share of the takings from the highest table down, at Highest only, and only when every table’s takings are known and none is below zero. No line, area or heat map: tables are not a sequence and the endpoint returns no per-day grain.',
  select: (raw) => {
    const d = obj(raw);
    return {
      ...posWindowOf(d),
      dataStatus: str(d.dataStatus),
      checksWithoutTable: num(d.checksWithoutTable),
      checksAtHiddenTables: num(d.checksAtHiddenTables),
      hiddenTables: num(d.hiddenTables),
      hiddenTablesInHouse: num(d.hiddenTablesInHouse),
      tables: arr(d.tables).map((t) => ({
        tableId: str(t.tableId),
        label: str(t.label),
        zone: (t.zone ?? null) as string | null,
        seats: num(t.seats),
        checks: num(t.checks) ?? 0,
        revenue: num(t.revenue),
        unpricedChecks: num(t.unpricedChecks),
        covers: num(t.covers) ?? 0,
        avgCheck: num(t.avgCheck),
        revenuePerSeat: num(t.revenuePerSeat),
        seatUtilization: num(t.seatUtilization),
        wineAttachRate: num(t.wineAttachRate),
      })),
    };
  },
  view: (s, ctx) => {
    const money = moneyIn(ctx.currency);
    const basis = [
      `Checks that were not voided, that the till put at a shown table, over the last ${s.sinceDays} days.`,
      s.dataStatus ? `Feed: ${s.dataStatus}.` : null,
    ];
    // ADR 0303: tables are learned from the till, so nothing is drawn. A check
    // the till sent without a table, or one at a table the owner hid, is in
    // takings and in no table's figure; the register says how many.
    const withoutTable = s.checksWithoutTable ?? 0;
    const atHidden = s.checksAtHiddenTables ?? 0;
    const hiddenInHouse = s.hiddenTablesInHouse ?? 0;
    const hiddenNote =
      atHidden > 0
        ? `${countOf(atHidden, 'check was', 'checks were')} at ${countOf(s.hiddenTables ?? 0, 'hidden table', 'hidden tables')}: counted in takings, not shown here.`
        : null;
    if (s.tables.length === 0)
      return {
        say:
          withoutTable > 0
            ? `${countOf(withoutTable, 'check in this window has', 'checks in this window have')} no table, so none can be attributed to a seat. They are in takings. A till word with no number in it, such as Booth or a name, makes no table.`
            : atHidden > 0
              ? 'No shown table took a check in this window; show a table again under Settings → Point of sale.'
              : hiddenInHouse > 0
                ? 'Every table in this house is hidden, and this window held no check. Show a table again under Settings → Point of sale.'
                : 'This house has no table yet, so no check can be attributed to a seat. A table is learned when a check arrives naming one with a number in it, such as T12, 12 or Patio 3; rename or hide it under Settings → Point of sale.',
        glance:
          withoutTable > 0
            ? { label: 'Checks with no table', value: figure(withoutTable) }
            : atHidden > 0
              ? { label: 'Checks at hidden tables', value: figure(atHidden) }
              : hiddenInHouse > 0
                ? { label: 'Tables hidden', value: figure(hiddenInHouse) }
                : undefined,
        figures: [],
        notes: hiddenNote ? [hiddenNote] : [],
        basis,
      };
    const roomNotes = [
      withoutTable > 0
        ? `${countOf(withoutTable, 'check has', 'checks have')} no table: counted in takings, not in the room.`
        : null,
      hiddenNote,
    ].filter((n): n is string => n !== null);
    const served = s.tables.filter((t) => t.checks > 0);
    // The busiest is the first table with a known takings: a table whose
    // checks all carry no total is unknown, not $0, and not the busiest.
    const busiest = served.find((t) => t.revenue != null);
    const figures = [
      { label: 'Tables in the room', value: figure(s.tables.length) },
      { label: 'Tables that took a check', value: figure(served.length) },
      {
        label: 'Busiest by takings',
        value: busiest ? busiest.label : EM,
        note: 'No check has been attributed to any table',
      },
    ];
    if (served.length === 0) {
      const mapped = `${countOf(s.tables.length, 'table is', 'tables are')} mapped`;
      const empty = emptyWindowLine(s);
      const n = s.checksInWindow;
      const none =
        n === 1
          ? `the one check in the last ${s.sinceDays} days was not`
          : `not one of the ${countOf(n, 'check', 'checks')} in the last ${s.sinceDays} days was`;
      return {
        say: empty
          ? `${mapped}. ${empty}`
          : n !== null && n > 0
            ? atHidden > 0
              ? `${mapped}, and ${none} attributed to any of them.`
              : `${mapped}, and ${none} attributed to any of them — that is an absent attribution, not an empty room.`
            : `${mapped}, and no check in the last ${s.sinceDays} days was attributed to any of them. This register does not say whether the window held any check, so an empty window and checks that name no table cannot be told apart here.`,
        glance: { label: 'Tables that took a check', value: `0 of ${figure(s.tables.length)}` },
        figures,
        notes: roomNotes,
        basis,
      };
    }
    const withCheck = served.filter((t) => t.avgCheck != null && t.seats != null);
    // Every table that took a check: the drawing cuts it (rp-rank.ts).
    const shownTables = served;
    // r111 g1: the running share is over EVERY table that took a check, not
    // the ones a card draws, so the 14th bar of 37 never reads 100%.
    // A table with any unpriced check, or from a gateway that does not say
    // (null), has takings that are only the priced part: not a known whole.
    const share = runningShare(shownTables.map((t) => (t.unpricedChecks === 0 ? t.revenue : null)));
    const shareMeasure: Measure[] = share.ok
      ? [
          {
            key: 'share',
            label: 'Running share',
            unit: '% of takings at a table',
            format: (v) => String(Math.round(v * 100)),
            values: share.values,
            tips: shownTables.map(
              () => '(this table and every one above it; only takings the till put at a shown table)',
            ),
            note: `The running share adds each table’s takings to every table above it, over the takings of all ${countOf(shownTables.length, 'table', 'tables')} that took a check, drawn or not. It counts only the takings the till put at a shown table.`,
            end: 'high',
            domain: [0, 1],
          },
        ]
      : [];
    const shareWithheld = share.ok
      ? null
      : share.why === 'unknown'
        ? `No running share: ${countOf(share.count, 'table', 'tables')} whose takings are not fully known, so there is no whole to share.`
        : share.why === 'negative'
          ? `No running share: ${countOf(share.count, 'table took', 'tables took')} less than nothing (refunds over sales), so a running share would pass 100%.`
          : 'No running share: the tables that took a check took nothing, so there is no whole to share.';
    return {
      cats: {
        data: shownTables.map((t) => ({
          label: t.label,
          value: t.revenue,
          full: `${t.label}${t.zone ? ` · ${t.zone}` : ''}`,
          ...unpricedNote(t.checks, t.unpricedChecks, t.revenue),
        })),
        rank: { cap: 14, noun: 'tables', by: 'takings', ends: true },
        xLabel: 'table',
        yLabel: 'taken',
        unit: 'taken',
        format: (v, d) => money(v, 'compact', d),
        measureLabel: 'Taken',
        measures: [
          {
            key: 'checks',
            label: 'Checks',
            unit: 'checks',
            format: (v) => figure(v),
            values: shownTables.map((t) => t.checks),
          },
          {
            key: 'avg',
            label: 'Average check',
            unit: 'per check',
            format: (v, d) => money(v, 'compact', d),
            values: shownTables.map((t) => t.avgCheck),
          },
          ...shareMeasure,
        ],
      },
      points: {
        data: withCheck.map((t) => ({
          x: t.seats as number,
          y: Number((t.avgCheck as number).toFixed(2)),
          name: t.label,
        })),
        xLabel: 'seats',
        yLabel: 'average check',
        formatX: (v) => figure(v),
        formatY: (v, d) => money(v, 'compact', d),
        refX: null,
        refY: null,
      },
      table: {
        cols: [
          { key: 't', label: 'Table' },
          { key: 'c', label: 'Checks', numeric: true, bar: true },
          { key: 'r', label: 'Taken', numeric: true, bar: true },
          { key: 'a', label: 'Avg check', numeric: true },
          { key: 'w', label: 'Wine attach', numeric: true },
        ],
        rows: s.tables.slice(0, 40).map((t) => ({
          key: t.tableId,
          cells: [
            t.label,
            figure(t.checks),
            t.revenue == null ? EM : money(t.revenue, 'table'),
            money(t.avgCheck, 'table'),
            ratioPct(t.wineAttachRate),
          ],
          raw: [t.label, t.checks ?? null, t.revenue ?? null, t.avgCheck ?? null, t.wineAttachRate ?? null],
        })),
        whole: s.tables.length <= 40,
      },
      figures,
      notes: [
        ...(s.tables.length > served.length
          ? [
              `${countOf(s.tables.length - served.length, 'mapped table', 'mapped tables')} took no check in the window, and is drawn at no height rather than left off the chart.`,
            ]
          : []),
        ...roomNotes,
        ...(shareWithheld ? [shareWithheld] : []),
      ],
      basis,
    };
  },
});

/**
 * The tooltip sentence for a row whose checks carry no total (r111 g5). A row
 * with no priced check has no bar (its value is null, a gap): every one of its
 * checks carries no total. A row with some unpriced checks has a bar over the
 * priced ones, and says how many were left out.
 */
export function unpricedNote(
  checks: number,
  unpriced: number | null,
  revenue: number | null,
): { note?: string } {
  if (revenue == null) {
    if (checks <= 0) return {};
    return { note: `${countOf(checks, 'check carries', 'checks carry')} no total, so nothing is drawn.` };
  }
  if (unpriced == null || unpriced <= 0) return {};
  return {
    note: `${countOf(unpriced, 'check carries', 'checks carry')} no total; the takings and average are over the other ${countOf(checks - unpriced, 'check', 'checks')}.`,
  };
}

/* ────────────────────────────────────────────────── 9. who served it ──── */

export interface ServiceRegister extends PosWindow {
  dataStatus: string;
  adjusted: { method?: string; r2?: number | null } | null;
  waiters: Array<{
    name: string;
    checks: number;
    /** null: the server's checks all carry no total (r111 g5). Never read as $0. */
    revenue: number | null;
    /** Checks the till sent with no total; null from a gateway that does not say. */
    unpricedChecks: number | null;
    avgCheck: number | null;
    wineAttachRate: number | null;
    tipPct: number | null;
    revenuePerCover: number | null;
  }>;
}

/**
 * How well the table-adjusted fit explains the servers' checks, in words
 * (ADR 0104). `r2` is the server's 0–1 fit; the number stays in the API.
 */
export function fitWords(r2: number | null): string {
  if (r2 == null || !Number.isFinite(r2)) return EM;
  if (r2 >= 0.5) return 'The tables explain much of it; the ranking holds';
  if (r2 >= 0.2) return 'The tables explain some of it; read the ranking loosely';
  return 'The tables explain little; the ranking is rough';
}

const service = analysis<ServiceRegister>({
  title: 'Who served it',
  register: 'server register',
  answers: 'What each server’s checks look like, before and after the table they were given',
  window: () => 'the last 90 days of POS checks',
  path: (rid) => `/analytics/waiters/${rid}?sinceDays=90`,
  // The endpoint's @Roles (ADR 0348): staff keep the page, not this register.
  readers: ['owner', 'manager'],
  graphs: ['bars', 'combo', 'table'],
  graphNote:
    'Bars rank one measure, and bars and a line sets it beside checks or the average check; the table carries all five. No scatter — the endpoint publishes no second axis a server can be placed on without a fixed effect, and its own adjusted model is a fit, not a coordinate.',
  select: (raw) => {
    const d = obj(raw);
    const adj = d.adjusted ? obj(d.adjusted) : null;
    return {
      ...posWindowOf(d),
      dataStatus: str(d.dataStatus),
      adjusted: adj ? { method: str(adj.method), r2: num(adj.r2) } : null,
      waiters: arr(d.waiters).map((w) => ({
        name: str(w.name),
        checks: num(w.checks) ?? 0,
        revenue: num(w.revenue),
        unpricedChecks: num(w.unpricedChecks),
        avgCheck: num(w.avgCheck),
        wineAttachRate: num(w.wineAttachRate),
        tipPct: num(w.tipPct),
        revenuePerCover: num(w.revenuePerCover),
      })),
    };
  },
  view: (s, ctx) => {
    const money = moneyIn(ctx.currency);
    const basis = [
      `Checks that were not voided, grouped by the server the till named, over the last ${s.sinceDays} days.`,
      s.dataStatus ? `Feed: ${s.dataStatus}.` : null,
      s.adjusted?.method ?? null,
    ];
    const figures = [
      { label: 'Servers with a check', value: figure(s.waiters.length) },
      {
        label: 'Allowing for the tables',
        value: fitWords(s.adjusted?.r2 ?? null),
        note: 'Needs 10 checks across at least two tables before a server can be separated from their section',
      },
    ];
    if (s.waiters.length === 0) {
      const n = s.checksInWindow;
      const none =
        n === 1
          ? `The one check in the last ${s.sinceDays} days carries no`
          : `None of the ${countOf(n, 'check', 'checks')} in the last ${s.sinceDays} days carries a`;
      return {
        say:
          emptyWindowLine(s) ??
          (n !== null && n > 0
            ? `${none} server name, so nothing can be attributed to anyone. That is an absent field on the POS feed, not a shift nobody worked.`
            : `No check in the last ${s.sinceDays} days names a server. This register does not say whether the window held any check, so an empty window and checks that carry no server name cannot be told apart here.`),
        glance: n ? { label: 'Checks with no server name', value: figure(n) } : undefined,
        figures,
        notes: [],
        basis,
      };
    }
    // Every server with a check: the drawing cuts it (rp-rank.ts).
    const shownServers = s.waiters;
    const serverLabels = shortLabels(
      shownServers.map((w) => w.name),
      12,
    );
    return {
      cats: {
        data: shownServers.map((w, k) => ({
          label: serverLabels[k],
          value: w.revenue,
          full: `${w.name} · ${countOf(w.checks, 'check', 'checks')}`,
          ...unpricedNote(w.checks, w.unpricedChecks, w.revenue),
        })),
        rank: { cap: 14, noun: 'servers', by: 'takings', ends: true },
        xLabel: 'server',
        yLabel: 'taken',
        unit: 'taken',
        format: (v, d) => money(v, 'compact', d),
        measureLabel: 'Taken',
        measures: [
          {
            key: 'checks',
            label: 'Checks',
            unit: 'checks',
            format: (v) => figure(v),
            values: shownServers.map((w) => w.checks),
          },
          {
            key: 'avg',
            label: 'Average check',
            unit: 'per check',
            format: (v, d) => money(v, 'compact', d),
            values: shownServers.map((w) => w.avgCheck),
          },
        ],
      },
      table: {
        cols: [
          { key: 'n', label: 'Server' },
          { key: 'c', label: 'Checks', numeric: true },
          // r112 g4: takings, the measure the bars rank, with a bar in each cell.
          { key: 'r', label: 'Taken', numeric: true, bar: true },
          { key: 'a', label: 'Avg check', numeric: true },
          { key: 'w', label: 'Wine attach', numeric: true },
          { key: 't', label: 'Tip', numeric: true },
        ],
        rows: s.waiters.slice(0, 40).map((w) => ({
          key: w.name,
          cells: [
            w.name,
            figure(w.checks),
            money(w.revenue, 'table'),
            money(w.avgCheck, 'table'),
            ratioPct(w.wineAttachRate),
            ratioPct(w.tipPct),
          ],
          raw: [w.name, w.checks ?? null, w.revenue ?? null, w.avgCheck ?? null, w.wineAttachRate ?? null, w.tipPct ?? null],
        })),
        whole: s.waiters.length <= 40,
      },
      figures,
      notes: [
        'A server’s raw average is partly the section they were given. The adjusted fit above is the engine’s attempt to remove it; where it reads an em dash, the raw ranking is all there is.',
      ],
      basis,
    };
  },
});

/* ──────────────────────────────────────────── 10. what to buy back ────── */

export interface RestockRegister {
  params: { serviceLevel: number | null; leadTimeDays: number | null; demandWindowDays: number | null };
  basis?: Record<string, string>;
  skuCount: number;
  reorderCount: number;
  reorderList: Array<{
    id: string;
    name: string;
    onHand: number;
    daysOfCover: number | null;
    reorderPoint: number | null;
    safetyStock: number | null;
    stockoutProbability: number | null;
  }>;
}

const restock = analysis<RestockRegister>({
  title: 'What to buy back',
  register: 'reorder register',
  answers: 'What is about to run out, and how likely it is to run out first',
  window: () => 'demand over the last 90 days, at the service level in the params',
  path: (rid) => `/analytics/inventory-science/${rid}`,
  graphs: ['table', 'bars', 'combo'],
  graphNote:
    'The table is first because a reorder list is read row by row, not skimmed as a shape. Bars rank the same rows by stockout probability, and bars and a line sets the days of cover beside them. No line, area or scatter: this is a list at one moment, not a series.',
  select: (raw) => {
    const d = obj(raw);
    const p = obj(d.params);
    return {
      params: {
        serviceLevel: num(p.serviceLevel),
        leadTimeDays: num(p.leadTimeDays),
        demandWindowDays: num(p.demandWindowDays),
      },
      basis: d.basis as Record<string, string>,
      skuCount: num(d.skuCount) ?? 0,
      reorderCount: num(d.reorderCount) ?? 0,
      reorderList: arr(d.reorderList).map((s) => ({
        id: str(s.id),
        name: str(s.name),
        onHand: num(s.onHand) ?? 0,
        daysOfCover: num(s.daysOfCover),
        reorderPoint: num(s.reorderPoint),
        safetyStock: num(s.safetyStock),
        stockoutProbability: num(s.stockoutProbability),
      })),
    };
  },
  view: (r) => {
    const basis = [r.basis?.demand, r.basis?.reorderScience, r.basis?.costDerived];
    const figures = [
      { label: 'Wines on the register', value: figure(r.skuCount) },
      { label: 'Below their reorder point', value: figure(r.reorderCount) },
      { label: 'Service level', value: ratioPct(r.params.serviceLevel, 0) },
      { label: 'Lead time assumed', value: figure(r.params.leadTimeDays) },
    ];
    if (r.skuCount === 0)
      return {
        say: 'No wine came back from the inventory register, so there is nothing to reorder and nothing to say about cover.',
        figures,
        notes: [],
        basis,
      };
    if (r.reorderList.length === 0)
      return {
        say: `Nothing is below its reorder point. That is a real answer about ${countOf(r.skuCount, 'wine', 'wines')}, not an empty register.`,
        glance: { label: 'Below their reorder point', value: figure(0) },
        figures,
        notes: [],
        basis,
      };
    // Every row below its reorder point, highest risk first: the drawing cuts
    // it with ties kept and never extends a tie at 0% (rp-rank.ts, ADR 0272).
    const restock = r.reorderList;
    const restockLabels = shortLabels(
      restock.map((s) => s.name),
      12,
    );
    return {
      cats: {
        data: restock.map((s, k) => ({
          label: restockLabels[k],
          value: s.stockoutProbability,
          full: `${s.name} · ${figure(s.onHand)} on hand`,
        })),
        // Caption only: the lowest stockout risk answers nothing.
        rank: { cap: 14, noun: 'wines', by: 'stockout risk' },
        xLabel: 'wine',
        yLabel: 'stockout risk',
        unit: 'chance of running out before the delivery',
        format: (v) => ratioPct(v, 0),
        measureLabel: 'Stockout risk',
        measures: [
          {
            key: 'cover',
            label: 'Days of cover',
            unit: 'days',
            format: (v) => figure(v),
            // Every row, cut with the bars (rankSlice), so the line sits on the same wines.
            values: restock.map((s) => s.daysOfCover),
          },
        ],
      },
      table: {
        cols: [
          { key: 'n', label: 'Wine' },
          { key: 'o', label: 'On hand', numeric: true },
          { key: 'd', label: 'Days of cover', numeric: true },
          { key: 'r', label: 'Reorder at', numeric: true },
          { key: 'p', label: 'Stockout risk', numeric: true },
        ],
        rows: r.reorderList.map((s) => ({
          key: s.id,
          cells: [
            s.name,
            figure(s.onHand),
            figure(s.daysOfCover),
            figure(s.reorderPoint),
            ratioPct(s.stockoutProbability, 0),
          ],
          raw: [s.name, s.onHand ?? null, s.daysOfCover ?? null, s.reorderPoint ?? null, s.stockoutProbability ?? null],
        })),
        // The riskiest few of a longer list are a part: not sorted, and its headers say why.
        whole: r.reorderCount <= r.reorderList.length,
        more:
          r.reorderCount > r.reorderList.length
            ? `${figure(r.reorderCount)} wines are below their reorder point; the ${figure(r.reorderList.length)} at the highest risk are listed.`
            : undefined,
      },
      figures,
      notes: [
        'A days-of-cover em dash means the wine has no measured demand — it cannot run out on a rate nobody has observed.',
      ],
      basis,
    };
  },
});

/* ───────────────────────────────────────────────── 11. the writing desk ── */

/**
 * The writing desk — where a report used to be promised, and now points at the
 * place one is actually written.
 *
 * Until 2026-09-17 this cutting rendered a disabled "Write this sheet up": the
 * only endpoint behind it, `POST /reports/generate`, filed a `generated_reports`
 * row marked `pending` that nothing ever wrote (OD-81). The founder's answer
 * (ADR 0149 row 20) was a real export, and it lives under the sheet
 * (`ExportsShelf.tsx`): a cutting is written by the gateway to a CSV and a page
 * laid out for print, with the status the server holds. `/reports/generate`
 * now answers 410. So the desk no longer carries a dead button; it says where
 * the writing happens, and keeps the archive one link away.
 */
const writing = analysis<null>({
  title: 'The writing desk',
  register: 'report archive',
  answers: 'Where a cutting is written up — the shelf under the sheet (OD-81)',
  window: () => 'no register: this cutting reads nothing',
  path: null,
  graphs: [],
  graphNote:
    'No drawing at all: there is no register behind this cutting to draw. It is here to say where reports are written.',
  select: () => null,
  view: () => ({
    node: (
      <div style={{ display: 'grid', gap: 8 }}>
        <p className="rp-note">Reports are written up under this sheet, as a CSV and a page to print.</p>
        <div className="rp-row" style={{ gap: 10 }}>
          <a href="#rp-exports" className="rp-link rp-ink rp-focus rp-no-drag">
            Go to what is written up
          </a>
          <Link to="/documents-reports" className="rp-link rp-ink rp-focus rp-no-drag">
            Open the document archive
          </Link>
        </div>
      </div>
    ),
    figures: [],
    notes: [],
    basis: [],
  }),
});

export { quadrants, ledger, seats, service, restock, writing };
