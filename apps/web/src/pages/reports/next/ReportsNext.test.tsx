/**
 * ReportsNext render contract — the MERGE verdict's structural promises, the
 * second pass's two switches, and every honesty rule the sheet enforces.
 *
 * The founder's named requirements, each with a test that fails if it goes:
 *  - the drag-to-rearrange canvas is BACK, with one toggle ("Arrange the
 *    sheet") that rules the paper and one that writes the arrangement;
 *  - **every cutting can change its drawing**, and only to a drawing that is
 *    true of its data — the week's shape is offered no heat map, figures of
 *    record no bars;
 *  - **every cutting can change its subject**, from a catalogue of analyses the
 *    gateway actually serves; one can be taken off and put back;
 *  - both choices persist with the layout, in one preference;
 *  - the ⌘K palette never fabricates: it lists engine sentences verbatim and
 *    says in words that free-text answers do not exist;
 *  - "more graphs" have real producers — a register with no producer renders a
 *    sentence, not an empty axis;
 *  - the report generator is disabled with its reason, because it writes nothing.
 *
 * Plus the three gateway shapes fixed on 2026-09-03 (`financial.cogs` null,
 * `forecast.modelFitted` false, `seasonality.tie` true), read here as the page
 * reads them.
 *
 * The data hook is mocked, so these assertions are about the page, not the
 * gateway. A test that would pass against the scaffold is not a test: every
 * case below names a string or a role the scaffold does not have.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { decodeSheet, defaultSheet, encodeSheet } from './useReportsNextData';
import { CATALOGUE } from './rp-catalogue';
import { ranked } from './rp-rank';
import { DEFAULT_ON, DEFAULT_SLOTS, SHEET_MIN_H, SHEET_MIN_W } from './rp-sheet';
import { heldBackFailure } from './rp-format';
import { isStrip, STRIP_ROWS } from './rp-strip';
import { withheldSentences } from './rp-registers-trade';

/**
 * The two registers added in the fourth pass decode heavily on the way in
 * (`goals` reshapes a progress payload; `bench` gathers three registers'
 * payloads), so their fixtures go through the catalogue's own `select` — which
 * is what the data layer does, and which pins the decoder as well as the view.
 */
const decode = (id: 'goals' | 'bench', raw: unknown) => CATALOGUE[id].select(raw);

const hook = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
/** What the page last asked the data layer to READ — the draft included. */
const asked = vi.hoisted(() => ({
  showing: undefined as unknown,
  place: undefined as unknown,
  days: undefined as unknown,
  alsoRead: undefined as unknown,
  compare: undefined as unknown,
}));

vi.mock('./useReportsNextData', async () => {
  const actual = await vi.importActual<typeof import('./useReportsNextData')>(
    './useReportsNextData',
  );
  return {
    ...actual,
    useReportsNextData: (...args: unknown[]) => {
      asked.days = args[0];
      asked.showing = args[2];
      asked.place = args[3];
      asked.alsoRead = args[4];
      asked.compare = args[5];
      return hook.current;
    },
  };
});

import ReportsNext from './ReportsNext';

/** A register that answered. */
function ok<T>(data: T) {
  return { data, loading: false, failure: null, refetch: vi.fn() };
}
/** A register still in flight. */
const pending = { data: undefined, loading: true, failure: null, refetch: vi.fn() };
/** A register that broke, or refused. */
function broke(status: number | null, message = 'boom') {
  return {
    data: undefined,
    loading: false,
    failure: { status, message, forbidden: status === 403 || status === 401 },
    refetch: vi.fn(),
  };
}

/** The real `saveSheet` returns the preference write's promise; this one lands. */
const saveSheet = vi.fn((_next: unknown) => Promise.resolve());

/** The export desk (OD-81), stubbed; its own render contract is ExportsShelf.test.tsx. */
const exportStub = {
  canExport: true,
  readOnlyReason: null as string | null,
  exports: [] as unknown[] | undefined,
  total: 0 as number | null,
  loading: false,
  listFailure: null,
  refetch: vi.fn(),
  busy: null as string | null,
  error: null as string | null,
  clearError: vi.fn(),
  request: vi.fn(),
  retry: vi.fn(),
  download: vi.fn(),
};

const READING = [
  {
    ruleKey: 'insight:a',
    sentence: 'Barolo sold 32% above its own average this week.',
    category: 'sales',
    score: 9,
    entityLabel: 'Barolo',
  },
  {
    ruleKey: 'insight:b',
    sentence: 'Tuesday is your quietest night for reds.',
    category: 'tables',
    score: 4,
    entityLabel: null,
  },
];

const TILL = {
  posConnected: true,
  revenue: 4210,
  checkCount: 96,
  from: '2026-08-03',
  to: '2026-09-01',
  days: 30,
  dailySeries: [
    { date: '2026-08-04', revenue: 310 },
    { date: '2026-08-11', revenue: 480 },
  ],
};

/** The goals desk's writes, stubbed. `beforeEach` clears the calls. */
const deskStub = {
  canWrite: true,
  readOnlyReason: null as string | null,
  busy: null as string | null,
  refusals: {} as Record<string, string>,
  dismissRefusal: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  archive: vi.fn(),
  ask: vi.fn(),
  asking: null as string | null,
  proposal: null as unknown,
  dismiss: vi.fn(),
  place: vi.fn(),
  /** The book of scenarios (ADR 0120). Replaced per-case below. */
  scenarios: { book: undefined, loading: false, failure: null } as unknown,
  /**
   * Asking Mudavym for a scenario the book does not carry (ADR 0120 Q4).
   * `note` and `error` are set per-case: the page must print the GATEWAY's
   * confirmation and only after it accepted, never one of its own on submit.
   */
  scenarioRequest: {
    send: vi.fn(),
    busy: false,
    note: null as string | null,
    error: null as string | null,
    reset: vi.fn(),
  },
};

/**
 * `GET /analytics/goal-scenarios`, as the desk hands it to the form.
 *
 * Two servable rows and one that cannot be held, because the picker has to be
 * shown doing three different things: filling the form, printing a range with
 * its source, and refusing to let a measure the gateway does not serve be
 * chosen at all.
 */
const SCENARIO_BOOK = {
  caveat: 'A range from a report is a fact about the houses in that report, not about yours.',
  basis: 'This is a book of scenarios, not a reading of your books.',
  counts: { total: 3, servable: 2, needsAMetric: 1 },
  scenarios: [
    {
      id: 'hold-purchasing-spend',
      name: 'Hold purchasing spend',
      question: 'Keep what we spend with vendors under a line we set.',
      metricKey: 'purchase_spend',
      metricLabel: 'Purchasing spend',
      needsMetric: null,
      direction: 'at_most' as const,
      period: 'month' as const,
      range: {
        kind: 'published' as const,
        words: 'a median of 32.0% of sales among fullservice operators in 2024',
        source: 'National Restaurant Association',
        url: 'https://www.restaurant.org/example',
        published: '2025-08-27',
        caveat: 'That is a ratio to sales, not an absolute ceiling.',
      },
      cuttingId: 'pacing',
      cuttingWhy: 'Spend pacing is the register the ceiling is read from.',
      cuttingAnswers: 'Whether buying is running hot or cold',
      producer: 'ceiling-held' as const,
      ruleKeys: ['spend_acceleration'],
      servable: true,
    },
    {
      id: 'serve-more-checks',
      name: 'Serve more checks',
      question: 'Bring more guests through the room over the month.',
      metricKey: 'checks',
      metricLabel: 'Checks served',
      needsMetric: null,
      direction: 'at_least' as const,
      period: 'month' as const,
      range: { kind: 'none' as const, why: 'Guest counts are a house figure.' },
      cuttingId: 'till',
      cuttingWhy: 'Through the till counts the checks themselves.',
      cuttingAnswers: 'What guests actually paid',
      producer: 'goal-reached' as const,
      ruleKeys: [],
      servable: true,
    },
    {
      id: 'waste-ratio',
      name: 'Waste less of what we buy',
      question: 'Cut the share of what we bought that never reached a guest.',
      metricKey: null,
      metricLabel: null,
      needsMetric: 'waste_pct — nothing in this gateway records waste as an event.',
      direction: 'at_most' as const,
      period: 'month' as const,
      range: {
        kind: 'published' as const,
        words: 'Restaurant food waste typically runs 4% to 10% of food purchases.',
        source: 'Supy',
        url: 'https://supy.io/example',
        published: '2025-02-03',
        caveat: 'Read second-hand from a vendor blog.',
      },
      cuttingId: null,
      cuttingWhy: 'No cutting reads waste, because nothing writes it.',
      cuttingAnswers: null,
      producer: null,
      ruleKeys: [],
      servable: false,
    },
  ],
};

/** `GET /analytics/goals/:rid/progress` — three goals, three different truths. */
const GOALS = {
  status: 'active',
  goals: [
    {
      goal: {
        id: 'g1',
        name: 'Lift wine revenue',
        metric_key: 'wine_revenue',
        direction: 'at_least',
        deadline: '2026-12-31',
        period: 'custom',
        baseline_value: 1000,
      },
      metricLabel: 'Wine revenue',
      unit: 'currency',
      current: 4200,
      target: 9000,
      progressPct: 0.4667,
      expectedByNow: 3000,
      onTrack: true,
      daysLeft: 40,
      projectedAtDeadline: 9400,
      projectionHitsTarget: true,
    },
    {
      goal: {
        id: 'g2',
        name: 'Hold purchasing',
        metric_key: 'purchase_spend',
        direction: 'at_most',
        deadline: null,
        period: 'month',
        baseline_value: null,
      },
      metricLabel: 'Purchasing spend',
      unit: 'currency',
      current: null,
      target: 4000,
      progressPct: null,
      expectedByNow: null,
      onTrack: null,
      daysLeft: null,
      projectedAtDeadline: null,
      projectionHitsTarget: null,
    },
    {
      goal: {
        id: 'g3',
        name: 'Attach rate',
        metric_key: 'wine_attach_rate',
        direction: 'at_least',
        deadline: null,
        period: 'month',
        baseline_value: null,
      },
      unreadable: true,
      reason: 'the pos_checks query failed',
    },
  ],
  total: 3,
  computed: 3,
  truncated: false,
  supportedMetrics: [
    { key: 'wine_revenue', label: 'Wine revenue', unit: 'currency' },
    { key: 'purchase_spend', label: 'Purchasing spend', unit: 'currency' },
  ],
  basis: {
    current: 'each goal recomputed over the window that opens on its creation date',
    peers: 'no other restaurant’s books are in this comparison',
  },
};

/**
 * The benchmark cutting's three sources, as `useReportsNextData` hands them
 * to `select`: cashflow, seasonality and the active goals list (audit G9).
 *
 * `paceDeltaPct` and `trendPerDayPct` are the engine's 0–1 fractions (1200
 * against 900 is 0.3333). They used to be written here as percentages, the
 * same mistake `pct` made, so nothing caught +20.7% a day printing "+0.21%".
 */
const BENCH = {
  cashflow: {
    basis: { outflow: 'delivered procurement_orders' },
    spendLast30d: 1200,
    spendPrev30d: 900,
    paceDeltaPct: 0.3333,
    committedOpenOrders: 400,
    openOrderCount: 2,
  },
  seasonality: {
    weekdayProfile: [{ day: 'Monday', mean: 2, stdev: 1, n: 12 }],
    bestDay: 'Friday',
    worstDay: 'Monday',
    tie: false,
    trendPerDayPct: -0.004,
    basis: { weekday: 'mean units per weekday over 90d', extremes: 'single weekdays' },
  },
  goals: [
    {
      name: 'Lift wine revenue',
      metric_key: 'wine_revenue',
      baseline_value: 1000,
      current_value: 4200,
      target_value: 9000,
      direction: 'at_least',
    },
  ],
};

function base() {
  return {
    restaurantId: 'r1',
    goalsDesk: deskStub,
    exportDesk: exportStub,
    reading: ok(READING),
    registers: {
      reading: ok(READING),
      till: ok(TILL),
      goals: ok(decode('goals', GOALS)),
      bench: ok(decode('bench', BENCH)),
      pacing: ok({
        basis: { outflow: 'delivered procurement_orders' },
        spendLast30d: 1200,
        spendPrev30d: 900,
        paceDeltaPct: 0.3333,
        projectedNext4Weeks: null,
        committedOpenOrders: 400,
        openOrderCount: 2,
      }),
      week: ok({
        weekdayProfile: [
          { day: 'Monday', mean: 2, stdev: 1, n: 12 },
          { day: 'Friday', mean: 6, stdev: 2, n: 12 },
        ],
        bestDay: 'Friday',
        worstDay: 'Monday',
        tie: false,
        trendPerDayPct: -0.004,
        basis: { weekday: 'mean units per weekday over 90d', extremes: 'single weekdays' },
      }),
      ahead: ok({
        model: 'holt_winters',
        modelFitted: true,
        horizon: 14,
        history: { dates: ['2026-08-30', '2026-08-31'], values: [2, 3] },
        forecast: [{ date: '2026-09-01', value: 2.5 }],
        totalForecastDemand: 35,
        accuracy: { mape: 18.2, scoredPoints: 60, basis: 'rolling one-step-ahead' },
        basis: { model: 'holt_winters fitted on 120 days of history' },
      }),
      quadrants: ok({
        basis: { velocity: 'units/day', margin: 'menu price − cost' },
        costCoverage: { total: 10, priced: 4, unpriced: 6, complete: false },
        medians: { velocityPerDay: 0.2, marginPerBottle: 12 },
        counts: { star: 1, plowhorse: 0, puzzle: 1, dog: 0, unclassified: 6 },
        items: [
          {
            id: 'w1',
            name: 'Barolo',
            velocityPerDay: 0.5,
            marginPerBottle: 22,
            marginPct: 0.4,
            quadrant: 'star',
          },
          {
            id: 'w2',
            name: 'Nebbiolo',
            velocityPerDay: 0.1,
            marginPerBottle: null,
            marginPct: null,
            quadrant: null,
          },
        ],
      }),
      ledger: ok({
        basis: {
          revenue: 'unit_price × on-hand qty',
          cogs: 'cost of what the till sold (365d) — 4 items',
          inventoryValue: 'on-hand qty × unit cost',
        },
        costCoverage: { total: 10, priced: 4, unpriced: 6, complete: false },
        inventoryValue: null,
        cogs: 8400,
        revenue: 21000,
        grossMargin: null,
        cogsRatio: null,
        inventoryTurnover: null,
        daysInventoryOutstanding: null,
        gmroi: null,
        deadStockCapital: null,
      }),
    } as Record<string, unknown>,
    tillDays: 30,
    setTillDays: vi.fn(),
    warmTillWindow: vi.fn(),
    sheet: defaultSheet(),
    saveSheet,
    sheetKnown: true,
    currency: { state: 'stated' as const, code: 'USD' as string | null },
    sheetUnread: null as string | null,
    sheetStale: null as string | null,
    refetchAll: vi.fn(),
  };
}

/** Replace one register's payload without restating the other six. */
function withRegister(id: string, value: unknown) {
  const b = base();
  return { ...b, registers: { ...b.registers, [id]: value } };
}

/** On a card, compare, grain and weekdays wait behind one button. */
const openWays = () =>
  fireEvent.click(
    within(screen.getByRole('region', { name: 'Through the till' })).getByRole('button', { name: 'Compare and filter' }),
  );

/** The arranged sheet, unless the address names a view; the glance is painted by `glance()`. */
function paint(address = '/reports') {
  const at = address.includes('view=') ? address : `${address}${address.includes('?') ? '&' : '?'}view=sheet`;
  return render(
    <MemoryRouter initialEntries={[at]}>
      <ReportsNext />
      <LinkProbe />
    </MemoryRouter>,
  );
}

/** Prints the page link's query, so a test can read what the page wrote. */
function LinkProbe() {
  const { search } = useLocation();
  // The view is `paint()`'s own, so it is left out of `link`; `address` is the whole query.
  const params = new URLSearchParams(search);
  if (params.get('view') === 'sheet') params.delete('view');
  const rest = params.toString().replace(/%2C/g, ',');
  return (
    <>
      <span data-testid="link">{rest && `?${rest}`}</span>
      <span data-testid="address">{search}</span>
    </>
  );
}

const arrange = () => fireEvent.click(screen.getByText('Arrange the sheet'));
/** Press "Rule it off" and let the preference write settle, as the page waits for it. */
const ruleItOff = () =>
  act(async () => {
    fireEvent.click(screen.getByText('Rule it off'));
  });

beforeEach(() => {
  vi.clearAllMocks();
  deskStub.canWrite = true;
  deskStub.readOnlyReason = null;
  deskStub.refusals = {};
  deskStub.busy = null;
  deskStub.asking = null;
  deskStub.proposal = null;
  deskStub.scenarios = { book: SCENARIO_BOOK, loading: false, failure: null };
  deskStub.scenarioRequest.busy = false;
  deskStub.scenarioRequest.note = null;
  deskStub.scenarioRequest.error = null;
  hook.current = base();
});

describe('ReportsNext — the sheet', () => {
  it('lays out every cutting', () => {
    paint();
    for (const title of [
      'The reading',
      'Through the till',
      'Spend pacing',
      'The week’s shape',
      'What’s coming',
      'Margin against movement',
      'Figures of record',
      'The writing desk',
    ]) {
      expect(screen.getByRole('region', { name: title })).toBeInTheDocument();
    }
  });

  it('prints the window each register speaks about, under its own title', () => {
    paint();
    // The page-level 7/30/90 selector is gone because ten of the eleven
    // registers are computed over a window the SERVER fixes. Each says which.
    expect(
      within(screen.getByRole('region', { name: 'The week’s shape' })).getByText(
        'the last 90 days of the consumption log',
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Figures of record' })).getByText(
        '365 days of the till; the cellar as it stands today',
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Through the till' })).getByText(
        'the last 30 days of POS checks',
      ),
    ).toBeInTheDocument();
  });

  it('brings the drag-to-rearrange canvas back: one toggle rules the paper, one writes it', async () => {
    const { container } = paint();
    const sheet = container.querySelector('.rp-sheet') as HTMLElement;
    expect(sheet).toHaveAttribute('data-arranging', 'false');

    arrange();
    expect(sheet).toHaveAttribute('data-arranging', 'true');
    expect(screen.getByText(/Drag a cutting to move it/)).toBeInTheDocument();
    expect(screen.getByText(/Pull its corner to resize/)).toBeInTheDocument();

    // A cutting can be taken off the sheet and put back by name.
    const reading = screen.getByRole('region', { name: 'The reading' });
    fireEvent.click(within(reading).getByText('Take off'));
    expect(screen.queryByRole('region', { name: 'The reading' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'The reading' }));
    expect(screen.getByRole('region', { name: 'The reading' })).toBeInTheDocument();

    await ruleItOff();
    expect(saveSheet).toHaveBeenCalledTimes(1);
    expect(sheet).toHaveAttribute('data-arranging', 'false');
    expect(await screen.findByText('Ruled off.')).toBeInTheDocument();
  });

  it('draws the footer only after the insight read answers, so it never jumps (p16-7)', () => {
    const b = base();
    hook.current = { ...b, reading: { ...b.reading, loading: true, data: undefined } } as unknown as typeof b;
    const { unmount } = paint();
    expect(document.querySelector('.rp-foot')).toBeNull();
    unmount();
    hook.current = { ...b, reading: { ...b.reading, loading: false, data: undefined, failure: 'x' } } as unknown as typeof b;
    paint();
    expect(document.querySelector('.rp-foot')).not.toBeNull();
  });

  it('carries exactly one period control, and it lives inside the cutting it governs', () => {
    paint();
    const till = screen.getByRole('region', { name: 'Through the till' });
    // Exactly one window picker exists, and it is inside the ONE cutting whose
    // endpoint takes a `days` parameter. A page-level 7/30/90 selector would be
    // lying about the ten registers whose window the server fixes.
    expect(screen.getAllByRole('group', { name: 'Till window' })).toHaveLength(1);
    expect(within(till).getByRole('group', { name: 'Till window' })).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).queryByRole('button', { name: '30 days' })).toBeNull();
  });

  it('asks nothing while you are reading: no drawing or subject control until Arrange', () => {
    paint();
    const till = screen.getByRole('region', { name: 'Through the till' });
    expect(within(till).queryByLabelText('Draw Through the till as')).toBeNull();
    expect(within(till).queryByLabelText('Show instead of Through the till')).toBeNull();
    arrange();
    expect(within(till).getByLabelText('Draw Through the till as')).toBeInTheDocument();
    expect(within(till).getByLabelText('Show instead of Through the till')).toBeInTheDocument();
  });

  it('[REVERT-FAILS] arranging mounts the controls of the cards on screen first and the rest a task later (r111-4)', async () => {
    paint();
    // A card is on screen when its box meets the viewport; the till is, every other card sits far below it.
    const box = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const onScreen = this.getAttribute('aria-label') === 'Through the till';
      const top = onScreen ? 100 : 5000;
      return { top, bottom: top + 300, left: 0, right: 300, width: 300, height: 300, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
    try {
      arrange();
      const cards = screen.getAllByRole('region').filter((r) => r.classList.contains('rp-cut'));
      const till = screen.getByRole('region', { name: 'Through the till' });
      const withControls = () => cards.filter((c) => c.querySelector('.rp-cut__controls')).length;
      expect(within(till).getByLabelText('Show instead of Through the till')).toBeInTheDocument();
      expect(cards.length).toBeGreaterThan(1);
      expect(withControls()).toBe(1);
      // The task after the first paint: a loaded machine may take longer than one frame to get there.
      await waitFor(() => expect(withControls()).toBe(cards.length), { timeout: 4000 });
    } finally {
      box.mockRestore();
    }
  });
});

