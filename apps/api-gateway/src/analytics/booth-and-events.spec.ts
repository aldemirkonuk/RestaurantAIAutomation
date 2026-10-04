import { DatabaseService } from "../database/database.service";
import { TableAnalyticsService } from "./table-analytics.service";
import {
  BOOTH_AND_EVENTS,
  boothAndEventsRow,
  isBoothOrEvent,
} from "./booth-and-events";
import { stateBookFrom } from "./insights/item-state";
import {
  InsightGeneratorService,
  InsightRecord,
} from "./insights/insight-generator.service";

/**
 * ADR 0302 (AW24, A-050): booth and event checks keep their own row.
 *
 * The analytics walk on Tuzlu Rüzgar (2026-10-03) found the street-fair
 * booth's two checks ($4,201.10 and $3,508.42, rung up under Kerem, no covers,
 * tip 0) scored as Kerem's table service, and the 60-cover event check
 * ($5,283.47) as a server row for Owen, who works no shift. The founder ruled
 * "Own row, POS field (Recommended)".
 *
 * The invariant these tests pin, rather than a list of hand-computed numbers:
 * with the booth and event checks present, every per-server and per-table
 * figure (rows, peer ranks, the table-adjusted fit, correlations, drivers, hot
 * tables, and the insights built on them) is EXACTLY what it is with those
 * checks absent; the checks appear once, as the "Booth & events" row; and they
 * still count in the window's checks and the basket.
 */

const NOW = Date.parse("2026-09-01T20:00:00.000Z");
const DAY = 86400000;
const iso = (ms: number) => new Date(ms).toISOString();

const SERVERS = ["Kerem", "Ayse", "Priya", "Maya", "Lucas"];
const TABLES = [
  {
    id: "t1",
    label: "1",
    seats: 2,
    zone: "Window",
    is_outdoor: false,
    distance_to_kitchen_m: 4,
    distance_to_bar_m: 9,
    distance_to_pool_m: null,
  },
  {
    id: "t2",
    label: "2",
    seats: 4,
    zone: "Window",
    is_outdoor: false,
    distance_to_kitchen_m: 7,
    distance_to_bar_m: 6,
    distance_to_pool_m: null,
  },
  {
    id: "t3",
    label: "3",
    seats: 4,
    zone: "Hall",
    is_outdoor: false,
    distance_to_kitchen_m: 11,
    distance_to_bar_m: 3,
    distance_to_pool_m: null,
  },
  {
    id: "t4",
    label: "4",
    seats: 6,
    zone: "Hall",
    is_outdoor: false,
    distance_to_kitchen_m: 14,
    distance_to_bar_m: 5,
    distance_to_pool_m: null,
  },
  {
    id: "t5",
    label: "5",
    seats: 2,
    zone: "Terrace",
    is_outdoor: true,
    distance_to_kitchen_m: 18,
    distance_to_bar_m: 12,
    distance_to_pool_m: null,
  },
  {
    id: "t6",
    label: "6",
    seats: 8,
    zone: "Terrace",
    is_outdoor: true,
    distance_to_kitchen_m: 22,
    distance_to_bar_m: 15,
    distance_to_pool_m: null,
  },
  // A table named BOOTH, as a house (or lane tables' learned refs) may map one.
  {
    id: "tb",
    label: "BOOTH",
    seats: 2,
    zone: null,
    is_outdoor: true,
    distance_to_kitchen_m: null,
    distance_to_bar_m: null,
    distance_to_pool_m: null,
  },
];

/** 60 table-service checks, deterministic, spread over the last 30 days. */
function serviceChecks(channel?: "table" | null) {
  return Array.from({ length: 60 }, (_, i) => {
    const opened = NOW - (1 + (i % 30)) * DAY - (i % 4) * 3600000;
    const total = 120 + ((i * 37) % 90);
    return {
      id: `s${i}`,
      table_id: TABLES[(i * 7) % 6].id,
      server_name: SERVERS[i % 5],
      server_external_id: null,
      opened_at: iso(opened),
      closed_at: iso(opened + (60 + (i % 5) * 15) * 60000),
      covers: 2 + (i % 3),
      total,
      tip: Math.round(total * (0.11 + (i % 4) * 0.01) * 100) / 100,
      items: [
        { name: `Dish ${i % 6}`, qty: 1, price: 40, is_wine: false },
        { name: `Wine ${i % 4}`, qty: 1, price: 60, is_wine: i % 3 !== 0 },
      ],
      ...(channel === undefined ? {} : { channel }),
    };
  });
}