describe('ReportsNext — the drawing is the reader’s, within what is true', () => {
  it('offers a register every drawing its data supports, and switches to it', () => {
    paint();
    arrange();
    const till = screen.getByRole('region', { name: 'Through the till' });
    const picker = within(till).getByLabelText('Draw Through the till as') as HTMLSelectElement;
    expect(Array.from(picker.options).map((o) => o.textContent)).toEqual([
      'Area',
      'Line',
      // r114 g3: the takings summed day by day; it needs no count of checks.
      'Running total',
      'Bars',
      // This fixture's days carry no count of checks, so there are no Checks
      // or Average check to draw (r100 M1); at 30 days the 7-day average of a
      // trading day needs only the takings, so bars and a line are offered (r109 g2).
      'Bars and a line',
      'Heat map',
      'Table',
      'One figure',
    ]);

    // The heat map is a real table, so it is legible here as well as on screen.
    fireEvent.change(picker, { target: { value: 'heatmap' } });
    expect(within(till).getByText(/weekday against week beginning/)).toBeInTheDocument();
    expect(within(till).getByLabelText(/Aug 4, \$310/)).toBeInTheDocument();

    // …and the same register as rows.
    fireEvent.change(picker, { target: { value: 'table' } });
    expect(within(till).getByRole('columnheader', { name: 'Taken' })).toBeInTheDocument();

    // …and reduced to its headline figure.
    fireEvent.change(picker, { target: { value: 'figure' } });
    expect(within(till).getByText('$4,210')).toBeInTheDocument();
  });

  it('does not offer a drawing the data cannot support, and says why', () => {
    paint();
    arrange();
    const week = screen.getByRole('region', { name: 'The week’s shape' });
    const weekPicker = within(week).getByLabelText('Draw The week’s shape as') as HTMLSelectElement;
    const weekTypes = Array.from(weekPicker.options).map((o) => o.value);
    expect(weekTypes).toContain('bars');
    // Seasonality returns one dimension; a heat map needs two.
    expect(weekTypes).not.toContain('heatmap');
    expect(weekTypes).not.toContain('scatter');
    expect(within(week).getByText(/No heat map: seasonality returns one dimension/)).toBeInTheDocument();

    // Eight figures in four different units cannot share one axis.
    const ledger = screen.getByRole('region', { name: 'Figures of record' });
    const ledgerTypes = Array.from(
      (within(ledger).getByLabelText('Draw Figures of record as') as HTMLSelectElement).options,
    ).map((o) => o.value);
    expect(ledgerTypes).toEqual(['table', 'figure']);
    expect(within(ledger).getByText(/four different units/)).toBeInTheDocument();
  });

  it('keeps the drawing with the layout, in the one preference', async () => {
    paint();
    arrange();
    const till = screen.getByRole('region', { name: 'Through the till' });
    fireEvent.change(within(till).getByLabelText('Draw Through the till as'), {
      target: { value: 'bars' },
    });
    await ruleItOff();

    const saved = saveSheet.mock.calls[0][0] as {
      cuttings: Array<{ id: string; graph: string; slot: unknown }>;
    };
    const cutting = saved.cuttings.find((c) => c.id === 'till');
    expect(cutting?.graph).toBe('bars');
    expect(cutting?.slot).toEqual(DEFAULT_SLOTS.till);
  });
});

describe('ReportsNext — the subject is the reader’s too', () => {
  it('swaps a cutting for another analysis in the same square of paper', async () => {
    paint();
    arrange();
    const quad = screen.getByRole('region', { name: 'Margin against movement' });
    fireEvent.change(within(quad).getByLabelText('Show instead of Margin against movement'), {
      target: { value: 'seats' },
    });
    // The wine analysis is gone and the room is in its place — the founder's
    // "if it was showing the wine analysis, then maybe people don't want it".
    expect(screen.queryByRole('region', { name: 'Margin against movement' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'The room' })).toBeInTheDocument();

    // …and it is READ straight away, rather than shimmering until the sheet is
    // ruled off. You cannot choose an analysis you cannot see.
    expect(asked.showing).toContain('seats');
    expect(asked.showing).not.toContain('quadrants');

    await ruleItOff();
    const saved = saveSheet.mock.calls[0][0] as { cuttings: Array<{ id: string; slot: unknown }> };
    expect(saved.cuttings.find((c) => c.id === 'seats')?.slot).toEqual(DEFAULT_SLOTS.quadrants);
    expect(saved.cuttings.some((c) => c.id === 'quadrants')).toBe(false);
  });

  it('offers the whole catalogue; one already on the sheet trades places, never twice (r112 g2)', () => {
    paint();
    arrange();
    const quad = screen.getByRole('region', { name: 'Margin against movement' });
    const swap = within(quad).getByLabelText(
      'Show instead of Margin against movement',
    ) as HTMLSelectElement;
    const options = Array.from(swap.options);
    // Fifteen since r115: the goals desk and the benchmark joined, then the till by hour and by check size.
    expect(options).toHaveLength(15);
    expect(options.map((o) => o.value)).toEqual(expect.arrayContaining(['goals', 'bench', 'hours', 'sizes']));
    const already = options.find((o) => o.value === 'till');
    expect(already?.disabled).toBe(false);
    expect(already?.textContent).toBe('Through the till: trade places');
    expect(options.find((o) => o.value === 'quadrants')?.textContent).toBe('Margin against movement');
    expect(options.find((o) => o.value === 'service')?.disabled).toBe(false);
  });

  it('adds a catalogued cutting the default sheet does not carry', () => {
    hook.current = {
      ...base(),
      registers: {
        ...base().registers,
        restock: ok({
          params: { serviceLevel: 0.95, leadTimeDays: 7, demandWindowDays: 90 },
          basis: { demand: 'wine_consumption_log units/day over 90d' },
          skuCount: 40,
          reorderCount: 2,
          reorderList: [
            {
              id: 's1',
              name: 'Chablis',
              onHand: 2,
              daysOfCover: 3,
              reorderPoint: 6,
              safetyStock: 2,
              stockoutProbability: 0.4,
            },
          ],
        }),
      },
    };
    paint();
    arrange();
    expect(screen.queryByRole('region', { name: 'What to buy back' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'What to buy back' }));
    const restock = screen.getByRole('region', { name: 'What to buy back' });
    expect(within(restock).getByText('Chablis')).toBeInTheDocument();
    expect(within(restock).getByText('Below their reorder point')).toBeInTheDocument();
  });

  it('says so when the reader has taken every cutting off, instead of showing blank paper', () => {
    hook.current = { ...base(), sheet: { cuttings: [] } };
    paint();
    expect(screen.getByText(/Every cutting has been taken off this sheet/)).toBeInTheDocument();
  });
});

describe('ReportsNext — the sheet codec', () => {
  it('round-trips positions and drawings through one preference key', () => {
    const sheet = defaultSheet();
    sheet.cuttings[1].graph = 'heatmap';
    const decoded = decodeSheet(encodeSheet(sheet));
    expect(decoded.cuttings).toEqual(sheet.cuttings);
  });

  it('keeps the order the reader left the sheet in, which a narrow ruling reads by', () => {
    const sheet = defaultSheet();
    sheet.cuttings.reverse();
    const decoded = decodeSheet(encodeSheet(sheet));
    expect(decoded.cuttings.map((c) => c.id)).toEqual(sheet.cuttings.map((c) => c.id));
  });

  it('reads a sheet saved before v4 in the wide reading order, not catalogue order', () => {
    // Before v4 blocks were written in catalogue order; the order a phone read
    // was row then column, so that is the order the list takes.
    const decoded = decodeSheet({
      v: 3,
      blocks: [
        { i: 'reading', x: 0, y: 8, w: 6, h: 4, g: 'table', on: true },
        { i: 'till', x: 6, y: 0, w: 6, h: 8, g: 'area', on: true },
        { i: 'goals', x: 0, y: 0, w: 6, h: 8, g: 'table', on: true },
        { i: 'bench', on: false },
      ],
    });
    expect(decoded.cuttings.map((c) => c.id)).toEqual(['goals', 'till', 'reading']);
  });

  it('upgrades a sheet saved by the first pass rather than discarding it', () => {
    const v1 = {
      v: 1,
      blocks: [
        { i: 'till', x: 0, y: 0, w: 6, h: 8, hidden: false },
        { i: 'ledger', x: 6, y: 0, w: 6, h: 8, hidden: true },
      ],
    };
    const decoded = decodeSheet(v1);
    // The saved slot and the deliberate removal both survive…
    expect(decoded.cuttings[0]).toEqual({
      id: 'till',
      slot: { x: 0, y: 0, w: 6, h: 8 },
      graph: 'area',
    });
    expect(decoded.cuttings.some((c) => c.id === 'ledger')).toBe(false);
    // …and the two analyses that did not exist when this blob was written are
    // added at the foot, because their absence was never a decision.
    expect(decoded.cuttings.map((c) => c.id)).toEqual(['till', 'goals', 'bench']);
    expect(decoded.cuttings[1].slot.y).toBe(8);
  });

  it('never resurrects a cutting the reader took off, only ones that did not exist', () => {
    // A v3 blob is current: every id in it was offered, so `on: false` is a
    // decision and must be honoured. Nothing is added back.
    const decoded = decodeSheet({
      v: 3,
      blocks: [
        { i: 'till', x: 0, y: 0, w: 6, h: 8, g: 'area', on: true },
        { i: 'goals', on: false },
        { i: 'bench', on: false },
      ],
    });
    expect(decoded.cuttings.map((c) => c.id)).toEqual(['till']);
  });

  it('drops a drawing that is no longer true of its analysis', () => {
    // `ledger` supports table and figure only; a stored heat map is a stale
    // preference, not an instruction to draw an impossible chart.
    const decoded = decodeSheet({
      v: 2,
      blocks: [{ i: 'ledger', x: 0, y: 0, w: 4, h: 4, g: 'heatmap', on: true }],
    });
    expect(decoded.cuttings[0].graph).toBe('table');
  });

  it('falls back to the house sheet for a blob it cannot read', () => {
    expect(decodeSheet({ v: 9, blocks: 'nonsense' })).toEqual(defaultSheet());
    expect(decodeSheet(undefined)).toEqual(defaultSheet());
  });
});

describe('ReportsNext — the palette never fabricates', () => {
  it('lists engine sentences and says plainly that free-text answers do not exist', () => {
    paint();
    fireEvent.click(screen.getByRole('button', { name: 'Ask the book' }));
    const dialog = screen.getByRole('dialog', { name: 'Ask the book' });
    expect(within(dialog).getByText(READING[1].sentence)).toBeInTheDocument();
    expect(within(dialog).getByText(/does not answer\s+free-text questions/)).toBeInTheDocument();
  });

  it('answers a question it cannot match with a count, not with a sentence of its own', () => {
    paint();
    fireEvent.click(screen.getByRole('button', { name: 'Ask the book' }));
    const dialog = screen.getByRole('dialog', { name: 'Ask the book' });
    fireEvent.change(within(dialog).getByPlaceholderText(/Search what the engine/), {
      target: { value: 'why did prosecco margin jump' },
    });
    expect(within(dialog).getByText(/Nothing the engine has said mentions that/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/Prosecco \(\+/)).not.toBeInTheDocument();
  });

  it('wears the house panel: portalled, tokened, and closed by Esc (ADR 0112)', () => {
    // Was `.rp-ask` + `.rp-ask__scrim` + a hand-rolled `role="dialog"` card with
    // its own Esc listener and its own animate(settle). The primitive owns all
    // of it now; the copy in the footer is unchanged.
    paint();
    fireEvent.click(screen.getByRole('button', { name: 'Ask the book' }));
    const root = document.querySelector('.mdv-ovl') as HTMLElement;
    expect(root).not.toBeNull();
    expect(root.parentElement).toBe(document.body);
    expect(root).toHaveClass('mdv-ovl--panel', 'mudavym');
    expect(document.querySelector('.rp-ask__scrim')).toBeNull();
    expect(document.querySelector('.rp-ask__panel')).toBeNull();
    expect(root.querySelector('.mdv-field input')).not.toBeNull();
    expect(within(root).getByText(/does not answer\s+free-text questions/)).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Ask the book' })).toBeNull();
  });

  it('says the insight register is unreadable rather than showing an empty palette', () => {
    hook.current = { ...base(), reading: broke(500, 'gateway down') };
    paint();
    fireEvent.click(screen.getByRole('button', { name: 'Ask the book' }));
    expect(
      within(screen.getByRole('dialog', { name: 'Ask the book' })).getByText(
        /insight register could not be read \(gateway down\)/,
      ),
    ).toBeInTheDocument();
  });

  it('[REVERT-FAILS] a feed kept whole from this role says so, on the glance and in Ask the book (r108)', () => {
    // Restored after the #2209 merge took #2204's ReadingRows and dropped this
    // case: a feed the gateway keeps whole from staff is not a quiet house.
    const held = ok(CATALOGUE.reading.select({ insights: [], withheldForRole: 3 }));
    hook.current = { ...base(), reading: held, registers: { ...base().registers, reading: held } } as never;
    paint('/reports?view=glance');
    const said = withheldSentences(3);
    // Not day 1 either: the house has sentences, just none for this role.
    expect(screen.getAllByText(said).length).toBeGreaterThan(0);
    expect(screen.queryByText('The engine has nothing to say about this restaurant yet.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Ask the book' }));
    const dialog = screen.getByRole('dialog', { name: 'Ask the book' });
    expect(within(dialog).getByText(said)).toBeInTheDocument();
    expect(within(dialog).queryByText(/no sentence for this restaurant yet/)).toBeNull();
  });
});

describe('ReportsNext — a cutting laid flat keeps the page behind it', () => {
  // Audit 2026-11-07 on PR #843: with the flat view up, ⌘K opened "Ask the
  // book" underneath it, unseen, and one Escape then closed both overlays.
  const layFlat = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Show Through the till full screen' }));
    return screen.getByRole('dialog', { name: 'Through the till' });
  };

  it('⌘K and Ctrl-K never open the palette under the flat view', () => {
    paint();
    layFlat();
    // Asserted after EACH press: the page's key toggles, so two presses
    // reaching it would open and shut the palette and read as a pass.
    fireEvent.keyDown(document.activeElement as Element, { key: 'k', metaKey: true });
    expect(screen.queryByRole('dialog', { name: 'Ask the book' })).toBeNull();
    fireEvent.keyDown(document.activeElement as Element, { key: 'K', ctrlKey: true });
    expect(screen.queryByRole('dialog', { name: 'Ask the book' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Through the till' })).toBeInTheDocument();
  });

  it('Next lays flat the next cutting in the order the sheet reads, skipping what has no register (r108 g1)', () => {
    // A phone's sheet is one column in list order, so its document order IS the order a step must follow
    // (the twelve-column grid orders its DOM by position, which is not the reading order).
    const width = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 375, configurable: true });
    const clientWidth = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(343);
    try {
      stepsFollowTheReadOrder();
    } finally {
      clientWidth.mockRestore();
      Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
    }
  });

  const stepsFollowTheReadOrder = () => {
    paint();
    const stepFrom = (title: string) => {
      const flat = screen.getByRole('dialog', { name: title });
      return within(flat).queryByRole('button', { name: /^Next: / });
    };
    // The sheet's own order, the ones that can lay flat: their openers, in document order.
    const order = screen
      .getAllByRole('button', { name: /^Show .* full screen$/ })
      .map((b) => (b.getAttribute('aria-label') ?? '').replace(/^Show (.*) full screen$/, '$1'));
    expect(order.length).toBeGreaterThan(2);
    layFlat();
    // Walk the whole sheet by Next: every title once, in the page's order.
    let at = order.indexOf('Through the till');
    const seen = ['Through the till'];
    for (let next = stepFrom(seen[seen.length - 1]); next; next = stepFrom(seen[seen.length - 1])) {
      fireEvent.click(next);
      at += 1;
      const title = order[at];
      expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument();
      seen.push(title);
    }
    expect(seen).toEqual(order.slice(order.indexOf('Through the till')));
  };

  it('Ask the book opens from its button once the flat view is closed', () => {
    paint();
    const flat = layFlat();
    fireEvent.click(within(flat).getByRole('button', { name: 'Back to the sheet' }));
    expect(screen.queryByRole('dialog', { name: 'Through the till' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Ask the book' }));
    expect(screen.getByRole('dialog', { name: 'Ask the book' })).toBeInTheDocument();
  });

  it('one Escape closes only the topmost overlay', () => {
    paint();
    fireEvent.click(screen.getByRole('button', { name: 'Ask the book' }));
    layFlat();
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Through the till' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Ask the book' })).toBeInTheDocument();
  });
});