/**
 * 240 table-service checks a ranking can read. ADR 0272 prints a #1 only for
 * groups of 30+ checks whose leader is apart from the runner-up and, after
 * Bonferroni, from the rest, and a server's lead must survive the
 * table-adjusted fit. Every server works every table equally (eight passes of
 * the 5 x 6 crossing); Priya's checks run $40 above the others and table 3's
 * $40 above the other tables, over a deterministic +/-$10 spread. So the
 * booth-free data names Priya and table 3, and the invariant below compares
 * two printed rankings, never two empty ones.
 */
function rankedServiceChecks() {
  return Array.from({ length: 240 }, (_, i) => {
    const server = SERVERS[i % 5];
    const table = TABLES[Math.floor(i / 5) % 6];
    const opened = NOW - (1 + (i % 30)) * DAY - (i % 4) * 3600000;
    const total =
      150 +
      (server === "Priya" ? 40 : 0) +
      (table.id === "t3" ? 40 : 0) +
      (((i * 37) % 21) - 10);
    return {
      id: `r${i}`,
      table_id: table.id,
      server_name: server,
      server_external_id: null,
      opened_at: iso(opened),
      closed_at: iso(opened + (60 + (i % 5) * 15) * 60000),
      covers: 2 + (i % 3),
      total,
      tip: Math.round(total * (0.11 + (i % 4) * 0.01) * 100) / 100,
      items: [
        { name: `Dish ${i % 6}`, qty: 1, price: 40, is_wine: false },
        { name: `Wine ${i % 4}`, qty: 1, price: 60, is_wine: i % 3 !== 0 },
      ],
    };
  });
}

/** Tuzlu's booth and event checks (gen.py:188-194), as the POS now names them. */
function boothChecks(boothTable: string | null = "tb") {
  const day = (d: string, h: number) =>
    Date.parse(`${d}T${String(h).padStart(2, "0")}:00:00.000Z`);
  return [
    {
      id: "TR-2026-08-22-BOOTH",
      table_id: boothTable,
      server_name: "Kerem",
      server_external_id: null,
      opened_at: iso(day("2026-08-22", 12)),
      closed_at: iso(day("2026-08-22", 18)),
      covers: null,
      total: 4201.1,
      tip: 0,
      items: [
        { name: "Rakı glass", qty: 90, price: 12, is_wine: false },
        { name: "Wine 1", qty: 20, price: 60, is_wine: true },
      ],
      channel: "booth_event",
    },
    {
      id: "TR-2026-08-23-BOOTH",
      table_id: boothTable,
      server_name: "Kerem",
      server_external_id: null,
      opened_at: iso(day("2026-08-23", 12)),
      closed_at: iso(day("2026-08-23", 18)),
      covers: null,
      total: 3508.42,
      tip: 0,
      items: [{ name: "Rakı glass", qty: 80, price: 12, is_wine: false }],
      channel: "booth_event",
    },
    {
      id: "TR-2026-08-17-EVENT",
      table_id: null,
      server_name: "Owen",
      server_external_id: null,
      opened_at: iso(day("2026-08-17", 18)),
      closed_at: iso(day("2026-08-17", 22)),
      covers: 60,
      total: 5283.47,
      tip: 0,
      items: [{ name: "Event menu", qty: 60, price: 78, is_wine: false }],
      channel: "booth_event",
    },
  ];
}

type Rows = Record<string, any[]>;

/** A thenable PostgREST stand-in that records every select it is asked for. */
function makeClient(rows: Rows) {
  const selects: Array<{ table: string; cols: string }> = [];
  const passthrough = [
    "eq",
    "neq",
    "gt",
    "gte",
    "lt",
    "lte",
    "is",
    "or",
    "not",
    "order",
    "limit",
    "in",
  ];
  const client = {
    from: (table: string) => {
      const data = rows[table] ?? [];
      const builder: any = {};
      for (const m of passthrough) builder[m] = () => builder;
      builder.select = (cols?: string) => {
        selects.push({ table, cols: String(cols ?? "") });
        return builder;
      };
      builder.maybeSingle = () =>
        Promise.resolve({ data: data[0] ?? null, error: null });
      builder.single = () =>
        Promise.resolve({ data: data[0] ?? null, error: null });
      builder.then = (resolve: any, reject: any) =>
        Promise.resolve({ data, error: null }).then(resolve, reject);
      return builder;
    },
  };
  return { client, selects };
}

function tableAnalytics(checks: any[]) {
  const { client, selects } = makeClient({
    pos_checks: checks,
    restaurant_tables: TABLES,
  });
  const db = { getClient: () => client } as unknown as DatabaseService;
  return { service: new TableAnalyticsService(db), selects };
}

/** A payload without the keys that differ by construction (when, how many). */
function figuresOf(out: Record<string, any>) {
  const rest = { ...out };
  delete rest.generatedAt;
  delete rest.checksInWindow;
  delete rest.latestCheckAt;
  delete rest.dataStatus;
  delete rest.boothAndEvents;
  return rest;
}

let nowSpy: jest.SpyInstance;
beforeEach(() => {
  nowSpy = jest.spyOn(Date, "now").mockReturnValue(NOW);
});
afterEach(() => nowSpy.mockRestore());

describe("the Booth & events row (ADR 0302)", () => {
  it("is null when the window holds no booth or event check", () => {
    expect(boothAndEventsRow(serviceChecks())).toBeNull();
    expect(boothAndEventsRow([])).toBeNull();
  });

  it("folds only the booth and event checks, and still counts their takings", () => {
    const row = boothAndEventsRow([...serviceChecks(), ...boothChecks()]);
    expect(row).not.toBeNull();
    expect(row!.label).toBe(BOOTH_AND_EVENTS);
    expect(row!.checks).toBe(3);
    expect(row!.revenue).toBeCloseTo(4201.1 + 3508.42 + 5283.47, 6);
    expect(row!.covers).toBe(60);
    expect(row!.avgCheck).toBeCloseTo((4201.1 + 3508.42 + 5283.47) / 3, 6);
    expect(row!.tipPct).toBe(0);
    expect(row!.wineAttachRate).toBeCloseTo(1 / 3, 10);
    expect(row!.revenuePerCover).toBeCloseTo(
      (4201.1 + 3508.42 + 5283.47) / 60,
      6,
    );
  });

  it("reads a channel exactly: only 'booth_event' is a booth, never the table ref", () => {
    expect(isBoothOrEvent({ channel: "booth_event" })).toBe(true);
    for (const channel of [
      null,
      undefined,
      "table",
      "BOOTH_EVENT",
      "booth",
      "",
    ])
      expect(isBoothOrEvent({ channel })).toBe(false);
    expect(isBoothOrEvent({ table_id: "tb", channel: null } as any)).toBe(
      false,
    );
    expect(isBoothOrEvent(null)).toBe(false);
  });

  it("is folded on the same basis as a server's row (parity)", async () => {
    // The same three checks, rung up as table service under one server, must
    // read the same figures the row reads, so a basis change on one side and
    // not the other fails here.
    const booth = boothChecks().map((c) => ({
      ...c,
      server_name: "Booth",
      channel: "table",
    }));
    const { service } = tableAnalytics(booth);
    const out: any = await service.getWaiterPerformance("r1", 90);
    const asServer = out.waiters.find((w: any) => w.name === "Booth");
    const row = boothAndEventsRow(boothChecks())!;
    for (const k of [
      "checks",
      "revenue",
      "avgCheck",
      "wineAttachRate",
      "tipPct",
      "revenuePerCover",
    ])
      expect([k, row[k as keyof typeof row]]).toEqual([k, asServer[k]]);
  });
});