describe('ReportsNext — money in the house’s currency (audit G5)', () => {
  it('a Turkish house reads lira on the till, never dollars', () => {
    hook.current = { ...base(), currency: { state: 'stated', code: 'TRY' } } as never;
    paint();
    const till = screen.getByRole('region', { name: 'Through the till' });
    expect(within(till).getByText('₺4,210')).toBeInTheDocument();
    expect(within(till).queryByText(/\$/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('rp-money-line')).not.toBeInTheDocument();
  });

  it('a house with no recorded currency prints plain numbers and says so once', () => {
    hook.current = { ...base(), currency: { state: 'unstated', code: null } } as never;
    paint();
    expect(within(screen.getByRole('region', { name: 'Through the till' })).getByText('4,210')).toBeInTheDocument();
    const line = screen.getByTestId('rp-money-line');
    expect(line).toHaveTextContent('This house has not recorded its currency');
    expect(within(line).getByRole('link', { name: 'Record it in Settings' })).toHaveAttribute(
      'href',
      '/settings?tab=currency',
    );
  });

  it('a currency that could not be read is said as unread, not as unrecorded', () => {
    hook.current = { ...base(), currency: { state: 'unread', code: null, pending: false } } as never;
    paint();
    expect(screen.getByTestId('rp-money-line')).toHaveTextContent('could not be read');
  });
});

describe('ReportsNext — days of inventory counts the goods the till sells (reports lane r2)', () => {
  it('names the goods left out of turns, days and GMROI, with their value at cost', () => {
    hook.current = withRegister(
      'ledger',
      ok({
        basis: {},
        costCoverage: { total: 12, priced: 11, unpriced: 1, complete: false },
        cogsCoverage: { itemsMoved: 6, itemsCosted: 6, bottlesUncosted: 0 },
        tillStock: { value: 4000, goodsOnHand: 12, goodsOnTill: 8, uncostedOnTill: 0, goodsOffTill: 4, offTillValue: null },
        inventoryValue: null,
        cogs: 3000,
        revenue: 9000,
        inventoryTurnover: 0.75,
        daysInventoryOutstanding: 486.7,
        gmroi: 1.5,
      }),
    );
    paint();
    const ledger = screen.getByRole('region', { name: 'Figures of record' });
    expect(
      within(ledger).getByText(
        'Inventory turns, days of inventory and GMROI count the 8 of 12 goods on hand the till sells. The 4 not on the till are left out: nothing they sell reaches what it cost.',
      ),
    ).toBeInTheDocument();
    // The whole cellar's missing cost withholds only the cellar at cost now.
    expect(
      within(ledger).getByText(/11 of 12 on-hand goods carry a recorded cost, so the cellar at cost reads/),
    ).toBeInTheDocument();
    expect(within(ledger).getByText('486.7')).toBeInTheDocument();
    // None of the counted goods sold nothing, so no idle note.
    expect(within(ledger).queryByText(/sold nothing in this window/)).not.toBeInTheDocument();
  });

  it('names the counted goods that sold nothing, with their value at cost (fix round 2026-11-12)', () => {
    hook.current = withRegister(
      'ledger',
      ok({
        basis: {},
        costCoverage: { total: 12, priced: 12, unpriced: 0, complete: true },
        cogsCoverage: { itemsMoved: 6, itemsCosted: 6, bottlesUncosted: 0 },
        tillStock: { value: 4000, goodsOnHand: 12, goodsOnTill: 8, uncostedOnTill: 0, idleOnTill: 3, idleOnTillValue: 900, goodsOffTill: 4, offTillValue: 200 },
        inventoryValue: 4200,
        cogs: 3000,
        revenue: 9000,
        inventoryTurnover: 0.75,
        daysInventoryOutstanding: 486.7,
        gmroi: 1.5,
      }),
    );
    paint();
    const ledger = screen.getByRole('region', { name: 'Figures of record' });
    expect(
      within(ledger).getByText(
        '3 of the 8 goods on hand the till sells sold nothing in this window ($900 at cost). They are counted: the till can sell them, so they lengthen days of inventory.',
      ),
    ).toBeInTheDocument();
  });
});

describe('ReportsNext — the costed part and earlier late prices, apart (batch review 2026-11-11)', () => {
  it('says what the costed items cost and the late prices on earlier sales, neither as what it cost', () => {
    hook.current = withRegister(
      'ledger',
      ok({
        basis: { cogs: 'cost of what the till sold (365d) — withheld: cost known for 11 of 12 items sold' },
        costCoverage: { total: 10, priced: 10, unpriced: 0, complete: true },
        cogsCoverage: { itemsMoved: 12, itemsCosted: 11, bottlesUncosted: 1 },
        costOfCostedItems: { amount: 4210.5, items: 11, of: 12 },
        settledOnEarlierSales: 18,
        inventoryValue: 9000,
        cogs: null,
        revenue: 15000,
        grossMargin: null,
        cogsRatio: null,
        inventoryTurnover: null,
        daysInventoryOutstanding: null,
        gmroi: null,
        deadStockCapital: null,
      }),
    );
    paint();
    const ledger = screen.getByRole('region', { name: 'Figures of record' });
    const cogs = within(ledger).getByText('What it cost (365d)').closest('.rp-fig');
    expect(within(cogs as HTMLElement).getByText('—')).toBeInTheDocument();
    expect(
      within(ledger).getByText(/The 11 of 12 items sold whose every bottle carries its cost came to \$4,210\.50 at cost\. That is not the cost of everything sold/),
    ).toBeInTheDocument();
    expect(
      within(ledger).getByText(/of late prices was settled in this window on bottles sold before it\. It is not in what it cost/),
    ).toBeInTheDocument();
    expect(within(ledger).queryByText(/on-hand goods carry a recorded cost/)).not.toBeInTheDocument();
  });
});

describe('ReportsNext — turns, days and GMROI read to the export\'s places (cost-math walk 2026-11-11)', () => {
  it('prints days of inventory to one place and turns and GMROI to two, never three', () => {
    hook.current = withRegister(
      'ledger',
      ok({
        basis: { cogs: 'cost of what the till sold (365d)' },
        costCoverage: { total: 9, priced: 9, unpriced: 0, complete: true },
        cogsCoverage: { itemsMoved: 3, itemsCosted: 3, bottlesUncosted: 0 },
        inventoryValue: 1510,
        cogs: 150,
        revenue: 440,
        grossMarginDollars: 290,
        grossMargin: 0.659,
        cogsRatio: 0.341,
        // The walk's figures: 150 of cost over 31 days of till against 1,510.
        inventoryTurnover: 1.169608,
        daysInventoryOutstanding: 312.066667,
        gmroi: 2.261132,
        deadStockCapital: 0,
      }),
    );
    paint();
    const ledger = screen.getByRole('region', { name: 'Figures of record' });
    const value = (label: string) =>
      (within(ledger).getByText(label).closest('.rp-fig') as HTMLElement).textContent;
    expect(value('Days of inventory')).toContain('312.1');
    expect(value('Days of inventory')).not.toContain('312.067');
    expect(value('Inventory turns')).toContain('1.17');
    expect(value('GMROI')).toContain('2.26');
    expect(value('GMROI')).not.toContain('2.261');
  });
});

describe('ReportsNext — money in the house’s currency (audit G5)', () => {
  it('a Turkish house reads lira on the till, never dollars', () => {
    hook.current = { ...base(), currency: { state: 'stated', code: 'TRY' } } as never;
    paint();
    const till = screen.getByRole('region', { name: 'Through the till' });
    expect(within(till).getByText('₺4,210')).toBeInTheDocument();
    expect(within(till).queryByText(/\$/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('rp-money-line')).not.toBeInTheDocument();
  });

  it('a house with no recorded currency prints plain numbers and says so once', () => {
    hook.current = { ...base(), currency: { state: 'unstated', code: null } } as never;
    paint();
    expect(within(screen.getByRole('region', { name: 'Through the till' })).getByText('4,210')).toBeInTheDocument();
    const line = screen.getByTestId('rp-money-line');
    expect(line).toHaveTextContent('This house has not recorded its currency');
    expect(within(line).getByRole('link', { name: 'Record it in Settings' })).toHaveAttribute(
      'href',
      '/settings?tab=currency',
    );
  });

  it('while the currency is still being read, money is the dash: never $, never a bare figure', () => {
    hook.current = { ...base(), currency: { state: 'unread', code: null, pending: true } } as never;
    paint();
    const till = screen.getByRole('region', { name: 'Through the till' });
    expect(within(till).queryByText('4,210')).not.toBeInTheDocument();
    expect(within(till).queryByText(/\$/)).not.toBeInTheDocument();
    expect(within(till).getAllByText('—').length).toBeGreaterThan(0);
    // Not read yet is not "could not be read": no sentence until the read settles.
    expect(screen.queryByTestId('rp-money-line')).not.toBeInTheDocument();
  });

  it('a currency that could not be read is said as unread, not as unrecorded', () => {
    hook.current = { ...base(), currency: { state: 'unread', code: null, pending: false } } as never;
    paint();
    expect(screen.getByTestId('rp-money-line')).toHaveTextContent('could not be read');
  });
});

describe('ReportsNext — a warm start says it is one (r108 g8)', () => {
  it('[REVERT-FAILS] a kept read on screen is said on the date line, with when it was read', () => {
    const at = new Date(2026, 10, 27, 9, 5).getTime();
    hook.current = { ...base(), warmAt: at } as never;
    paint();
    expect(screen.getByTestId('rp-warm')).toHaveTextContent('Read at 09:05, reading again');
  });

  it('[REVERT-FAILS] a sheet read this load says nothing', () => {
    hook.current = { ...base(), warmAt: null } as never;
    paint();
    expect(screen.queryByTestId('rp-warm')).not.toBeInTheDocument();
  });
});

describe('ReportsNext — the three gateway shapes fixed on 2026-09-03', () => {
  it('prints an em dash for a COGS the server withheld, never $0', () => {
    hook.current = withRegister(
      'ledger',
      ok({
        basis: {
          cogs: 'cost of what the till sold (365d) — withheld: cost known for 3 of 4 items sold',
        },
        costCoverage: { total: 0, priced: 0, unpriced: 0, complete: false },
        cogsCoverage: { itemsMoved: 4, itemsCosted: 3, bottlesUncosted: 2 },
        inventoryValue: null,
        cogs: null,
        revenue: null,
        grossMargin: null,
        cogsRatio: null,
        inventoryTurnover: null,
        daysInventoryOutstanding: null,
        gmroi: null,
        deadStockCapital: null,
      }),
    );
    paint();
    const ledger = screen.getByRole('region', { name: 'Figures of record' });
    expect(within(ledger).queryByText('$0')).not.toBeInTheDocument();
    const cogs = within(ledger).getByText('What it cost (365d)').closest('.rp-fig');
    expect(within(cogs as HTMLElement).getByText('—')).toBeInTheDocument();
    // Cost-math lane 3.1: a cost gap says N of M, never prints a smaller sum.
    expect(within(ledger).getByText(/Cost known for 3 of 4 items sold; 2 bottles/)).toBeInTheDocument();
    // Batch review 2026-11-11: the cellar note names only the cellar-based
    // figures, not what sold or what it cost; since reports lane r2 turns,
    // days and GMROI divide by the till's goods, so it names the cellar alone.
    expect(within(ledger).queryByText(/every cost-derived figure/)).not.toBeInTheDocument();
    expect(within(ledger).getByText(/so the cellar at cost reads —/)).toBeInTheDocument();
    // …and the server's own reason is one click away.
    fireEvent.click(within(ledger).getByText('Show the working'));
    expect(within(ledger).getByText(/withheld: cost known for 3 of 4 items sold/)).toBeInTheDocument();
  });

  it('claims no forecast total when the server reports no model fitted', () => {
    hook.current = withRegister(
      'ahead',
      ok({
        model: null,
        modelFitted: false,
        horizon: 14,
        history: { dates: ['2026-08-30'], values: [0] },
        forecast: [],
        totalForecastDemand: null,
        accuracy: { mape: null, scoredPoints: 0, basis: 'no_observations_in_scored_window' },
        basis: { model: 'no model fitted — every one of the 120 days of history reads zero' },
      }),
    );
    paint();
    const ahead = screen.getByRole('region', { name: 'What’s coming' });
    expect(within(ahead).getByText(/no model fitted this history/i)).toBeInTheDocument();
    expect(within(ahead).queryByText('0')).not.toBeInTheDocument();
    expect(within(ahead).getAllByText('—').length).toBeGreaterThanOrEqual(1);
    // The model's identifier is no longer a figure on the page (ADR 0104).
    expect(within(ahead).queryByText('Model')).not.toBeInTheDocument();
  });

  it('withholds both weekdays when the server reports a tie, and says why', () => {
    hook.current = withRegister(
      'week',
      ok({
        weekdayProfile: [
          { day: 'Monday', mean: 4, stdev: 1, n: 12 },
          { day: 'Friday', mean: 4, stdev: 1, n: 12 },
        ],
        bestDay: null,
        worstDay: null,
        tie: true,
        trendPerDayPct: 0.002,
        basis: {
          weekday: 'mean units per weekday over the last 90 days',
          extremes: 'bestDay/worstDay are null: more than one weekday shares the extreme',
        },
      }),
    );
    paint();
    const week = screen.getByRole('region', { name: 'The week’s shape' });
    const best = within(week).getByText('Busiest day').closest('.rp-fig');
    expect(within(best as HTMLElement).getByText('—')).toBeInTheDocument();
    expect(within(week).getByText(/arbitrary tie-break rather than a finding/)).toBeInTheDocument();
    expect(
      within(week).getByText(/^Busiest and quietest are left blank because more than one weekday shares the extreme/),
    ).toBeInTheDocument();
    // Sunday-as-both-busiest-and-quietest was the pre-fix payload.
    expect(within(week).queryByText('Sunday')).not.toBeInTheDocument();
  });

  // Browser walk r33 (2026-11-13): the server named Saturday as busiest and
  // withheld only the shared quietest day, and the page blanked both.
  const oneSideTied = (bestDay: string | null, worstDay: string | null) =>
    withRegister(
      'week',
      ok({
        weekdayProfile: [
          { day: 'Monday', mean: 5, stdev: 0, n: 13 },
          { day: 'Tuesday', mean: 5, stdev: 0, n: 13 },
          { day: 'Saturday', mean: 27, stdev: 4, n: 13 },
        ],
        bestDay,
        worstDay,
        tie: true,
        trendPerDayPct: 0.002,
        basis: { weekday: 'mean units per weekday over the last 90 days' },
      }),
    );
  const fig = (week: HTMLElement, label: string) =>
    within(week).getByText(label).closest('.rp-fig') as HTMLElement;

  it('[REVERT-FAILS] names the busiest day the server names when only the quietest is shared', () => {
    hook.current = oneSideTied('Saturday', null);
    paint();
    const week = screen.getByRole('region', { name: 'The week’s shape' });
    expect(within(fig(week, 'Busiest day')).getByText('Saturday')).toBeInTheDocument();
    expect(within(fig(week, 'Quietest day')).getByText('—')).toBeInTheDocument();
    expect(
      within(week).getByText(/^Quietest is left blank because more than one weekday shares the lowest mean/),
    ).toBeInTheDocument();
    expect(within(week).queryByText(/^Busiest and quietest are left blank/)).not.toBeInTheDocument();
  });

  it('[REVERT-FAILS] names the quietest day the server names when only the busiest is shared', () => {
    hook.current = oneSideTied(null, 'Monday');
    paint();
    const week = screen.getByRole('region', { name: 'The week’s shape' });
    expect(within(fig(week, 'Quietest day')).getByText('Monday')).toBeInTheDocument();
    expect(within(fig(week, 'Busiest day')).getByText('—')).toBeInTheDocument();
    expect(
      within(week).getByText(/^Busiest is left blank because more than one weekday shares the highest mean/),
    ).toBeInTheDocument();
  });
});

describe('ReportsNext — the week with one weekday measured', () => {
  it('says there is nothing to rank, not that weekdays share an extreme', () => {
    hook.current = withRegister(
      'week',
      ok({
        weekdayProfile: [{ day: 'Saturday', mean: 8, stdev: 0, n: 13 }],
        bestDay: null,
        worstDay: null,
        tie: true,
        trendPerDayPct: 0.01,
        basis: {
          weekday: 'mean units per weekday over the last 90 days',
          extremes: 'No busiest or quietest day is named: fewer than two weekdays have a reading in this window, so there is nothing to rank.',
        },
      }),
    );
    paint();
    const week = screen.getByRole('region', { name: 'The week’s shape' });
    expect(within(week).getByText(/^Busiest and quietest are left blank because fewer than two weekdays have a reading/)).toBeInTheDocument();
    expect(within(week).queryByText(/shares the extreme/)).not.toBeInTheDocument();
  });
});

describe('ReportsNext — honesty', () => {
  it('renders an unknown as an em dash, never as a zero', () => {
    paint();
    const ledger = screen.getByRole('region', { name: 'Figures of record' });
    // Nine figures, six of which the engine returned as null.
    expect(within(ledger).getAllByText('—').length).toBeGreaterThanOrEqual(6);
    expect(within(ledger).queryByText('$0')).not.toBeInTheDocument();
    // …and it says WHY they are dashes, in the engine's own coverage numbers.
    expect(
      within(ledger).getByText(/4 of 10 on-hand goods carry a recorded cost/),
    ).toBeInTheDocument();
  });

  it('says an absent till feed in words, and does not draw a day of $0', () => {
    hook.current = withRegister(
      'till',
      ok({
        posConnected: false,
        revenue: null,
        checkCount: null,
        from: '',
        to: '',
        days: 30,
        dailySeries: [],
      }),
    );
    paint();
    const till = screen.getByRole('region', { name: 'Through the till' });
    expect(within(till).getByText(/No POS check has ever landed/)).toBeInTheDocument();
    expect(within(till).getByText('Connect a till in Settings')).toBeInTheDocument();
  });

  it('keeps saying it, whatever drawing the reader picks', () => {
    // `say` outranks every graph type: an absent feed does not become a chart
    // because somebody chose "bars".
    hook.current = withRegister(
      'till',
      ok({
        posConnected: false,
        revenue: null,
        checkCount: null,
        from: '',
        to: '',
        days: 30,
        dailySeries: [],
      }),
    );
    paint();
    arrange();
    const till = screen.getByRole('region', { name: 'Through the till' });
    fireEvent.change(within(till).getByLabelText('Draw Through the till as'), {
      target: { value: 'bars' },
    });
    expect(within(till).getByText(/No POS check has ever landed/)).toBeInTheDocument();
    // The drawing is lazy: until its module resolves a CatPlot is only its outline.
    expect(till.querySelectorAll('.rp-plot, .rp-plot-outline').length).toBe(0);
  });

  it('names the register that broke and offers a retry only when retrying can help', () => {
    const b = base();
    hook.current = {
      ...b,
      registers: { ...b.registers, week: broke(500, 'timeout'), quadrants: broke(403) },
    };
    paint();
    const week = screen.getByRole('region', { name: 'The week’s shape' });
    expect(
      within(week).getByText(/seasonality register could not be read \(timeout\)/),
    ).toBeInTheDocument();
    expect(within(week).getByText('Read it again')).toBeInTheDocument();

    const quad = screen.getByRole('region', { name: 'Margin against movement' });
    expect(
      within(quad).getByText(/Your role cannot read the menu-engineering register/),
    ).toBeInTheDocument();
    expect(within(quad).queryByText('Read it again')).not.toBeInTheDocument();
  });

  it('shows a register in flight as a skeleton — never as an em dash', () => {
    hook.current = withRegister('pacing', pending);
    const { container } = paint();
    const pacingCut = screen.getByRole('region', { name: 'Spend pacing' });
    expect(
      within(pacingCut).getByRole('status', { name: 'Reading the register' }),
    ).toBeInTheDocument();
    expect(container.querySelectorAll('.rp-skel').length).toBeGreaterThan(0);
  });

  it('keeps an uncosted wine off the quadrant plot instead of filing it as a dog', () => {
    paint();
    const quad = screen.getByRole('region', { name: 'Margin against movement' });
    expect(within(quad).getByText('No quadrant')).toBeInTheDocument();
    expect(within(quad).getByText(/an uncosted wine is unknown, not a dog/)).toBeInTheDocument();
  });

  it('the writing desk points at where reports are really written, and offers no dead button (OD-81)', () => {
    paint();
    const desk = screen.getByRole('region', { name: 'The writing desk' });
    // The disabled "Write this sheet up" stood for a writer that did not exist.
    expect(within(desk).queryByRole('button', { name: 'Write this sheet up' })).toBeNull();
    expect(within(desk).getByText(/Reports are written up under this sheet/)).toBeInTheDocument();
    expect(within(desk).getByRole('link', { name: 'Go to what is written up' })).toHaveAttribute('href', '#rp-exports');
    expect(document.getElementById('rp-exports')).not.toBeNull();
    expect(within(desk).getByText('Open the document archive')).toBeInTheDocument();
  });

  it('holds the sheet footprint, not the no-restaurant note, while sign-in is settling', () => {
    hook.current = { ...base(), restaurantId: null, housePending: true };
    paint();
    expect(screen.queryByText(/No restaurant is active yet/)).not.toBeInTheDocument();
    expect(document.querySelector('.rp-outlines')).not.toBeNull();
  });

  it('admits when no restaurant is active instead of shimmering forever', () => {
    hook.current = { ...base(), restaurantId: null };
    paint();
    expect(screen.getByText(/No restaurant is active yet/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'The reading' })).not.toBeInTheDocument();
  });

  it('prints the SERVER’s own basis sentence, in the house’s words, when the working is shown', () => {
    paint();
    const pacingCut = screen.getByRole('region', { name: 'Spend pacing' });
    fireEvent.click(within(pacingCut).getByText('Show the working'));
    // Same lineage (delivered orders), never the table's name (rp-working-words.ts).
    expect(within(pacingCut).getByText(/Outflow: delivered orders/)).toBeInTheDocument();
    expect(within(pacingCut).queryByText(/procurement_orders/)).not.toBeInTheDocument();
  });
});

/* ══ FOURTH PASS, 2026-09-03 ══════════════════════════════════════════════ */

/** A sheet with ONE cutting, so a move has no neighbour to argue with. */
function alone(id = 'till', slot = { x: 0, y: 0, w: 4, h: 4 }, graph = 'area') {
  return { ...base(), sheet: { cuttings: [{ id, slot, graph }] } };
}

const gripFor = (title: string) =>
  within(screen.getByRole('region', { name: title })).getByRole('button', {
    name: `Move ${title}`,
  });

describe('ReportsNext — moving a cutting without a pointer', () => {
  it('gives every cutting a named grip while arranging, and none while reading', () => {
    paint();
    // Reading: no handles, no chrome. The sheet is plain paper.
    expect(screen.queryByRole('button', { name: 'Move Through the till' })).toBeNull();
    arrange();
    // The grip is a real button with an accessible name — the exact thing
    // Grafana's own dashboard is recorded as lacking (grafana#79627).
    expect(gripFor('Through the till')).toBeInTheDocument();
    expect(gripFor('The reading')).toBeInTheDocument();
  });

  it('picks a cutting up on Space, says where it is, and teaches the keys', () => {
    hook.current = alone();
    paint();
    arrange();
    const grip = gripFor('Through the till');
    expect(grip).toHaveAttribute('aria-pressed', 'false');
    fireEvent.keyDown(grip, { key: ' ' });
    expect(grip).toHaveAttribute('aria-pressed', 'true');

    const said = screen.getByRole('status', { name: '' });
    expect(said.textContent).toContain('Through the till picked up');
    expect(said.textContent).toContain('column 1 of 12, row 1');
    expect(said.textContent).toContain('Shift and an arrow key resize it');
  });

  it('moves one column per arrow key and resizes on Shift, and both survive the save', async () => {
    hook.current = alone();
    paint();
    arrange();
    const grip = gripFor('Through the till');
    fireEvent.keyDown(grip, { key: ' ' });
    fireEvent.keyDown(grip, { key: 'ArrowRight' });
    fireEvent.keyDown(grip, { key: 'ArrowRight' });
    fireEvent.keyDown(grip, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(grip, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(grip, { key: 'Enter' });
    expect(grip).toHaveAttribute('aria-pressed', 'false');

    await ruleItOff();
    expect(saveSheet).toHaveBeenCalledTimes(1);
    const saved = saveSheet.mock.calls[0][0] as { cuttings: Array<Record<string, unknown>> };
    expect(saved.cuttings[0]).toEqual({
      id: 'till',
      slot: { x: 2, y: 0, w: 5, h: 5 },
      graph: 'area',
    });
  });

  it('announces the position the RULING gave, not the one the key asked for', () => {
    // Two cuttings stacked in one column. Nudging the lower one down leaves no
    // gap — vertical compaction pulls it straight back — and the sentence must
    // say that rather than reporting the row that was requested.
    hook.current = {
      ...base(),
      sheet: {
        cuttings: [
          { id: 'till', slot: { x: 0, y: 0, w: 6, h: 4 }, graph: 'area' },
          { id: 'ledger', slot: { x: 0, y: 4, w: 6, h: 4 }, graph: 'table' },
        ],
      },
    };
    paint();
    arrange();
    const grip = gripFor('Figures of record');
    fireEvent.keyDown(grip, { key: ' ' });
    fireEvent.keyDown(grip, { key: 'ArrowDown' });
    const said = screen.getByRole('status', { name: '' }).textContent ?? '';
    expect(said).toContain('did not move');
    expect(said).toContain('row 5');
    expect(said).not.toContain('row 6');
  });

  it('puts a cutting back where it was on Escape', async () => {
    hook.current = alone();
    paint();
    arrange();
    const grip = gripFor('Through the till');
    fireEvent.keyDown(grip, { key: ' ' });
    fireEvent.keyDown(grip, { key: 'ArrowRight' });
    fireEvent.keyDown(grip, { key: 'ArrowRight' });
    fireEvent.keyDown(grip, { key: 'Escape' });
    expect(screen.getByRole('status', { name: '' }).textContent).toContain('Move cancelled');

    await ruleItOff();
    const saved = saveSheet.mock.calls[0][0] as { cuttings: Array<{ slot: { x: number } }> };
    expect(saved.cuttings[0].slot.x).toBe(0);
  });

  it('ignores arrow keys until a cutting is actually picked up', async () => {
    hook.current = alone();
    paint();
    arrange();
    const grip = gripFor('Through the till');
    fireEvent.keyDown(grip, { key: 'ArrowRight' });
    fireEvent.keyDown(grip, { key: 'ArrowRight' });
    await ruleItOff();
    const saved = saveSheet.mock.calls[0][0] as { cuttings: Array<{ slot: { x: number } }> };
    expect(saved.cuttings[0].slot.x).toBe(0);
  });

  it('offers every keystroke as a button too — WCAG 2.2 SC 2.5.7 is not the keyboard one', async () => {
    hook.current = alone();
    paint();
    arrange();
    fireEvent.keyDown(gripFor('Through the till'), { key: ' ' });

    const bar = screen.getByRole('group', { name: 'Placing Through the till' });
    for (const name of [
      'Move Through the till left one column',
      'Move Through the till right one column',
      'Move Through the till up past the cutting above',
      'Move Through the till down past the cutting below',
      'Make Through the till one column wider',
      'Make Through the till one column narrower',
      'Make Through the till one row taller',
      'Make Through the till one row shorter',
    ]) {
      expect(within(bar).getByRole('button', { name })).toBeInTheDocument();
    }

    // And they do the same thing the keys do — a click, no drag, no keyboard.
    fireEvent.click(
      within(bar).getByRole('button', { name: 'Move Through the till right one column' }),
    );
    fireEvent.click(within(bar).getByRole('button', { name: 'Make Through the till one row taller' }));
    fireEvent.click(within(bar).getByRole('button', { name: 'Place it' }));
    await ruleItOff();
    const saved = saveSheet.mock.calls[0][0] as { cuttings: Array<{ slot: unknown }> };
    expect(saved.cuttings[0].slot).toEqual({ x: 1, y: 0, w: 4, h: 5 });
  });

  it('drops the pick-up when the sheet stops being arranged', async () => {
    hook.current = alone();
    paint();
    arrange();
    fireEvent.keyDown(gripFor('Through the till'), { key: ' ' });
    expect(screen.getByRole('group', { name: 'Placing Through the till' })).toBeInTheDocument();
    await ruleItOff();
    expect(screen.queryByRole('group', { name: 'Placing Through the till' })).toBeNull();
  });
});

describe('ReportsNext — a house layout to start from', () => {
  it('offers the named layouts only while arranging, and applies one to the draft', () => {
    paint();
    expect(screen.queryByText('Buying week')).toBeNull();
    arrange();
    fireEvent.click(screen.getByText('Buying week'));
    // The buying sheet carries the reorder list; the house sheet does not.
    expect(screen.getByRole('region', { name: 'What to buy back' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'The writing desk' })).toBeNull();
    // Nothing is saved until the sheet is ruled off — it is a starting point.
    expect(saveSheet).not.toHaveBeenCalled();
  });
});

describe('ReportsNext — the goals desk', () => {
  it('shows each goal against its own target, and says so when progress is unknown', () => {
    paint();
    const goals = screen.getByRole('region', { name: 'Goals' });
    expect(within(goals).getByText('Lift wine revenue')).toBeInTheDocument();
    // The bar is the SERVER's progressPct, and it is labelled with it.
    expect(within(goals).getByRole('img', { name: '46.7% of the target' })).toBeInTheDocument();
    // A goal whose progress the engine could not compute draws NO bar — an
    // empty track would claim the engine answered zero.
    expect(
      within(goals).getByText(/Progress is unknown — the engine returned no figure/),
    ).toBeInTheDocument();
    // And a goal that could not be scored at all names the failure.
    expect(
      within(goals).getByText(/could not be scored \(the pos_checks query failed\)/),
    ).toBeInTheDocument();
  });

  it('lets an owner set, edit, archive and ask — and asks with the goal’s own id', () => {
    paint();
    const goals = screen.getByRole('region', { name: 'Goals' });
    fireEvent.click(within(goals).getByRole('button', { name: 'Archive Lift wine revenue' }));
    expect(deskStub.archive).toHaveBeenCalledWith('g1');

    fireEvent.click(
      within(goals).getByRole('button', {
        name: 'Ask the book which analysis shows Lift wine revenue',
      }),
    );
    expect(deskStub.ask).toHaveBeenCalledWith('g1', 'Lift wine revenue');

    fireEvent.click(within(goals).getByRole('button', { name: 'Edit Lift wine revenue' }));
    // The measure is locked on an edit, and the form says why.
    const measure = within(goals).getByLabelText('Measure') as HTMLSelectElement;
    expect(measure.disabled).toBe(true);
    expect(within(goals).getByText(/baseline was taken against it when it was set/)).toBeInTheDocument();
  });

  it('is read-only for a role that cannot set goals, and says which role can', () => {
    deskStub.canWrite = false;
    deskStub.readOnlyReason = 'Goals are set by owners and managers.';
    paint();
    const goals = screen.getByRole('region', { name: 'Goals' });
    expect(within(goals).getByText('Goals are set by owners and managers.')).toBeInTheDocument();
    expect(within(goals).queryByRole('button', { name: 'Edit Lift wine revenue' })).toBeNull();
    expect(within(goals).queryByRole('button', { name: /Set a goal/ })).toBeNull();
  });

  it('shows the book’s proposal as a proposal — labelled, and never as a caption', () => {
    deskStub.proposal = {
      goalId: 'g1',
      goalName: 'Lift wine revenue',
      cutting: { id: 'till', graph: 'area', days: 90 },
      why: 'The till is where wine revenue is booked.',
      refusal: null,
    };
    paint();
    const goals = screen.getByRole('region', { name: 'Goals' });
    expect(
      within(goals).getByText(/the assistant’s words, not a measurement/),
    ).toBeInTheDocument();
    fireEvent.click(within(goals).getByRole('button', { name: 'Put it on the sheet' }));
    expect(deskStub.place).toHaveBeenCalledWith({ id: 'till', graph: 'area', days: 90 });
  });

  it('says plainly when the book proposed nothing, and offers nothing to place', () => {
    deskStub.proposal = {
      goalId: 'g1',
      goalName: 'Lift wine revenue',
      cutting: null,
      why: null,
      refusal: 'ANTHROPIC_API_KEY is not configured on this gateway, so no model can be asked.',
    };
    paint();
    const goals = screen.getByRole('region', { name: 'Goals' });
    expect(within(goals).getByText(/ANTHROPIC_API_KEY is not configured/)).toBeInTheDocument();
    expect(within(goals).queryByRole('button', { name: 'Put it on the sheet' })).toBeNull();
  });
});

/**
 * The book of scenarios above the measure list (ADR 0120).
 *
 *   *"we're going to create possible analytic scenarios a restaurant might set
 *    as a goal"*                                — the founder, 2026-09-04
 *
 * The one line that must never move: the picker fills the name, the measure,
 * the direction and the period, and leaves the TARGET alone. A range from an
 * operator report is a fact about other houses; the moment it reaches the
 * number field it is indistinguishable from a target this house set.
 */
describe('ReportsNext — the book of scenarios', () => {
  const openTheForm = () => {
    paint();
    const goals = screen.getByRole('region', { name: 'Goals' });
    fireEvent.click(within(goals).getByRole('button', { name: /Set a goal/ }));
    return goals;
  };

  it('fills the measure, the direction and the name — and never the target', () => {
    const goals = openTheForm();
    const picker = within(goals).getByLabelText('Start from a scenario') as HTMLSelectElement;
    fireEvent.change(picker, { target: { value: 'hold-purchasing-spend' } });

    expect((within(goals).getByLabelText('Measure') as HTMLSelectElement).value).toBe(
      'purchase_spend',
    );
    expect((within(goals).getByLabelText('Direction') as HTMLSelectElement).value).toBe(
      'at_most',
    );
    expect((within(goals).getByLabelText('Counted over') as HTMLSelectElement).value).toBe(
      'month',
    );
    expect((within(goals).getByLabelText('What are we after') as HTMLInputElement).value).toBe(
      'Hold purchasing spend',
    );
    // The one field the book has no business writing.
    expect((within(goals).getByLabelText('Target') as HTMLInputElement).value).toBe('');
    // And the form still refuses to submit without one.
    expect(
      within(goals).getByText(/needs a name and a target above zero/),
    ).toBeInTheDocument();
  });

  it('prints the range as words, with the source it came from and its date', () => {
    const goals = openTheForm();
    fireEvent.change(within(goals).getByLabelText('Start from a scenario'), {
      target: { value: 'hold-purchasing-spend' },
    });
    const note = within(goals).getByTestId('rp-scenario-note');
    expect(note.textContent).toContain('a median of 32.0% of sales');
    expect(note.textContent).toContain('2025-08-27');
    expect(note.textContent).toContain('not about yours');
    expect(note.querySelector('a[href="https://www.restaurant.org/example"]')).toBeTruthy();
  });

  it('says there is no published range rather than showing an empty line', () => {
    const goals = openTheForm();
    fireEvent.change(within(goals).getByLabelText('Start from a scenario'), {
      target: { value: 'serve-more-checks' },
    });
    expect(within(goals).getByTestId('rp-scenario-note').textContent).toContain(
      'No operator source publishes a range for this.',
    );
  });

  it('lists a scenario this engine cannot hold, disabled, and names what it would need', () => {
    const goals = openTheForm();
    const option = within(goals)
      .getAllByRole('option')
      .find((o) => o.textContent === 'Waste less of what we buy') as HTMLOptionElement;
    expect(option).toBeTruthy();
    expect(option.disabled).toBe(true);
  });

  it('does not offer the book on an EDIT, because the measure cannot change', () => {
    paint();
    const goals = screen.getByRole('region', { name: 'Goals' });
    fireEvent.click(within(goals).getByRole('button', { name: 'Edit Lift wine revenue' }));
    expect(within(goals).queryByLabelText('Start from a scenario')).toBeNull();
  });

  it('says the book could not be read, and leaves the measure list working', () => {
    deskStub.scenarios = {
      book: undefined,
      loading: false,
      failure: 'The book of scenarios could not be read, so only the measure list below is offered.',
    };
    const goals = openTheForm();
    expect(within(goals).queryByLabelText('Start from a scenario')).toBeNull();
    expect(
      within(goals).getByText(/The book of scenarios could not be read/),
    ).toBeInTheDocument();
    expect(within(goals).getByLabelText('Measure')).toBeInTheDocument();
  });

  /* ── ADR 0120 Q4: "Not yet; request a scenario instead." ──────────────── */

  it('says the catalogue is Mudavym’s, and offers to carry the request', () => {
    const goals = openTheForm();
    expect(
      within(goals).getByText(
        /The book is Mudavym’s: every scenario on it carries an operator source you can check, so a house cannot add one/,
      ),
    ).toBeInTheDocument();
    expect(within(goals).getByRole('button', { name: /Ask for a scenario/ })).toBeInTheDocument();
  });

  it('sends the words, and claims nothing until the gateway confirms', () => {
    const goals = openTheForm();
    fireEvent.click(within(goals).getByRole('button', { name: /Ask for a scenario/ }));
    fireEvent.change(
      within(goals).getByLabelText('What should we be able to hold you to'),
      { target: { value: '  hold pour cost under a number we set  ' } },
    );
    fireEvent.click(within(goals).getByRole('button', { name: 'Send it to Mudavym' }));

    expect(deskStub.scenarioRequest.send).toHaveBeenCalledWith(
      '  hold pour cost under a number we set  ',
    );
    // Nothing confirmed: the desk has not reported an accepted write, so the
    // page must not print one (ADR 0020 — a page may not claim a write it has
    // not seen land).
    expect(within(goals).queryByTestId('rp-scenario-request-note')).toBeNull();
  });

  it('will not send an empty request', () => {
    const goals = openTheForm();
    fireEvent.click(within(goals).getByRole('button', { name: /Ask for a scenario/ }));
    fireEvent.change(
      within(goals).getByLabelText('What should we be able to hold you to'),
      { target: { value: '   ' } },
    );
    expect(
      (within(goals).getByRole('button', { name: 'Send it to Mudavym' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('prints the gateway’s own confirmation once it accepted', () => {
    deskStub.scenarioRequest.note =
      'Mudavym has it, in your words. The catalogue is ours to write, so nothing was added to it.';
    const goals = openTheForm();
    expect(within(goals).getByTestId('rp-scenario-request-note')).toHaveTextContent(
      /nothing was added to it/,
    );
  });

  it('says why a request did not go through, rather than closing as if it had', () => {
    deskStub.scenarioRequest.error = 'Your request did not go through: permission denied';
    const goals = openTheForm();
    fireEvent.click(within(goals).getByRole('button', { name: /Ask for a scenario/ }));
    expect(within(goals).getByTestId('rp-scenario-request-error')).toHaveTextContent(
      /permission denied/,
    );
    expect(within(goals).queryByTestId('rp-scenario-request-note')).toBeNull();
  });

  it('still offers the request when the book itself could not be read', () => {
    deskStub.scenarios = {
      book: undefined,
      loading: false,
      failure: 'The book of scenarios could not be read, so only the measure list below is offered.',
    };
    const goals = openTheForm();
    expect(within(goals).getByRole('button', { name: /Ask for a scenario/ })).toBeInTheDocument();
  });
});

describe('ReportsNext — the benchmark cutting', () => {
  it('compares the house with its own past and says there are no peers in the data', () => {
    paint();
    const bench = screen.getByRole('region', { name: 'Against ourselves' });
    expect(within(bench).getByText(/No other house is in this comparison/)).toBeInTheDocument();
    expect(
      within(bench).getByText(/there is no market median to stand beside these figures/),
    ).toBeInTheDocument();
  });

  it('says plainly when both buying windows read zero, and no longer calls the zeros ambiguous', () => {
    // `getCashflow` reads its orders whole now (ADR 0292, audit G6): a failed
    // read refuses the lens, so a pair of zeros is a quiet stretch, not a read
    // that came back empty.
    hook.current = withRegister(
      'bench',
      ok(decode('bench', { ...BENCH, cashflow: { ...BENCH.cashflow, spendLast30d: 0, spendPrev30d: 0 } })),
    );
    paint();
    const bench = screen.getByRole('region', { name: 'Against ourselves' });
    expect(
      within(bench).getByText(/No delivered purchase order falls in either 30-day window/),
    ).toBeInTheDocument();
    expect(within(bench).queryByText(/ambiguous/)).toBeNull();
    // …and it draws no bars at all: two bars at zero are an empty axis.
    expect(within(bench).getByText(/no bars are drawn/)).toBeInTheDocument();
  });

  it('in bars, says only the real reason no pair is drawn, once, never the generic line above it', () => {
    hook.current = {
      ...withRegister(
        'bench',
        ok(decode('bench', { ...BENCH, cashflow: { ...BENCH.cashflow, spendLast30d: 0, spendPrev30d: 0 } })),
      ),
      sheet: { cuttings: [{ id: 'bench', slot: { x: 0, y: 0, w: 6, h: 11 }, graph: 'bars' }] },
    } as never;
    paint();
    const bench = screen.getByRole('region', { name: 'Against ourselves' });
    expect(within(bench).queryByText(/cannot be drawn as/)).toBeNull();
    expect(within(bench).getAllByText(/No delivered purchase order falls in either 30-day window/)).toHaveLength(1);
  });

  it('in bars, a house with no time zone is told that, not that the register cannot be drawn', () => {
    hook.current = {
      ...withRegister(
        'bench',
        ok(
          decode('bench', {
            ...BENCH,
            cashflow: { ...BENCH.cashflow, spendLast30d: null, spendPrev30d: null, zoneUnset: true },
          }),
        ),
      ),
      sheet: { cuttings: [{ id: 'bench', slot: { x: 0, y: 0, w: 6, h: 11 }, graph: 'bars' }] },
    } as never;
    paint();
    const bench = screen.getByRole('region', { name: 'Against ourselves' });
    expect(within(bench).queryByText(/cannot be drawn as/)).toBeNull();
    expect(within(bench).getAllByText(/time zone isn’t set/)).toHaveLength(1);
  });

  it('in a table, the same reason stays among the notes', () => {
    hook.current = {
      ...withRegister(
        'bench',
        ok(decode('bench', { ...BENCH, cashflow: { ...BENCH.cashflow, spendLast30d: 0, spendPrev30d: 0 } })),
      ),
      sheet: { cuttings: [{ id: 'bench', slot: { x: 0, y: 0, w: 6, h: 11 }, graph: 'table' }] },
    } as never;
    paint();
    const bench = screen.getByRole('region', { name: 'Against ourselves' });
    expect(within(bench).getAllByText(/No delivered purchase order falls in either 30-day window/)).toHaveLength(1);
  });

  it('does not say it when the windows carry real figures', () => {
    paint();
    const bench = screen.getByRole('region', { name: 'Against ourselves' });
    expect(within(bench).queryByText(/No delivered purchase order falls/)).toBeNull();
  });

  it('withholds every figure a source did not return, rather than zeroing them', () => {
    hook.current = withRegister('bench', ok(decode('bench', { ...BENCH, cashflow: null })));
    paint();
    const bench = screen.getByRole('region', { name: 'Against ourselves' });
    expect(
      within(bench).getByText(/The cashflow register could not be read, so its four figures are em dashes/),
    ).toBeInTheDocument();
  });

  it('a goals list that could not be read is not "no goal running"', () => {
    hook.current = withRegister('bench', ok(decode('bench', { ...BENCH, goals: null })));
    paint();
    const bench = screen.getByRole('region', { name: 'Against ourselves' });
    expect(within(bench).getByText(/The goals list could not be read/)).toBeInTheDocument();
    expect(within(bench).queryByText(/No goal is running/)).toBeNull();
  });
});

describe('ReportsNext — written up (OD-81)', () => {
  it('lays the export shelf under the sheet, offering the cuttings on the sheet and not the writing desk', () => {
    paint();
    const shelf = screen.getByRole('region', { name: 'Written up' });
    const picker = within(shelf).getByLabelText('Cutting to write up') as HTMLSelectElement;
    const offered = Array.from(picker.options).map((o) => o.textContent);
    expect(offered).toContain('Figures of record');
    expect(offered).not.toContain('The writing desk');
    expect(within(shelf).getByText('Nothing has been written up for this house yet.')).toBeInTheDocument();
  });

  it('asks for the till over the window the till cutting is set to', () => {
    paint();
    const till = screen.getByRole('region', { name: 'Through the till' });
    fireEvent.click(within(till).getByRole('button', { name: '7 days' }));
    const shelf = screen.getByRole('region', { name: 'Written up' });
    fireEvent.change(within(shelf).getByLabelText('Cutting to write up'), { target: { value: 'till' } });
    expect(within(shelf).getByText('over the last 7 days, as the till is set')).toBeInTheDocument();
    fireEvent.click(within(shelf).getByRole('button', { name: 'Write it up' }));
    expect(exportStub.request).toHaveBeenCalledWith('till', 7);
  });

  it('is not on the page while the sheet is being arranged', () => {
    paint();
    arrange();
    expect(screen.queryByRole('region', { name: 'Written up' })).toBeNull();
  });
});

describe('ReportsNext — the restock bars keep their ties (A-070, ADR 0272)', () => {
  /** A reorder row as the gateway sends it, highest risk first. */
  const row = (id: string, p: number) => ({
    id,
    name: `Wine ${id}`,
    onHand: 1,
    daysOfCover: 3,
    reorderPoint: 4,
    safetyStock: 2,
    stockoutProbability: p,
  });
  const drawn = (list: ReturnType<typeof row>[]) => {
    const spec = CATALOGUE.restock;
    const data = spec.select({
      params: { serviceLevel: 0.95, leadTimeDays: 7, demandWindowDays: 90 },
      skuCount: 60,
      reorderCount: list.length,
      reorderList: list,
    });
    // The view hands over every ranked row; the drawing cuts it (r110 g2, rp-rank.ts).
    const cats = spec.view(data, { days: 30 }).cats!;
    return ranked(cats, 'high', cats.rank!.cap, 150).series.data.map((d) => d.full);
  };

  it('draws every wine tied with the 14th bar, not the first of them by row order', () => {
    const list = [
      ...Array.from({ length: 12 }, (_, i) => row(`a${i}`, 0.9 - i * 0.02)),
      // One risk — 26.84% — in the bit patterns the gateway really returns.
      row('t0', 0.26844096449466426),
      row('t1', 0.2684409644946637),
      row('t2', 0.26844096449466437),
      row('t3', 0.26844096449466415),
      row('t4', 0.26844096449466381),
      row('z0', 0.2),
    ];
    const bars = drawn(list);
    expect(bars).toHaveLength(17);
    for (const t of ['t0', 't1', 't2', 't3', 't4']) expect(bars).toContain(`Wine ${t} · 1 on hand`);
    expect(bars).not.toContain('Wine z0 · 1 on hand');
  });

  it('does not call two risks that merely print alike a tie', () => {
    const list = [
      ...Array.from({ length: 13 }, (_, i) => row(`a${i}`, 0.9 - i * 0.02)),
      row('p0', 0.2689), // prints "27%"
      row('p1', 0.2684), // also prints "27%" — a different risk
    ];
    expect(drawn(list)).toHaveLength(14);
  });

  it('does not draw the whole 0% group when bar 14 falls in it (fork 3 bound)', () => {
    // 5 risks, then 20 wines with no demand and nothing on hand at exactly 0%.
    const list = [
      ...Array.from({ length: 5 }, (_, i) => row(`a${i}`, 0.6 - i * 0.05)),
      ...Array.from({ length: 20 }, (_, i) => row(`z${String(i).padStart(2, '0')}`, 0)),
    ];
    const bars = drawn(list);
    expect(bars).toHaveLength(14);
    for (let i = 0; i < 5; i++) expect(bars).toContain(`Wine a${i} · 1 on hand`);
  });
});

/**
 * A-020 (analytics walk, 2026-10-03): the engine's pace and trend are 0–1
 * fractions, and the page printed them as if already in percent — a measured
 * 0.2069 trend read "+0.21%". Every figure below fails on that formatter.
 */
describe('ReportsNext — a signed change is a fraction, printed in percent (A-020)', () => {
  const figureIn = (region: string, label: string) => {
    const r = screen.getByRole('region', { name: region });
    return within(r).getByText(label).closest('.rp-fig') as HTMLElement;
  };

  it('prints the pace of 1200 against 900 as +33.3%, on both cuttings that carry it', () => {
    paint();
    expect(within(figureIn('Spend pacing', 'Pace')).getByText('+33.3%')).toBeInTheDocument();
    expect(
      within(figureIn('Against ourselves', 'Pace against last month')).getByText('+33.3%'),
    ).toBeInTheDocument();
  });

  it('prints the 28-day trend as a change per day, and says so', () => {
    paint();
    expect(
      within(figureIn('The week’s shape', '28-day trend, per day')).getByText('-0.4%'),
    ).toBeInTheDocument();
    expect(
      within(figureIn('Against ourselves', 'Trend per day, last 28 days')).getByText('-0.4%'),
    ).toBeInTheDocument();
  });

  it('prints the trend the walk measured as +20.7% a day in the benchmark table', () => {
    const view = CATALOGUE.bench.view(
      decode('bench', {
        ...BENCH,
        seasonality: { ...BENCH.seasonality, trendPerDayPct: 0.20689655 },
      }),
      { days: 30 },
    );
    const week = view.table?.rows.find((r) => r.key === 'week');
    expect(week?.cells[3]).toBe('+20.7% a day');
    expect(view.figures.find((f) => f.label === 'Trend per day, last 28 days')?.value).toBe(
      '+20.7%',
    );
  });

  it('a goal whose latest reading was refused shows no "now", and says why (reports lane r2)', () => {
    const view = CATALOGUE.bench.view(
      decode('bench', {
        ...BENCH,
        goals: [
          {
            name: 'Days of stock under 30',
            metric_key: 'days_of_inventory',
            baseline_value: 45,
            current_value: null,
            current_unread: 'Days of stock cannot be read for this restaurant yet.',
            target_value: 30,
            direction: 'at_most',
          },
        ],
      }),
      { days: 30 },
    );
    const row = view.table?.rows.find((r) => r.key === 'goal-Days of stock under 30');
    expect(row?.cells[2]).toBe('—');
    expect(view.notes).toContain(
      'Days of stock under 30: its latest reading was refused, so it has no figure for now (Days of stock cannot be read for this restaurant yet).',
    );
  });
});

/**
 * A-040 (analytics walk, 2026-10-03): the room and who served it blamed "an
 * absent attribution" / "an absent field on the POS feed" whenever no check in
 * the fixed 90-day window named a table or a server — including a window that
 * held no check at all because the feed had stopped.
 */
describe('ReportsNext — an empty POS window is not an absent field (A-040)', () => {
  const latest = '2026-08-30T12:00:00.000Z';
  const service = (extra: Record<string, unknown>) =>
    CATALOGUE.service.view(
      CATALOGUE.service.select({
        sinceDays: 90,
        dataStatus: 'x',
        adjusted: null,
        waiters: [],
        ...extra,
      }),
      { days: 30 },
    );
  const seats = (extra: Record<string, unknown>) =>
    CATALOGUE.seats.view(
      CATALOGUE.seats.select({
        sinceDays: 90,
        dataStatus: 'x',
        tables: [
          { tableId: 't1', label: 'T1', zone: null, seats: 4, checks: 0, revenue: 0, covers: 0 },
        ],
        ...extra,
      }),
      { days: 30 },
    );

  it('who served it: an empty window over an older feed names the window and the latest day', () => {
    expect(service({ checksInWindow: 0, latestCheckAt: latest }).say).toBe(
      'No POS check was opened in the last 90 days — the latest this house has is from Aug 30, 2026. The window is empty; no field is missing.',
    );
  });

  it('who served it: a house with no check ever says none has reached Mudavym', () => {
    const say = service({ checksInWindow: 0, latestCheckAt: null }).say as string;
    expect(say).toContain('No POS check has reached Mudavym for this house yet');
    expect(say).not.toMatch(/absent/);
  });

  it('who served it: checks with no server name are the absent field, with their count', () => {
    expect(service({ checksInWindow: 7, latestCheckAt: latest }).say).toBe(
      'None of the 7 checks in the last 90 days carries a server name, so nothing can be attributed to anyone. That is an absent field on the POS feed, not a shift nobody worked.',
    );
    expect(service({ checksInWindow: 1, latestCheckAt: latest }).say).toMatch(
      /^The one check in the last 90 days carries no server name/,
    );
  });

  it('who served it: an older gateway that sends no count asserts neither cause', () => {
    const say = service({}).say as string;
    expect(say).toContain('does not say whether the window held any check');
    expect(say).not.toMatch(/absent/);
  });

  it('the room: the same three facts, and "absent attribution" only when checks exist', () => {
    expect(seats({ checksInWindow: 0, latestCheckAt: latest }).say).toBe(
      '1 table is mapped. No POS check was opened in the last 90 days — the latest this house has is from Aug 30, 2026. The window is empty; no field is missing.',
    );
    expect(seats({ checksInWindow: 0, latestCheckAt: null }).say).toContain(
      'No POS check has reached Mudavym',
    );
    expect(seats({ checksInWindow: 5, latestCheckAt: latest }).say).toBe(
      '1 table is mapped, and not one of the 5 checks in the last 90 days was attributed to any of them — that is an absent attribution, not an empty room.',
    );
    const old = seats({}).say as string;
    expect(old).toContain('does not say whether the window held any check');
    expect(old).not.toMatch(/absent/);
  });
});

describe('ReportsNext — a register this role is not sent (ADR 0348)', () => {
  /** The 'service' preset's money half on top of the house sheet. */
  function withHeldBack(role: 'staff' | null) {
    const b = base();
    const held = {
      data: undefined,
      loading: false,
      failure: heldBackFailure(['owner', 'manager'], role),
      refetch: vi.fn(),
    };
    return {
      ...b,
      sheet: {
        cuttings: [
          ...b.sheet.cuttings,
          { id: 'seats' as const, slot: { ...DEFAULT_SLOTS.seats, y: 90 }, graph: 'bars' as const },
          { id: 'service' as const, slot: { ...DEFAULT_SLOTS.service, y: 100 }, graph: 'bars' as const },
        ],
      },
      registers: { ...b.registers, seats: held, service: held },
    };
  }

  it('says who the register is written for, claims nothing, and offers no retry', () => {
    hook.current = withHeldBack('staff');
    paint();
    const room = screen.getByRole('region', { name: 'The room' });
    expect(
      within(room).getByText(
        'The table register is written for owners and managers. Nothing below is claimed.',
      ),
    ).toBeInTheDocument();
    expect(within(room).queryByText('Read it again')).not.toBeInTheDocument();
    expect(within(room).queryByText(/Your role cannot read/)).not.toBeInTheDocument();
    expect(room.querySelectorAll('.rp-plot, .rp-plot-outline').length).toBe(0);

    const served = screen.getByRole('region', { name: 'Who served it' });
    expect(
      within(served).getByText(
        'The server register is written for owners and managers. Nothing below is claimed.',
      ),
    ).toBeInTheDocument();
    expect(within(served).queryByText('Read it again')).not.toBeInTheDocument();

    // The rest of the page is still the reader's: the registers staff may read draw.
    const till = screen.getByRole('region', { name: 'Through the till' });
    expect(within(till).queryByText(/Nothing below is claimed/)).not.toBeInTheDocument();
  });

  it('says the role is not known yet, rather than that it is refused', () => {
    hook.current = withHeldBack(null);
    paint();
    const room = screen.getByRole('region', { name: 'The room' });
    expect(
      within(room).getByText(/Your role at this restaurant is not known yet/),
    ).toBeInTheDocument();
    expect(within(room).queryByText('Read it again')).not.toBeInTheDocument();
  });

  it('keeps a gateway refusal worded as one: the held-back line is not every 403', () => {
    const b = withHeldBack('staff');
    hook.current = { ...b, registers: { ...b.registers, seats: broke(403) } };
    paint();
    const room = screen.getByRole('region', { name: 'The room' });
    expect(within(room).getByText(/Your role cannot read the table register/)).toBeInTheDocument();
    expect(within(room).queryByText(/written for owners and managers/)).not.toBeInTheDocument();
  });
});

/**
 * "No bugs when switched places" (the founder's /goal, 2026-11-07). Three
 * paths let a reader's own sheet be written over: a narrow screen, a cold
 * load, and a save that was reported before it landed.
 */
describe('ReportsNext — the sheet keeps its places', () => {
  const region = (name: string) => screen.getByRole('region', { name });

  it('shows paper outlines, and keeps Arrange shut, until the reader’s own sheet is known', () => {
    hook.current = { ...base(), sheetKnown: false, sheetUnread: null };
    const { container } = paint();
    expect(screen.getByRole('button', { name: 'Arrange the sheet' })).toBeDisabled();
    expect(screen.getByText('Reading how you arranged this sheet…')).toBeInTheDocument();
    expect(container.querySelectorAll('.rp-outline').length).toBeGreaterThan(0);
    // The house sheet is NOT drawn first and then swapped for the reader's.
    expect(container.querySelector('.rp-sheet')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Through the till' })).toBeNull();
  });

  it('[REVERT-FAILS] draws the outlines on the house ruling, so the paper below keeps its place (r75)', () => {
    hook.current = { ...base(), sheetKnown: false, sheetUnread: null };
    const { container } = paint();
    const boxes = [...container.querySelectorAll<HTMLElement>('.rp-outline')];
    expect(boxes).toHaveLength(10);
    const reading = boxes[0];
    expect(reading.style.getPropertyValue('--rp-col')).toBe('1 / span 4');
    expect(reading.style.getPropertyValue('--rp-row')).toBe('1 / span 8');
    // 8 rows of 34 px and 7 gaps of 14 px: what a stacked cutting stands at.
    expect(reading.style.getPropertyValue('--rp-h')).toBe('370px');
  });

  it('says so when the reader’s sheet could not be read, shows the house sheet, and keeps Arrange shut', () => {
    const unread =
      'Your own arrangement of this sheet could not be read (boom), so the house sheet is shown. Arranging is off until it can be read.';
    hook.current = { ...base(), sheetKnown: false, sheetUnread: unread };
    paint();
    expect(screen.getByText(unread)).toBeInTheDocument();
    expect(region('Through the till')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Arrange the sheet' })).toBeDisabled();
  });

  it('says “Ruling off…” until the save lands, and only then stamps it', async () => {
    let land: () => void = () => {};
    saveSheet.mockImplementationOnce(() => new Promise<void>((r) => (land = r)));
    paint();
    arrange();
    fireEvent.click(screen.getByText('Rule it off'));
    expect(screen.getByRole('button', { name: 'Ruling off…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Put it all back' })).toBeDisabled();
    expect(screen.queryByText('Ruled off.')).toBeNull();
    // The paper is held still while the write is in flight: no cutting can be
    // taken off or swapped, so no edit is made that the landing save drops.
    expect(screen.queryByText('Take off')).toBeNull();
    expect(screen.queryByLabelText(/^Show instead of /)).toBeNull();
    await act(async () => land());
    expect(screen.getByText('Ruled off.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Arrange the sheet' })).toBeEnabled();
  });

  it('holds "Put it on the sheet" while the save is in flight, and places the cutting once it has landed', async () => {
    let land: () => void = () => {};
    saveSheet.mockImplementationOnce(() => new Promise<void>((r) => (land = r)));
    // Wire the stub desk to the page's real placer, as the hook does.
    deskStub.place.mockImplementation((c: unknown) =>
      (asked.place as (c: unknown) => void)(c),
    );
    deskStub.proposal = {
      goalId: 'g1',
      goalName: 'Lift wine revenue',
      cutting: { id: 'seats', graph: 'bars', days: null },
      why: null,
      refusal: null,
    };
    const { container } = paint();
    arrange();
    fireEvent.click(within(region('The reading')).getByText('Take off'));
    fireEvent.click(screen.getByText('Rule it off'));
    const put = within(region('Goals')).getByRole('button', { name: 'Put it on the sheet' });
    expect(put).toBeDisabled();
    expect(within(region('Goals')).getByText('Ruling off…')).toBeInTheDocument();
    fireEvent.click(put);
    expect(deskStub.place).not.toHaveBeenCalled();
    await act(async () => land());
    expect(saveSheet).toHaveBeenCalledTimes(1);

    // After the save, the same button works and the cutting is on the draft.
    expect(screen.getByText('Ruled off.')).toBeInTheDocument();
    arrange();
    const again = within(region('Goals')).getByRole('button', { name: 'Put it on the sheet' });
    expect(again).toBeEnabled();
    fireEvent.click(again);
    expect(deskStub.place).toHaveBeenCalledWith({ id: 'seats', graph: 'bars', days: null });
    expect(container.querySelector('.rp-sheet')).toHaveAttribute('data-arranging', 'true');
    await ruleItOff();
    const saved = saveSheet.mock.calls[1][0] as { cuttings: Array<{ id: string }> };
    expect(saved.cuttings.some((c) => c.id === 'seats')).toBe(true);
  });

  it('says a failed save failed, and keeps both the draft and the arranging', async () => {
    saveSheet.mockImplementationOnce(() => Promise.reject(new Error('Request failed with status code 503')));
    const { container } = paint();
    arrange();
    fireEvent.click(within(region('The reading')).getByText('Take off'));
    fireEvent.click(screen.getByText('Rule it off'));
    expect(await screen.findByText('The sheet was not saved. Try again.')).toHaveAttribute(
      'role',
      'alert',
    );
    expect(screen.queryByText('Ruled off.')).toBeNull();
    expect(container.querySelector('.rp-sheet')).toHaveAttribute('data-arranging', 'true');
    // The draft survived: the cutting that was taken off is still off.
    expect(screen.queryByRole('region', { name: 'The reading' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Rule it off' })).toBeEnabled();
  });

  it('keeps the stamp until 2.4 s after the LATEST rule-off, and clears its timer on the way out', async () => {
    vi.useFakeTimers();
    try {
      const view = paint();
      const ruleOnce = async () => {
        arrange();
        await act(async () => {
          fireEvent.click(screen.getByText('Rule it off'));
        });
      };
      await ruleOnce();
      expect(screen.getByText('Ruled off.')).toBeInTheDocument();
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      await ruleOnce();
      await act(async () => {
        vi.advanceTimersByTime(1500); // 2.5 s after the first, 1.5 s after the second
      });
      expect(screen.getByText('Ruled off.')).toBeInTheDocument();
      await act(async () => {
        vi.advanceTimersByTime(900); // 2.4 s after the second
      });
      expect(screen.queryByText('Ruled off.')).toBeNull();

      const set = vi.spyOn(window, 'setTimeout');
      await ruleOnce();
      expect(screen.getByText('Ruled off.')).toBeInTheDocument();
      const at = set.mock.calls.findIndex((c) => c[1] === 2400);
      expect(at).toBeGreaterThanOrEqual(0);
      const stampTimer = set.mock.results[at].value;
      const clear = vi.spyOn(window, 'clearTimeout');
      view.unmount();
      expect(clear).toHaveBeenCalledWith(stampTimer);
      set.mockRestore();
      clear.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ReportsNext — a refresh that fails after a good load', () => {
  it('keeps the sheet on screen, Arrange open, and says the refresh failed', () => {
    const stale = 'The sheet could not be refreshed just now; what is shown is the last one that loaded.';
    hook.current = { ...base(), sheetKnown: true, sheetUnread: null, sheetStale: stale };
    paint();
    expect(screen.getByText(stale)).toBeInTheDocument();
    expect(screen.queryByText(/so the house sheet is shown/)).toBeNull();
    expect(screen.getByRole('region', { name: 'Through the till' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Arrange the sheet' })).toBeEnabled();
  });
});

/* ───────────────────────── bars and a line, together (founder /goal 2026-11-07) ── */

describe('ReportsNext — bars and a line on one cutting', () => {
  /** The default sheet with the week's shape drawn as bars-and-a-line. */
  const weekAsCombo = () => ({
    ...base(),
    sheet: {
      cuttings: defaultSheet().cuttings.map((c) =>
        c.id === 'week' ? { ...c, graph: 'combo' as const } : c,
      ),
    },
  });
  const WORDS = /Bars: Mean per day\. Line: Spread\. Both are in bottles\/day, so they share one scale\./;
  /** The page as the real hook serves it: a save becomes the sheet it then reads. */
  const paintSaving = () => {
    const page = paint();
    saveSheet.mockImplementation(async (next: unknown) => {
      hook.current = { ...hook.current, sheet: next };
      page.rerender(
        <MemoryRouter>
          <ReportsNext />
        </MemoryRouter>,
      );
    });
    return page;
  };

  it('offers the combination only where the register has a second measure', () => {
    paint();
    arrange();
    const types = (title: string) =>
      Array.from(
        (
          within(screen.getByRole('region', { name: title })).getByLabelText(
            `Draw ${title} as`,
          ) as HTMLSelectElement
        ).options,
      ).map((o) => o.value);
    expect(types('The week’s shape')).toContain('combo');
    // Two windows are two bars; there is no second measure to lay beside them.
    expect(types('Spend pacing')).not.toContain('combo');
  });

  it('says in words which measure is the bars, which the line, and which scale', async () => {
    hook.current = weekAsCombo();
    paint();
    const week = screen.getByRole('region', { name: 'The week’s shape' });
    // The drawing module loads on demand (r104 g4).
    expect(await within(week).findByText(/Bars: Mean per day/)).toBeInTheDocument();
    expect(within(week).getByLabelText('Bars show')).toBeInTheDocument();
  });

  it('is the same drawing, with the same measures, when laid full screen', async () => {
    hook.current = weekAsCombo();
    paintSaving();
    const week = screen.getByRole('region', { name: 'The week’s shape' });
    await act(async () => {
      fireEvent.change(within(week).getByLabelText('Line shows'), { target: { value: 'seen' } });
    });
    expect(within(week).getByText(/Line: Days seen \(days\), on the right scale/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show The week’s shape full screen' }));
    const flat = screen.getByRole('dialog', { name: 'The week’s shape' });
    expect((within(flat).getByLabelText('Draw The week’s shape as') as HTMLSelectElement).value).toBe(
      'combo',
    );
    // Opens on the sheet's own choice…
    expect(within(flat).getByText(/Line: Days seen \(days\), on the right scale/)).toBeInTheDocument();
    // …and changing it there is view-only: the sheet behind keeps its own.
    fireEvent.change(within(flat).getByLabelText('Line shows'), { target: { value: 'spread' } });
    expect(within(flat).getByText(WORDS)).toBeInTheDocument();
    fireEvent.click(within(flat).getByRole('button', { name: 'Back to the sheet' }));
    expect(
      within(screen.getByRole('region', { name: 'The week’s shape' })).getByText(
        /Line: Days seen \(days\), on the right scale/,
      ),
    ).toBeInTheDocument();
  });

  it('full screen keeps its own bars-and-line choice across a Draw as flip, and never hands it to the sheet', () => {
    hook.current = weekAsCombo();
    paint();
    fireEvent.click(screen.getByRole('button', { name: 'Show The week’s shape full screen' }));
    const flat = screen.getByRole('dialog', { name: 'The week’s shape' });
    fireEvent.change(within(flat).getByLabelText('Line shows'), { target: { value: 'seen' } });
    const drawAs = within(flat).getByLabelText('Draw The week’s shape as');
    fireEvent.change(drawAs, { target: { value: 'bars' } });
    expect(within(flat).queryByLabelText('Line shows')).toBeNull();
    fireEvent.change(drawAs, { target: { value: 'combo' } });
    // Round 20 measured this flipping back to the default; it is the view's own choice now.
    expect((within(flat).getByLabelText('Line shows') as HTMLSelectElement).value).toBe('seen');
    fireEvent.click(within(flat).getByRole('button', { name: 'Back to the sheet' }));
    expect(
      within(screen.getByRole('region', { name: 'The week’s shape' })).getByText(WORDS),
    ).toBeInTheDocument();
    expect(saveSheet).not.toHaveBeenCalled();
  });

  it('keeps the drawing and its measures when the cutting is moved to another place', async () => {
    hook.current = alone('week', { x: 0, y: 0, w: 4, h: 4 }, 'combo');
    paintSaving();
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Line shows'), { target: { value: 'seen' } });
    });
    arrange();
    const grip = gripFor('The week’s shape');
    fireEvent.keyDown(grip, { key: ' ' });
    fireEvent.keyDown(grip, { key: 'ArrowRight' });
    fireEvent.keyDown(grip, { key: 'ArrowRight' });
    fireEvent.keyDown(grip, { key: ' ' });
    const week = screen.getByRole('region', { name: 'The week’s shape' });
    expect((within(week).getByLabelText('Draw The week’s shape as') as HTMLSelectElement).value).toBe(
      'combo',
    );
    expect((within(week).getByLabelText('Line shows') as HTMLSelectElement).value).toBe('seen');

    // The pick was saved with the sheet the moment it was made…
    expect(saveSheet.mock.calls[0][0]).toMatchObject({
      cuttings: [{ id: 'week', combo: { bars: 'value', line: 'seen' } }],
    });
    await ruleItOff();
    const saved = saveSheet.mock.calls.at(-1)![0] as {
      cuttings: Array<{ id: string; graph: string; slot: { x: number }; combo?: unknown }>;
    };
    const moved = saved.cuttings.find((c) => c.id === 'week');
    expect(moved?.slot.x).toBe(2);
    expect(moved?.graph).toBe('combo');
    // …and the move carries it into the ruled-off sheet.
    expect(moved?.combo).toEqual({ bars: 'value', line: 'seen' });
    expect(
      within(screen.getByRole('region', { name: 'The week’s shape' })).getByText(/Line: Days seen/),
    ).toBeInTheDocument();
  });

  it('opens on the pick saved with the sheet, so a reload keeps it', () => {
    hook.current = {
      ...base(),
      sheet: {
        cuttings: [
          { id: 'week', slot: { x: 0, y: 0, w: 4, h: 4 }, graph: 'combo', combo: { bars: 'value', line: 'seen' } },
        ],
      },
    };
    paint();
    expect((screen.getByLabelText('Line shows') as HTMLSelectElement).value).toBe('seen');
    expect(screen.getByText(/Line: Days seen \(days\), on the right scale/)).toBeInTheDocument();
  });

  it('a pick made while reading is written once, and a refused write says so', async () => {
    hook.current = alone('week', { x: 0, y: 0, w: 4, h: 4 }, 'combo');
    saveSheet.mockImplementationOnce(() => Promise.reject(new Error('503')));
    paint();
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Line shows'), { target: { value: 'seen' } });
    });
    expect(saveSheet).toHaveBeenCalledTimes(1);
    expect(saveSheet.mock.calls[0][0]).toMatchObject({
      cuttings: [{ id: 'week', combo: { bars: 'value', line: 'seen' } }],
    });
    expect(screen.getByRole('alert')).toHaveTextContent('The sheet was not saved. Try again.');
  });

  it('a pick made while arranging waits in the draft and is saved on rule-off', async () => {
    hook.current = alone('week', { x: 0, y: 0, w: 4, h: 4 }, 'combo');
    paint();
    arrange();
    fireEvent.change(screen.getByLabelText('Line shows'), { target: { value: 'seen' } });
    expect(saveSheet).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Line shows') as HTMLSelectElement).value).toBe('seen');
    await ruleItOff();
    expect(saveSheet.mock.calls[0][0]).toMatchObject({
      cuttings: [{ id: 'week', combo: { bars: 'value', line: 'seen' } }],
    });
  });

  it('a pick made before the reader’s sheet is known is shown, and never written', () => {
    hook.current = {
      ...alone('week', { x: 0, y: 0, w: 4, h: 4 }, 'combo'),
      sheetKnown: false,
      sheetUnread: 'Your own arrangement of this sheet could not be read (boom), so the house sheet is shown. Arranging is off until it can be read.',
    };
    paint();
    fireEvent.change(screen.getByLabelText('Line shows'), { target: { value: 'seen' } });
    expect((screen.getByLabelText('Line shows') as HTMLSelectElement).value).toBe('seen');
    expect(saveSheet).not.toHaveBeenCalled();
  });

  it('the pick survives a save and a read of the sheet, and a malformed one is dropped', () => {
    const sheet = {
      cuttings: [
        { id: 'week' as const, slot: { x: 0, y: 0, w: 4, h: 4 }, graph: 'combo' as const, combo: { bars: 'spread', line: 'value' } },
        { id: 'seats' as const, slot: { x: 4, y: 0, w: 6, h: 8 }, graph: 'bars' as const },
      ],
    };
    const decoded = decodeSheet(encodeSheet(sheet));
    expect(decoded.cuttings[0].combo).toEqual({ bars: 'spread', line: 'value' });
    expect(decoded.cuttings[1]).not.toHaveProperty('combo');
    const blob = encodeSheet(sheet) as { blocks: Array<Record<string, unknown>> };
    for (const bad of [{ b: 'value', l: 'value' }, { b: 1, l: 'seen' }, { b: 'value' }, 'value', null]) {
      blob.blocks[0].c = bad;
      expect(decodeSheet(blob).cuttings[0]).not.toHaveProperty('combo');
    }
  });

  it('R-7: a swap grows the square to the new subject’s declared size, never smaller', () => {
    paint();
    arrange();
    // The writing desk lies in a 12 x 3 strip; the goals desk is declared 7 x 11.
    const desk = screen.getByRole('region', { name: 'The writing desk' });
    fireEvent.change(within(desk).getByLabelText('Show instead of The writing desk'), {
      target: { value: 'seats' },
    });
    fireEvent.click(screen.getByText('Rule it off'));
    const saved = saveSheet.mock.calls[0][0] as {
      cuttings: Array<{ id: string; slot: { x: number; y: number; w: number; h: number } }>;
    };
    const seats = saved.cuttings.find((c) => c.id === 'seats');
    expect(seats?.slot).toMatchObject({
      x: 0,
      y: DEFAULT_SLOTS.writing.y,
      w: DEFAULT_SLOTS.writing.w, // the reader's wider square is kept
      h: DEFAULT_SLOTS.seats.h, // the strip grew to the room's height
    });
  });
});

describe('the till window is kept in the page link (audit gap 16)', () => {
  beforeEach(() => {
    hook.current = base();
  });
  const tillChip = (name: string) =>
    within(screen.getByRole('region', { name: 'Through the till' })).getByRole('button', { name });

  it('[REVERT-FAILS] opens on the window the link names, so a reload or Back keeps it', () => {
    paint('/reports?days=90');
    expect(asked.days).toBe(90);
    expect(tillChip('90 days')).toHaveAttribute('aria-pressed', 'true');
    expect(tillChip('30 days')).toHaveAttribute('aria-pressed', 'false');
  });

  it('a window the page does not offer, or no number at all, reads as the 30-day default', () => {
    paint('/reports?days=14');
    expect(asked.days).toBe(30);
    cleanup();
    paint('/reports?days=lots');
    expect(asked.days).toBe(30);
  });

  it('[REVERT-FAILS] picking a window writes it to the link; the default leaves the link clean', () => {
    paint('/reports?keep=1');
    fireEvent.click(tillChip('7 days'));
    expect(screen.getByTestId('link').textContent).toBe('?keep=1&days=7');
    expect(asked.days).toBe(7);
    fireEvent.click(tillChip('30 days'));
    expect(screen.getByTestId('link').textContent).toBe('?keep=1');
    expect(asked.days).toBe(30);
  });

  it('[REVERT-FAILS] a window picked full screen is still the window once the view is closed', () => {
    paint('/reports');
    fireEvent.click(screen.getByRole('button', { name: 'Show Through the till full screen' }));
    const dialog = screen.getByRole('dialog', { name: 'Through the till' });
    fireEvent.click(
      within(within(dialog).getByRole('group', { name: 'Till window' })).getByRole('button', { name: '90 days' }),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Back to the sheet' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('link').textContent).toBe('?days=90');
    expect(asked.days).toBe(90);
  });

  it('a saved block narrower than the grid allows is read at the grid floor, never under it', () => {
    const sheet = decodeSheet({ v: 4, blocks: [{ i: 'till', x: 0, y: 0, w: 2, h: 1, g: 'bar' }] });
    const till = sheet.cuttings.find((c) => c.id === 'till');
    expect(till?.slot.w).toBe(SHEET_MIN_W);
    expect(till?.slot.h).toBe(SHEET_MIN_H);
  });
});

describe('staff are handed what they can read (r36 reports gap 3)', () => {
  it('marks held analyses in both pickers, and "Before service" lays only readable ones', () => {
    hook.current = { ...base(), role: 'staff' } as never;
    paint();
    arrange();
    const till = screen.getByRole('region', { name: 'Through the till' });
    const swap = within(till).getByLabelText('Show instead of Through the till');
    expect(within(swap).getByText(/The room \(owners and managers\)/)).toBeInTheDocument();
    expect(within(swap).getByText(/^The week’s shape/).textContent).not.toMatch(/owners/);
    expect(screen.getByRole('button', { name: 'Who served it (owners and managers)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Before service' }));
    expect(screen.queryByRole('region', { name: 'The room' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Who served it' })).toBeNull();
    expect(screen.getByRole('region', { name: 'The week’s shape' })).toBeInTheDocument();
  });

  it('a manager sees no marks', () => {
    hook.current = { ...base(), role: 'manager' } as never;
    paint();
    arrange();
    expect(screen.getByRole('button', { name: 'Who served it' })).toBeInTheDocument();
    expect(screen.queryByText(/\(owners and managers\)/)).toBeNull();
  });
});

/* ── r61 c2: the hero, the strips, the window pill, the bento ──────────────── */

describe('r61 c2 — the opening, the strips and the till window', () => {
  const zeroWeek = () =>
    ok({
      weekdayProfile: [
        { day: 'Monday', mean: 0, stdev: 0, n: 12 },
        { day: 'Friday', mean: 0, stdev: 0, n: 12 },
      ],
      bestDay: null,
      worstDay: null,
      tie: false,
      trendPerDayPct: 0,
      basis: { weekday: 'mean units per weekday over 90d', extremes: 'single weekdays' },
    });

  const zeroPacing = () =>
    ok({
      zoneUnset: false,
      spendLast30d: 0,
      spendPrev30d: 0,
      paceDeltaPct: null,
      projectedNext4Weeks: null,
      committedOpenOrders: 0,
      openOrderCount: 0,
    });
  /** The height react-grid-layout gave a cutting's slot, in px. */
  const slotPx = (name: string) =>
    Number.parseFloat(
      (screen.getByRole('region', { name }).closest('.react-grid-item') as HTMLElement).style.height,
    );
  const rowsPx = (h: number) => h * 34 + (h - 1) * 14;

  it('[REVERT-FAILS] folds a cutting whose answer is a sentence to a strip, and gives it back while arranging', () => {
    hook.current = { ...base(), registers: { ...(base().registers as object), pacing: zeroPacing() } };
    paint();
    const pacing = () => screen.getByRole('region', { name: 'Spend pacing' });
    expect(pacing()).toHaveAttribute('data-strip', 'true');
    expect(screen.getByRole('region', { name: 'The week’s shape' })).not.toHaveAttribute('data-strip');
    arrange();
    expect(pacing()).not.toHaveAttribute('data-strip');
  });

  it('[REVERT-FAILS] a week that reads zero folds to a strip: the ruled-off drawing, its own line first, the explanation under it (r73 c3 need 11)', () => {
    hook.current = { ...base(), registers: { ...(base().registers as object), week: zeroWeek() } };
    paint();
    const week = screen.getByRole('region', { name: 'The week’s shape' });
    expect(week).toHaveAttribute('data-strip', 'true');
    expect(within(week).getByText('No pours read this week')).toBeInTheDocument();
    expect(week.querySelector('svg.rp-ruled')).not.toBeNull();
    expect(week.querySelector('svg.rp-ruled')).toHaveAttribute('viewBox', '0 0 96 96');
    expect(week.querySelector('svg.rp-ruled')).toHaveAttribute('width', '40');
    expect(slotPx('The week’s shape')).toBe(rowsPx(STRIP_ROWS));
    // arranging gives the paper back, and the drawing leaves with the strip
    arrange();
    expect(week).not.toHaveAttribute('data-strip');
    expect(week.querySelector('svg.rp-ruled')).toBeNull();
  });

  it('[REVERT-FAILS] a cutting drawn as a shape its answer does not carry folds to a strip too, a full one is left whole', () => {
    const ctx = { days: 30 } as never;
    const full = ok((base().registers as Record<string, { data: unknown }>).week.data);
    // a view with answers but no categories: bars cannot be drawn from it
    const spy = vi
      .spyOn(CATALOGUE.week, 'view')
      .mockReturnValue({ figures: [], notes: [], basis: [] } as never);
    try {
      expect(isStrip('week', full as never, ctx, 'bars')).toBe(true);
      // no graph given (a caller that has not chosen one): only a spoken answer folds
      expect(isStrip('week', full as never, ctx)).toBe(false);
    } finally {
      spy.mockRestore();
    }
    // the real week view carries its categories, so bars are drawn whole
    expect(isStrip('week', full as never, ctx, 'bars')).toBe(false);
  });

  it('[REVERT-FAILS] the stylesheet draws the strip drawing by opacity and transform only, and stills it for reduced motion', () => {
    const css = readFileSync(resolve(__dirname, 'reports-next.css'), 'utf8');
    const block = css.slice(css.indexOf('r73 c3 need 11'));
    expect(block).toMatch(/\.rp-ruled\s*{[^}]*animation:\s*rp-ruled-in var\(--dur-settle\) var\(--ease-house\)/);
    const frames = block.slice(block.indexOf('@keyframes rp-ruled-in'), block.indexOf('@media'));
    expect(frames).toMatch(/opacity/);
    expect(frames).toMatch(/transform/);
    expect(frames).not.toMatch(/\b(width|height|top|left|margin)\s*:/);
    expect(block.slice(0, block.indexOf('The till window')) ).not.toMatch(/transition:\s*all/);
    expect(block).toMatch(/prefers-reduced-motion: reduce\)\s*{[\s\S]*\.rp-ruled\s*{[^}]*animation:\s*none/);
  });

  it('[REVERT-FAILS] pacing is tall enough for its rows: no inner scroll at the house width', () => {
    paint();
    // 1440 px measured: the body needed 309 px under a 65 px head (374 px).
    expect(slotPx('Spend pacing')).toBeGreaterThanOrEqual(374);
    expect(DEFAULT_SLOTS.pacing.h).toBe(DEFAULT_SLOTS.week.h);
  });

  describe('the reading follows its content', () => {
    // jsdom has no layout: give the card a head, a body and two blocks a size.
    let spy: { mockRestore: () => void } | null = null;
    const fake = (blocks: number[]) => {
      spy?.mockRestore();
      spy = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
        const content = blocks.reduce((a, b) => a + b, 0) + 12;
        if (this.classList.contains('rp-cut')) return 68 + content;
        if (this.classList.contains('rp-cut__body')) return content;
        if (this.parentElement?.classList.contains('rp-cut__body')) {
          return blocks[[...this.parentElement.children].indexOf(this)] ?? 0;
        }
        return 0;
      });
    };
    afterEach(() => {
      spy?.mockRestore();
      spy = null;
    });

    it('[REVERT-FAILS] shrinks to the rows its content needs, never under six', () => {
      fake([30, 100]); // 68 head + 130 of blocks = 198 px -> 5 rows -> held at 6
      paint();
      expect(slotPx('The reading')).toBe(rowsPx(6));
    });

    it('[REVERT-FAILS] a fuller reading takes the rows it needs, up to its slot', () => {
      fake([30, 230]); // 68 + 260 = 328 px -> 8 rows
      paint();
      expect(slotPx('The reading')).toBe(rowsPx(8));
      cleanup();
      fake([30, 360, 90]); // far more than 8 rows: the slot is the cap, the card scrolls
      paint();
      expect(slotPx('The reading')).toBe(rowsPx(8));
    });

    it('keeps its whole slot while the sheet is being arranged', () => {
      fake([30, 100]);
      paint();
      arrange();
      expect(slotPx('The reading')).toBe(rowsPx(8));
    });
  });

  it('keeps the till full while it is empty, so its window picker stays in reach', () => {
    hook.current = {
      ...base(),
      registers: { ...(base().registers as object), till: ok({ ...TILL, checkCount: 0, dailySeries: [], revenue: 0 }) },
    };
    paint();
    expect(screen.getByRole('region', { name: 'Through the till' })).not.toHaveAttribute('data-strip');
  });

  it('[REVERT-FAILS] the window is one pill: four equal segments under a sliding thumb', () => {
    paint('/reports?days=90');
    const group = screen.getByRole('group', { name: 'Till window' });
    expect(group).toHaveClass('rp-seg');
    expect(group.style.getPropertyValue('--rp-i')).toBe('2');
    expect(group.style.getPropertyValue('--rp-n')).toBe('4');
    expect(group.querySelectorAll('.rp-seg__thumb')).toHaveLength(1);
    fireEvent.click(within(group).getByRole('button', { name: '7 days' }));
    expect(screen.getByRole('group', { name: 'Till window' }).style.getPropertyValue('--rp-i')).toBe('0');
  });

  it('[REVERT-FAILS] the stylesheet gives the pill 44 px targets, moves it by transform only, and stills it for reduced motion', () => {
    const css = readFileSync(resolve(__dirname, 'reports-next.css'), 'utf8');
    const block = css.slice(css.indexOf('r61 c2'));
    expect(block).toMatch(/\.rp-seg__btn\s*{[^}]*min-height:\s*44px/);
    expect(block).toMatch(/\.rp-seg__thumb\s*{[^}]*transition:\s*transform var\(--dur-pill\)/);
    expect(block).not.toMatch(/transition:\s*all/);
    expect(block).toMatch(/prefers-reduced-motion: reduce\)\s*{[\s\S]*\.rp-seg__thumb[\s\S]*transition:\s*none/);
    expect(block).toMatch(/\.rp-cut\[data-strip\]\s*{[^}]*height:\s*72px/);
  });

  it('[REVERT-FAILS] the house sheet is a bento: reading and till share 8 rows, pacing and week fill the row below', () => {
    expect(DEFAULT_SLOTS.reading).toMatchObject({ x: 0, y: 0, w: 4, h: 8 });
    expect(DEFAULT_SLOTS.till).toMatchObject({ x: 4, y: 0, w: 8, h: 8 });
    expect(DEFAULT_SLOTS.pacing).toMatchObject({ x: 0, y: 8, w: 6, h: 9 });
    expect(DEFAULT_SLOTS.week).toMatchObject({ x: 6, y: 8, w: 6, h: 9 });
    // nothing beneath the head rows starts above the row they end on
    expect(DEFAULT_SLOTS.goals.y).toBe(17);
    expect(DEFAULT_SLOTS.bench.y).toBe(17);
    const wide = ['reading', 'till', 'pacing', 'week', 'ahead', 'quadrants'] as const;
    expect(new Set(wide.map((k) => DEFAULT_SLOTS[k].w)).size).toBeGreaterThan(1);
  });

  it('[REVERT-FAILS] the first 36 rows of the default sheet tile with no hole and no overlap', () => {
    const on = DEFAULT_ON.map((k) => DEFAULT_SLOTS[k]);
    const cells = new Set<string>();
    for (const s of on) {
      for (let y = s.y; y < s.y + s.h; y++) for (let x = s.x; x < s.x + s.w; x++) {
        expect(cells.has(`${x},${y}`)).toBe(false);
        cells.add(`${x},${y}`);
      }
    }
    // seats / service / restock are held off by default, so only the rows above
    // the ledger are a full ruling
    const full = [...cells].filter((c) => Number(c.split(',')[1]) < 36).length;
    expect(full).toBe(36 * 12);
  });
});

// r74 walk: at 375 px the strip's title wrapped to two or three lines ("The / reading")
// and pushed the sentence out of the 72 px.
describe('Reports strip title and window (css contract)', () => {
  const css = readFileSync(resolve(__dirname, 'reports-next.css'), 'utf8');
  it('keeps a strip title on one line', () => {
    expect(css).toMatch(/\.rp-cut\[data-strip\] \.rp-cut__title \{[^}]*white-space: nowrap/);
  });
  it('drops the window line on a phone so the sentence has the room', () => {
    expect(css).toMatch(/@media \(max-width: 480px\) \{\s*(?:\/\*[\s\S]*?\*\/\s*)?\.rp-cut\[data-strip\] \.rp-cut__window \{\s*display: none/);
  });
});

describe('ReportsNext — no compare for a reader who is not sent the takings (r107 fix on #2162)', () => {
  const tillCard = () => screen.getByRole('region', { name: 'Through the till' });

  it('[REVERT-FAILS] offers no compare button to staff on the first read, and still offers it to an owner', () => {
    hook.current = { ...withRegister('till', pending), salesKept: true };
    paint('/reports');
    expect(within(tillCard()).queryByRole('button', { name: /Against the prior/ })).toBeNull();
    cleanup();
    hook.current = { ...withRegister('till', pending), salesKept: false };
    paint('/reports');
    fireEvent.click(within(tillCard()).getByRole('button', { name: 'Compare and filter' }));
    expect(within(tillCard()).getByRole('button', { name: /Against the prior/ })).toBeInTheDocument();
  });
});

describe('ReportsNext — the same weeks last year lives in the link (r114 reports-g4)', () => {
  const tillCard = () => screen.getByRole('region', { name: 'Through the till' });
  const link = () => screen.getByTestId('link').textContent;

  it('[REVERT-FAILS] writes ?compare=year, lets go on a second press, and an old ?compare=prior link reads as it did', () => {
    hook.current = { ...withRegister('till', pending), salesKept: false };
    paint('/reports');
    fireEvent.click(within(tillCard()).getByRole('button', { name: 'Compare and filter' }));
    fireEvent.click(within(tillCard()).getByRole('button', { name: 'Same weeks last year' }));
    expect(link()).toBe('?compare=year');
    expect(within(tillCard()).getByRole('button', { name: 'Same weeks last year' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(tillCard()).getByRole('button', { name: 'Same weeks last year' }));
    expect(link()).toBe('');
    cleanup();
    paint('/reports?compare=prior');
    expect(within(tillCard()).getByRole('button', { name: /Against the prior/ }).getAttribute('aria-pressed')).toBe('true');
    expect(within(tillCard()).getByRole('button', { name: 'Same weeks last year' }).getAttribute('aria-pressed')).toBe('false');
  });
});

describe('ReportsNext — the phone till card holds the compare answer (r107 g5)', () => {
  const TWO_N = {
    posConnected: true, revenue: 5000, checkCount: 90, from: '2026-08-03', to: '2026-10-01', days: 60,
    dailySeries: [
      ...Array.from({ length: 29 }, (_, i) => ({ date: `2026-08-${String(i + 3).padStart(2, '0')}`, revenue: 100 })),
      { date: '2026-09-01', revenue: 100 },
      ...Array.from({ length: 29 }, (_, i) => ({ date: `2026-09-${String(i + 2).padStart(2, '0')}`, revenue: 130 })),
      { date: '2026-10-01', revenue: 130 },
    ],
  };
  const w0 = window.innerWidth;
  afterEach(() => Object.defineProperty(window, 'innerWidth', { value: w0, configurable: true }));
  const tillHeight = (at: string) => {
    Object.defineProperty(window, 'innerWidth', { value: 375, configurable: true });
    const spy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(343);
    hook.current = withRegister('till', ok(CATALOGUE.till.select(TWO_N)));
    paint(at);
    const item = screen.getByRole('region', { name: 'Through the till' }).closest('.rp-stack__item') as HTMLElement;
    const h = Number.parseFloat(item.style.height);
    spy.mockRestore();
    return h;
  };

  it('[REVERT-FAILS] compare on adds the answer row’s 66 px to the till slot at 375; off does not', () => {
    const off = tillHeight('/reports');
    cleanup();
    const on = tillHeight('/reports?compare=prior');
    expect(on - off).toBe(66);
  });

  it('[REVERT-FAILS] keeps the held row while a newly picked window is read and the card still draws the last read', () => {
    Object.defineProperty(window, 'innerWidth', { value: 375, configurable: true });
    const spy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(343);
    hook.current = withRegister('till', ok(CATALOGUE.till.select(TWO_N)));
    paint('/reports?compare=prior');
    const till = () => screen.getByRole('region', { name: 'Through the till' });
    const height = () => Number.parseFloat((till().closest('.rp-stack__item') as HTMLElement).style.height);
    const before = height();
    hook.current = withRegister('till', pending);
    fireEvent.click(within(till()).getByRole('button', { name: '90 days' }));
    // the stand-in is on screen, with its answer row ...
    expect(screen.getByText(/Reading the last 90 days/)).toBeInTheDocument();
    expect(till().textContent).toContain('Against the prior window');
    // ... so the card keeps the height that answer row needs (436 before, 436 during)
    expect(height()).toBe(before);
    spy.mockRestore();
  });
});

describe('a till-window click redraws the till and not the other cuttings (perf-p4-5)', () => {
  it('draws every other card once, however the window is switched', () => {
    const others = DEFAULT_ON.filter((id) => id !== 'till' && CATALOGUE[id].path !== null);
    const spies = others.map((id) => vi.spyOn(CATALOGUE[id], 'view'));
    const till = vi.spyOn(CATALOGUE.till, 'view');
    hook.current = base();
    paint();
    const drawnBefore = spies.map((s) => s.mock.calls.length);
    expect(drawnBefore.some((n) => n > 0)).toBe(true);
    const tillBefore = till.mock.calls.length;

    // The chips say "90 days" since the one window pill (d41546ff9).
    fireEvent.click(screen.getAllByRole('button', { name: '90 days' })[0]);

    expect(till.mock.calls.length).toBeGreaterThan(tillBefore);
    expect(spies.map((s) => s.mock.calls.length)).toEqual(drawnBefore);
    [...spies, till].forEach((s) => s.mockRestore());
  });
});

describe('a till-window click redraws the till card and no other (perf-p4-5, r108)', () => {
  const drawnOf = (ids: readonly string[]) => ids.map((id) => vi.spyOn(CATALOGUE[id as keyof typeof CATALOGUE], 'window'));
  const tillChip = (name: string) =>
    within(screen.getByRole('region', { name: 'Through the till' })).getByRole('button', { name });

  it.each(['/reports', '/reports?compare=prior'])('[REVERT-FAILS] %s: every other card is drawn once, the till again', (at) => {
    // `window` is read by a cutting's body and by nothing on the page around it,
    // so its call count is how many times that card was drawn.
    const others = DEFAULT_ON.filter((id) => id !== 'till');
    const spies = drawnOf(others);
    const [till] = drawnOf(['till']);
    hook.current = base();
    paint(at);
    const drawnBefore = spies.map((s) => s.mock.calls.length);
    expect(drawnBefore.every((n) => n > 0)).toBe(true);
    const tillBefore = till.mock.calls.length;

    fireEvent.click(tillChip('90 days'));

    expect(till.mock.calls.length).toBeGreaterThan(tillBefore);
    expect(spies.map((s) => s.mock.calls.length)).toEqual(drawnBefore);
    [...spies, till].forEach((s) => s.mockRestore());
  });
});

describe('till window chips warm the read before the click (perf-p6-4)', () => {
  it('pointer, focus and touch on the 90d chip each ask the data layer to warm 90', () => {
    const warm = vi.fn();
    hook.current = { ...hook.current, warmTillWindow: warm };
    render(
      <MemoryRouter>
        <ReportsNext ground="charcoal" />
      </MemoryRouter>,
    );
    const chip = screen.getAllByRole('button', { name: '90 days' })[0];
    fireEvent.pointerEnter(chip);
    fireEvent.focus(chip);
    fireEvent.touchStart(chip);
    expect(warm).toHaveBeenCalledTimes(3);
    expect(warm).toHaveBeenCalledWith(90);
  });
});

describe('ReportsNext — arranging keeps an undo history (r108 g4)', () => {
  const undoButton = () => screen.getByRole('button', { name: /^Undo/ });
  const savedCuttings = () =>
    (saveSheet.mock.calls[0][0] as { cuttings: Array<{ id: string; slot: unknown; graph: string }> }).cuttings;
  const stacked = () => ({
    ...base(),
    sheet: {
      cuttings: [
        { id: 'till', slot: { x: 0, y: 0, w: 6, h: 4 }, graph: 'area' },
        { id: 'ledger', slot: { x: 0, y: 4, w: 6, h: 4 }, graph: 'table' },
      ],
    },
  });

  it('[REVERT-FAILS] Undo sits before "Put it all back", and is off until there is a step', () => {
    paint();
    arrange();
    const undo = undoButton();
    expect(undo).toBeDisabled();
    expect(undo).toHaveAccessibleName('Undo: nothing to undo yet');
    expect(undo.compareDocumentPosition(screen.getByRole('button', { name: 'Put it all back' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('[REVERT-FAILS] a swap undone puts both cuttings back on their squares', async () => {
    paint();
    arrange();
    const quad = screen.getByRole('region', { name: 'Margin against movement' });
    fireEvent.change(within(quad).getByLabelText('Show instead of Margin against movement'), {
      target: { value: 'seats' },
    });
    expect(undoButton()).toHaveAccessibleName(/^Undo: Margin against movement back where it was$/);
    fireEvent.click(undoButton());
    expect(screen.getByRole('region', { name: 'Margin against movement' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'The room' })).toBeNull();
    expect(document.querySelector('[data-undone]')?.textContent).toMatch(/^Undone\. Margin against movement is back where it was\./);
    await ruleItOff();
    expect(savedCuttings()).toEqual(defaultSheet().cuttings);
  });

  it('[REVERT-FAILS] trade places: the till and the reading exchange squares, the select keeps focus, one Undo puts both back (r112 g2)', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    // The frame after the trade is run by hand, so the test never waits on jsdom's frame clock.
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    paint();
    arrange();
    const till = screen.getByRole('region', { name: 'Through the till' });
    const select = within(till).getByLabelText('Show instead of Through the till') as HTMLSelectElement;
    select.focus();
    fireEvent.change(select, { target: { value: 'reading' } });
    // Both are still on the sheet, each with its own drawing; nothing was swapped out.
    expect(screen.getByRole('region', { name: 'Through the till' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'The reading' })).toBeInTheDocument();
    expect(select.value).toBe('till');
    expect(document.querySelector('[data-traded]')?.textContent).toMatch(
      /^Through the till and the reading traded places\. Through the till is now at .+; the reading is now at .+\.$/,
    );
    expect(frames.length).toBeGreaterThan(0);
    act(() => frames.splice(0).forEach((f) => f(0)));
    raf.mockRestore();
    expect(document.activeElement).toBe(select);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest', behavior: 'instant' });
    expect(undoButton()).toHaveAccessibleName('Undo: The reading and through the till back where they were');
    await ruleItOff();
    const traded = savedCuttings();
    expect(traded.find((c) => c.id === 'till')?.slot).toEqual(DEFAULT_SLOTS.reading);
    expect(traded.find((c) => c.id === 'reading')?.slot).toEqual(DEFAULT_SLOTS.till);
    expect(traded.findIndex((c) => c.id === 'till')).toBe(DEFAULT_ON.indexOf('reading'));
    // @ts-expect-error jsdom has no scrollIntoView; put it back as it was.
    delete Element.prototype.scrollIntoView;
  });

  it('[REVERT-FAILS] a trade is one step: one Undo restores both squares', async () => {
    paint();
    arrange();
    const till = screen.getByRole('region', { name: 'Through the till' });
    fireEvent.change(within(till).getByLabelText('Show instead of Through the till'), { target: { value: 'reading' } });
    fireEvent.click(undoButton());
    expect(undoButton()).toBeDisabled();
    expect(document.querySelector('[data-undone]')?.textContent).toBe('Undone. The reading and through the till are back where they were.');
    await ruleItOff();
    expect(savedCuttings()).toEqual(defaultSheet().cuttings);
  });

  it('[REVERT-FAILS] a keyboard move that pushed its neighbour is one step, and undoing it puts both back', async () => {
    hook.current = stacked();
    paint();
    arrange();
    const grip = gripFor('Figures of record');
    fireEvent.keyDown(grip, { key: ' ' });
    fireEvent.keyDown(grip, { key: 'ArrowUp' });
    fireEvent.keyDown(grip, { key: 'Enter' });
    // The ledger went above the till, and the till was pushed down under it.
    expect(undoButton()).toHaveAccessibleName('Undo: Figures of record back where it was');
    fireEvent.click(undoButton());
    // One undo was the whole hold, so there is nothing left to undo.
    expect(undoButton()).toBeDisabled();
    await ruleItOff();
    expect(savedCuttings()).toEqual(stacked().sheet.cuttings);
  });

  it('[REVERT-FAILS] "Put it all back" is undoable, back to the reader’s own sheet', async () => {
    hook.current = stacked();
    paint();
    arrange();
    fireEvent.click(screen.getByRole('button', { name: 'Put it all back' }));
    expect(undoButton()).toHaveAccessibleName('Undo: the sheet as it was');
    fireEvent.click(undoButton());
    await ruleItOff();
    expect(savedCuttings()).toEqual(stacked().sheet.cuttings);
  });

  it('[REVERT-FAILS] Cmd-Z steps back on the sheet, and does nothing in a select', async () => {
    hook.current = stacked();
    paint();
    arrange();
    const till = screen.getByRole('region', { name: 'Through the till' });
    const drawAs = within(till).getByLabelText('Draw Through the till as');
    fireEvent.change(drawAs, { target: { value: 'bars' } });
    fireEvent.keyDown(drawAs, { key: 'z', metaKey: true });
    expect(undoButton()).toBeEnabled();
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    expect(undoButton()).toBeDisabled();
    await ruleItOff();
    expect(savedCuttings()).toEqual(stacked().sheet.cuttings);
  });

  it('[REVERT-FAILS] during a held keyboard move the first Cmd-Z cancels the hold', async () => {
    hook.current = stacked();
    paint();
    arrange();
    const grip = gripFor('Figures of record');
    fireEvent.keyDown(grip, { key: ' ' });
    fireEvent.keyDown(grip, { key: 'ArrowUp' });
    expect(undoButton()).toHaveAccessibleName('Undo: cancel the move');
    fireEvent.keyDown(grip, { key: 'z', metaKey: true });
    expect(grip).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('status', { name: '' }).textContent).toContain('Move cancelled');
    expect(undoButton()).toBeDisabled();
    await ruleItOff();
    expect(savedCuttings()).toEqual(stacked().sheet.cuttings);
  });

  it('[REVERT-FAILS] a ruled-off sheet starts the next arranging with no history', async () => {
    saveSheet.mockResolvedValue(undefined);
    hook.current = stacked();
    paint();
    arrange();
    fireEvent.click(screen.getByRole('button', { name: 'Put it all back' }));
    expect(undoButton()).toBeEnabled();
    await ruleItOff();
    arrange();
    expect(undoButton()).toBeDisabled();
  });
});

/* ── r109 g3: the till's grain is kept in the page link, never in the sheet ── */
describe('the till grain is kept in the page link (r109 g3)', () => {
  beforeEach(() => {
    hook.current = base();
    saveSheet.mockClear();
  });
  const grainGroup = () =>
    within(screen.getByRole('region', { name: 'Through the till' })).queryByRole('group', { name: 'Till bars by' });

  it('[REVERT-FAILS] opens on the grain the link names, and a grain the window does not offer reads as Day', () => {
    paint('/reports?days=90&grain=month');
    expect(within(grainGroup()!).getByRole('button', { name: 'Month' })).toHaveAttribute('aria-pressed', 'true');
    cleanup();
    paint('/reports?grain=month');
    openWays();
    expect(within(grainGroup()!).getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
    cleanup();
    paint('/reports?days=7&grain=week');
    expect(grainGroup()).toBeNull();
  });

  it('[REVERT-FAILS] picking a grain writes it to the link, Day leaves it clean, and the sheet is never saved', () => {
    paint('/reports?keep=1');
    openWays();
    fireEvent.click(within(grainGroup()!).getByRole('button', { name: 'Week' }));
    expect(screen.getByTestId('link').textContent).toBe('?keep=1&grain=week');
    expect(within(grainGroup()!).getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(grainGroup()!).getByRole('button', { name: 'Day' }));
    expect(screen.getByTestId('link').textContent).toBe('?keep=1');
    expect(saveSheet).not.toHaveBeenCalled();
  });
});

/* ── r115 g1: the till's picked weekdays are kept in the page link ── */
describe('the till weekdays are kept in the page link (r115 g1)', () => {
  beforeEach(() => {
    hook.current = base();
    saveSheet.mockClear();
  });
  const chip = (name: string) =>
    within(
      within(screen.getByRole('region', { name: 'Through the till' })).getByRole('group', { name: 'Only these weekdays' }),
    ).getByRole('button', { name });

  it('[REVERT-FAILS] a pick writes wd in week order, unpicking the last drops it, and the sheet is never saved', () => {
    paint('/reports?keep=1');
    openWays();
    fireEvent.click(chip('Sat'));
    fireEvent.click(chip('Fri'));
    expect(new URLSearchParams(screen.getByTestId('link').textContent!).get('wd')).toBe('fri,sat');
    expect(chip('Sat')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(chip('Fri'));
    fireEvent.click(chip('Sat'));
    expect(screen.getByTestId('link').textContent).toBe('?keep=1');
    expect(saveSheet).not.toHaveBeenCalled();
  });

  it('[REVERT-FAILS] a link opens filtered, and only the till is', () => {
    paint('/reports?wd=tue');
    expect(chip('Tue')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByText(/^Tuesdays: \d+ of 30 days drawn/)).toHaveLength(1);
  });
});

/* ── at a glance: the landing view (ADR 0443) ──────────────────────────────── */

describe('a full-screen link opens what it names, on the sheet or not (r36 reports gap 9)', () => {
  const withoutTill = () => ({
    ...base(),
    sheet: { cuttings: defaultSheet().cuttings.filter((c) => c.id !== 'till') },
  });

  it('[REVERT-FAILS] opens an analysis that is not on the reader’s sheet, and says so', () => {
    hook.current = withoutTill() as never;
    paint('/reports?flat=till');
    expect(asked.alsoRead).toBe('till');
    expect(screen.queryByRole('region', { name: CATALOGUE.till.title })).toBeNull();
    const view = screen.getByRole('dialog', { name: CATALOGUE.till.title });
    expect(within(view).getByText(/It is not on your sheet: this view was opened by a link/)).toBeInTheDocument();
  });

  it('closing the visit takes the parameter off the link and leaves the sheet as it was', () => {
    hook.current = withoutTill() as never;
    paint('/reports?flat=till&days=90');
    fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button')[0]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('link').textContent).toBe('?days=90');
    expect(saveSheet).not.toHaveBeenCalled();
  });

  it('a cutting on the sheet opens once, as before, with no visit beside it', () => {
    hook.current = base();
    paint('/reports?flat=till');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.queryByText(/It is not on your sheet/)).toBeNull();
  });

  it('opens nothing before the reader’s sheet is decided', () => {
    hook.current = { ...withoutTill(), sheetKnown: false, sheetUnread: null } as never;
    paint('/reports?flat=till');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(asked.alsoRead).toBe('till');
  });

  it('opens once the reader’s sheet is known unreadable and the house sheet is drawn', () => {
    hook.current = {
      ...withoutTill(),
      sheetKnown: false,
      sheetUnread: 'Your own arrangement of this sheet could not be read (boom), so the house sheet is shown.',
    } as never;
    paint('/reports?flat=till');
    expect(screen.getByRole('dialog', { name: CATALOGUE.till.title })).toBeInTheDocument();
  });

  it('a held analysis opens and says who it is written for', () => {
    hook.current = {
      ...withoutTill(),
      role: 'staff',
      registers: {
        ...base().registers,
        till: {
          data: undefined,
          loading: false,
          failure: heldBackFailure(['owner', 'manager'], 'staff'),
          refetch: vi.fn(),
        },
      },
    } as never;
    paint('/reports?flat=till');
    expect(within(screen.getByRole('dialog')).getAllByText(/owners and managers/).length).toBeGreaterThan(0);
  });

  it('a link naming nothing this page lays flat says so, and can be cleared', () => {
    hook.current = base();
    paint('/reports?flat=ledgr');
    expect(asked.alsoRead).toBeNull();
    expect(
      screen.getByText(/The link asked to show “ledgr” full screen, and this page has no analysis by that name\./),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear it from the link' }));
    expect(screen.getByTestId('link').textContent).toBe('');
    expect(screen.queryByText(/The link asked to show/)).toBeNull();
  });

  it('the writing desk has no full-screen view, and the page says why', () => {
    hook.current = base();
    paint('/reports?flat=writing');
    expect(screen.getByText(/It is a desk, not a register, so it has no full-screen view\./)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('at a glance', () => {
  const glance = (query = '') => {
    const page = render(
      <MemoryRouter initialEntries={[`/reports${query}`]}>
        <ReportsNext />
        <LinkProbe />
      </MemoryRouter>,
    );
    return page;
  };
  const row = (name: string) => screen.getByText(name, { selector: '.rp-ov-row__name' }).closest('button') as HTMLButtonElement;

  it('is what /reports opens on: the till leads, and every other cutting is one row', () => {
    hook.current = base();
    const { container } = glance();
    expect(container.querySelector('.rp-sheet')).toBeNull();
    const lead = screen.getByRole('region', { name: 'Through the till' });
    expect(within(lead).getByText(/^Taken, last 30 days$/)).toBeInTheDocument();
    expect(row('Spend pacing')).toHaveTextContent('Pace');
    expect(screen.queryByText('Through the till', { selector: '.rp-ov-row__name' })).toBeNull();
  });

  it('asks for the window before without being told to, and lets go of it in the link', () => {
    hook.current = base();
    glance();
    expect(asked.compare).toBe('prior');
    fireEvent.click(screen.getByRole('button', { name: 'Compare and filter' }));
    fireEvent.click(screen.getByRole('button', { name: 'Nothing' }));
    expect(screen.getByTestId('link')).toHaveTextContent('compare=off');
    expect(asked.compare).toBe(false);
  });

  it('prints the top three sentences verbatim and opens the rest full screen', () => {
    hook.current = base();
    glance();
    expect(screen.getByText(READING[0].sentence)).toBeInTheDocument();
    fireEvent.click(document.querySelector('[data-rp-open="reading"]') as HTMLElement);
    expect(screen.getByRole('dialog', { name: 'The reading' })).toBeInTheDocument();
    expect(screen.queryByText(/It is not on your sheet/)).toBeNull();
  });

  it('dates the stored sentences behind Why; a live one carries no stamp', () => {
    const computedAt = new Date().toISOString();
    hook.current = { ...base(), reading: ok(READING.map((r) => ({ ...r, computedAt }))) } as never;
    const page = glance();
    expect(screen.getByTestId('rp-opening-age').textContent).toMatch(/^Written by the engine today at /);
    page.unmount();
    hook.current = base();
    glance();
    expect(screen.getByTestId('rp-opening-age').textContent).toMatch(/^Written by the engine from your own rows/);
  });

  it('opens a row full screen, and closing lands back on that row', () => {
    hook.current = base();
    glance();
    fireEvent.click(row('Spend pacing'));
    const flat = screen.getByRole('dialog', { name: 'Spend pacing' });
    fireEvent.click(within(flat).getByRole('button', { name: /Back/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(row('Spend pacing'));
  });

  it('never calls a failed read quiet, or a kept one failed', () => {
    const b = base();
    hook.current = { ...b, registers: { ...b.registers, pacing: broke(500), ledger: broke(403) } } as never;
    glance();
    expect(row('Spend pacing')).toHaveTextContent('Could not read');
    expect(row('Figures of record')).toHaveTextContent('Not shown to your role');
  });

  it('an analysis opened from here goes back to Reports, not to a sheet that is not on the page', () => {
    hook.current = base();
    glance();
    fireEvent.click(row('Spend pacing'));
    const flat = screen.getByRole('dialog', { name: 'Spend pacing' });
    expect(within(flat).getByRole('button', { name: 'Back to Reports' })).toBeInTheDocument();
    expect(within(flat).queryByText(/saved to your sheet/)).toBeNull();
  });

  it('three failed reads behind one register are a failure with a retry, never a register waiting for data', () => {
    const b = base();
    const refetch = vi.fn();
    const bench = { ...(ok(CATALOGUE.bench.select({ cashflow: null, seasonality: null, goals: null })) as object), refetch };
    hook.current = { ...b, registers: { ...b.registers, bench } } as never;
    glance();
    expect(row('Against ourselves')).toHaveTextContent('Could not read');
    fireEvent.click(screen.getByRole('button', { name: 'Read Against ourselves again' }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/None of the three registers/)).toBeNull();
  });

  it('a good answer with nothing to draw is a row that opens, not missing data', () => {
    const b = base();
    const restock = ok(CATALOGUE.restock.select({ skuCount: 231, reorderCount: 0, reorderList: [], params: {} }));
    const cuttings = [...b.sheet.cuttings, { id: 'restock', graph: 'table', slot: { x: 0, y: 60, w: 12, h: 8 } }];
    hook.current = { ...b, sheet: { cuttings }, registers: { ...b.registers, restock } } as never;
    glance();
    expect(row(CATALOGUE.restock.title)).toHaveTextContent('Below their reorder point0');
    fireEvent.click(row(CATALOGUE.restock.title));
    expect(screen.getByRole('dialog', { name: CATALOGUE.restock.title })).toBeInTheDocument();
  });

  it('says the till could not be read, and reads it again on a press', () => {
    const b = base();
    const till = broke(500) as { refetch: ReturnType<typeof vi.fn> };
    till.refetch = vi.fn();
    hook.current = { ...b, registers: { ...b.registers, till } } as never;
    glance();
    expect(screen.getByText('The till could not be read')).toBeInTheDocument();
    const lead = screen.getByRole('region', { name: 'Through the till' });
    fireEvent.click(within(lead).getByRole('button', { name: 'Read it again' }));
    expect(till.refetch).toHaveBeenCalledTimes(1);
  });

  it('gives a house with no till one thing to do, and folds the quiet registers', () => {
    const b = base();
    hook.current = {
      ...b,
      reading: ok([]),
      registers: { ...b.registers, reading: ok([]), till: ok({ ...TILL, posConnected: false }) },
    } as never;
    glance();
    expect(screen.getByRole('link', { name: 'Connect a till' })).toHaveAttribute('href', '/settings?tab=pos');
    expect(screen.queryByText('What changed')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Till window' })).toBeNull();
    const fold = screen.getByRole('button', { name: /Waiting for data/ });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(fold);
    expect(screen.getByRole('link', { name: /Start with Get started/ })).toHaveAttribute('href', '/get-started');
  });

  it('holds the shape of the page while registers are read, and claims nothing', () => {
    const b = base();
    hook.current = { ...b, reading: pending, registers: { ...b.registers, till: pending, pacing: pending } } as never;
    glance();
    expect(screen.getByText('Reading the till')).toBeInTheDocument();
    expect(row('Spend pacing')).toHaveAttribute('data-state', 'reading');
    expect(row('Spend pacing').textContent).not.toMatch(/Nothing|Could not/);
  });

  it('moves to the arranged sheet and back, in the link', () => {
    hook.current = base();
    const { container } = glance();
    fireEvent.click(screen.getByRole('button', { name: 'Your sheet' }));
    expect(screen.getByTestId('address')).toHaveTextContent('view=sheet');
    expect(container.querySelector('.rp-ov')).toBeNull();
    expect(screen.getByRole('button', { name: 'Arrange the sheet' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'At a glance' }));
    expect(container.querySelector('.rp-ov')).not.toBeNull();
  });
});