describe("TableAnalyticsService — booth and event checks are not service (ADR 0302)", () => {
  it("reads the channel with every check", async () => {
    const { service, selects } = tableAnalytics(serviceChecks());
    await service.getWaiterPerformance("r1", 90);
    await service.getTablePerformance("r1", 90);
    const reads = selects.filter(
      (s) => s.table === "pos_checks" && /server_name/.test(s.cols),
    );
    expect(reads.length).toBeGreaterThanOrEqual(2);
    for (const s of reads) expect(s.cols).toMatch(/\bchannel\b/);
  });

  it("Who served it: every server figure is what it is without the booth, and the booth is one row", async () => {
    const withBooth: any = await tableAnalytics([
      ...serviceChecks(),
      ...boothChecks(),
    ]).service.getWaiterPerformance("r1", 90);
    const without: any = await tableAnalytics(
      serviceChecks(),
    ).service.getWaiterPerformance("r1", 90);
    // Kerem is not inflated, Owen (who works no shift) has no server row,
    // and peer ranks and the table-adjusted fit are untouched.
    expect(withBooth.waiters.map((w: any) => w.name)).not.toContain("Owen");
    expect(figuresOf(withBooth)).toEqual(figuresOf(without));
    expect(without.adjusted).not.toBeNull();
    expect(withBooth.boothAndEvents).toEqual(boothAndEventsRow(boothChecks()));
    expect(without.boothAndEvents).toBeNull();
    // Still in the window: the booth is takings, not a missing feed.
    expect(withBooth.checksInWindow).toBe(63);
    expect(withBooth.dataStatus).toBe("live");
  });

  it("The room: every table figure is what it is without the booth, even on a table named BOOTH", async () => {
    for (const boothTable of ["tb", "t1", null]) {
      const withBooth: any = await tableAnalytics([
        ...serviceChecks(),
        ...boothChecks(boothTable),
      ]).service.getTablePerformance("r1", 90);
      const without: any = await tableAnalytics(
        serviceChecks(),
      ).service.getTablePerformance("r1", 90);
      expect(figuresOf(withBooth)).toEqual(figuresOf(without));
      expect(withBooth.tables.find((t: any) => t.tableId === "tb").checks).toBe(
        0,
      );
      expect(without.correlations.length).toBeGreaterThan(0);
      expect(withBooth.boothAndEvents).toEqual(
        boothAndEventsRow(boothChecks()),
      );
      expect(withBooth.checksInWindow).toBe(63);
    }
  });

  it("hot tables: an open booth check is not a surging table, and booth checks are not a table's pace", async () => {
    const openAt = NOW - 30 * 60000;
    const openService = {
      id: "open-t2",
      table_id: "t2",
      server_name: "Ayse",
      server_external_id: null,
      opened_at: iso(openAt),
      closed_at: null,
      covers: 2,
      total: 95,
      tip: null,
      items: [],
      channel: null,
    };
    const openBooth = {
      id: "open-booth",
      table_id: "t1",
      server_name: "Kerem",
      server_external_id: null,
      opened_at: iso(openAt),
      closed_at: null,
      covers: null,
      total: 2400,
      tip: null,
      items: [],
      channel: "booth_event",
    };
    // Closed booth checks on t2, fast: they must not set t2's typical pace.
    const fastBooth = Array.from({ length: 6 }, (_, i) => ({
      id: `fb${i}`,
      table_id: "t2",
      server_name: "Kerem",
      server_external_id: null,
      opened_at: iso(NOW - (2 + i) * DAY),
      closed_at: iso(NOW - (2 + i) * DAY + 20 * 60000),
      covers: null,
      total: 3000,
      tip: 0,
      items: [],
      channel: "booth_event",
    }));
    const withBooth: any = await tableAnalytics([
      ...serviceChecks(),
      openService,
      openBooth,
      ...fastBooth,
    ]).service.getHotTables("r1");
    const without: any = await tableAnalytics([
      ...serviceChecks(),
      openService,
    ]).service.getHotTables("r1");
    expect(withBooth.all.map((h: any) => h.checkId)).toEqual(["open-t2"]);
    expect(figuresOf(withBooth)).toEqual(figuresOf(without));
  });

  it("the basket still reads booth checks: they are sales", async () => {
    const withBooth: any = await tableAnalytics([
      ...serviceChecks(),
      ...boothChecks(),
    ]).service.getBasketAffinity("r1", 90);
    const without: any = await tableAnalytics(
      serviceChecks(),
    ).service.getBasketAffinity("r1", 90);
    expect(withBooth.transactionCount).toBe(without.transactionCount + 1);
  });

  it("a check whose POS named no channel, or 'table', is table service exactly as before", async () => {
    // Regression pin (passes before and after the fix): a null, absent or
    // 'table' channel changes no figure.
    const absent: any = await tableAnalytics(
      serviceChecks(),
    ).service.getWaiterPerformance("r1", 90);
    const nulls: any = await tableAnalytics(
      serviceChecks(null),
    ).service.getWaiterPerformance("r1", 90);
    const tables: any = await tableAnalytics(
      serviceChecks("table"),
    ).service.getWaiterPerformance("r1", 90);
    expect(figuresOf(nulls)).toEqual(figuresOf(absent));
    expect(figuresOf(tables)).toEqual(figuresOf(absent));
    expect(absent.waiters).toHaveLength(5);
    expect(absent.waiters.reduce((s: number, w: any) => s + w.checks, 0)).toBe(
      60,
    );
  });
});

describe("InsightGeneratorService — booth and event checks are not service (ADR 0302)", () => {
  const WAITER = "waiter.avg_check.peer_rank";
  const TABLE = "table.avg_check.peer_rank";
  const HOT = "table.revenue.hot_entity_live";

  async function insights(checks: any[]) {
    const { client, selects } = makeClient({
      pos_checks: checks,
      restaurant_tables: TABLES,
      wine_consumption_log: [],
      procurement_orders: [],
      restaurant_inventory: [],
      restaurant_venue_profiles: [],
      analytics_goals: [],
    });
    const gen = new InsightGeneratorService(
      { getClient: () => client, supabase: client } as any,
      {
        load: async () => ({ dates: new Set(), readable: true, problem: null }),
      } as any,
      {
        readState: async () => ({
          book: stateBookFrom([]),
          readable: true,
          problem: null,
        }),
      } as any,
    );
    const out = await gen.generate("r1", {
      candidateKeys: [WAITER, TABLE, HOT],
    });
    return { out: out.insights as InsightRecord[], selects };
  }

  const shape = (xs: InsightRecord[]) =>
    xs
      .map((i) => ({
        key: i.candidateKey,
        sentence: i.sentence,
        evidence: (i as any).evidence,
      }))
      .sort((a, b) => a.key.localeCompare(b.key));

  it("reads the channel with every check", async () => {
    const { selects } = await insights(serviceChecks());
    const read = selects.find(
      (s) => s.table === "pos_checks" && /server_name/.test(s.cols),
    );
    expect(read?.cols).toMatch(/\bchannel\b/);
  });

  it("the server and table rankings are what they are without the booth", async () => {
    // Counted as service, Kerem's booth takings would lift his mean past
    // Priya's and the booth checks rung on table 1 would lift table 1 past
    // table 3, each on two outliers the leader test cannot separate, so
    // both #1s would change or vanish.
    const withBooth = await insights([
      ...rankedServiceChecks(),
      ...boothChecks("t1"),
    ]);
    const without = await insights(rankedServiceChecks());
    // The booth-free data must print both #1s (ADR 0272), or the equality
    // below would hold between two empty lists and pin nothing.
    const entityOf = (key: string) =>
      (without.out.find((i) => i.candidateKey === key) as any)?.evidence
        ?.entity;
    expect(entityOf(WAITER)).toBe("Priya");
    expect(entityOf(TABLE)).toBe("Table 3");
    expect(shape(withBooth.out)).toEqual(shape(without.out));
  });

  it("an open booth check is not a hot table", async () => {
    const openBooth = {
      id: "open-booth",
      table_id: "t1",
      server_name: "Kerem",
      server_external_id: null,
      opened_at: iso(NOW - 30 * 60000),
      closed_at: null,
      covers: null,
      total: 2400,
      tip: null,
      items: [],
      channel: "booth_event",
    };
    const withBooth = await insights([...serviceChecks(), openBooth]);
    expect(withBooth.out.filter((i) => i.candidateKey === HOT)).toEqual([]);
  });

  it("booth checks are not a table's typical pace", async () => {
    // An open table-service check on table 2, read against table 2's history:
    // six fast booth checks rung on table 2 must not set what "typical" is.
    const openService = {
      id: "open-t2",
      table_id: "t2",
      server_name: "Ayse",
      server_external_id: null,
      opened_at: iso(NOW - 30 * 60000),
      closed_at: null,
      covers: 2,
      total: 95,
      tip: null,
      items: [],
      channel: null,
    };
    const fastBooth = Array.from({ length: 6 }, (_, i) => ({
      id: `fb${i}`,
      table_id: "t2",
      server_name: "Kerem",
      server_external_id: null,
      opened_at: iso(NOW - (2 + i) * DAY),
      closed_at: iso(NOW - (2 + i) * DAY + 20 * 60000),
      covers: null,
      total: 3000,
      tip: 0,
      items: [],
      channel: "booth_event",
    }));
    const hot = (xs: InsightRecord[]) =>
      shape(xs.filter((i) => i.candidateKey === HOT));
    const withBooth = await insights([
      ...serviceChecks(),
      openService,
      ...fastBooth,
    ]);
    const without = await insights([...serviceChecks(), openService]);
    expect(hot(without.out)).toHaveLength(1);
    expect(hot(withBooth.out)).toEqual(hot(without.out));
  });
});
