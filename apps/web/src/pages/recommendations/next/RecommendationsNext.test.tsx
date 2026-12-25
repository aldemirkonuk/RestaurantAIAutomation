/**
 * RecommendationsNext render contract — the REWORK verdict's structural
 * promises ("more structure and more uniqueness — find another way") and the
 * honesty rules, with the data hook mocked.
 *
 * What each test pins:
 *  - the register: entries filed under WHAT THEY WOULD CHANGE, with the three
 *    facts (would change · whose hand · standing) on every entry;
 *  - the denominator in the head — an empty book is a proven absence;
 *  - 401 said as a session, not as "request failed";
 *  - a failed read is words, never an empty list;
 *  - an unknown standing is an em dash, never a zero and never a guess;
 *  - act / dismiss / snooze / done / pin all survive, and `done` is the one
 *    sealed hold on the page;
 *  - the two controls with no backend (the house's hand, the digest) render
 *    disabled with the reason.
 *
 * Second pass (2026-09-03), the founder's review:
 *  - a dismissal ASKS what to silence — this finding · this subject · the whole
 *    rule — defaults to the exact finding, and never invents its own key;
 *  - it offers, separately, to take the day out of the analysis, and refuses
 *    to offer that when the store cannot be read;
 *  - the entry then states in words what will never be shown, and where to
 *    undo it;
 *  - "standing" is the real first-fired date, and says which clock it read.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, createEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const mockData = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const navigate = vi.hoisted(() => vi.fn());

vi.mock('./useRecommendationsNextData', () => ({
  useRecommendationsNextData: () => mockData.current,
}));
/**
 * The reader's own copy (sketch 122 Q8/Q9): the page reads it for the delta
 * cutting and the house's send count. Controlled per test; default "ready,
 * nothing sent yet".
 */
const mockSub = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('./useDigestSubscription', () => ({
  useDigestSubscription: () => mockSub.current,
}));
vi.mock('react-router-dom', async (orig) => ({
  ...(await orig<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));

import RecommendationsNext from './RecommendationsNext';
import { handOf, stakeOf } from './rec-format';

function entry(over: Record<string, unknown> = {}) {
  const ruleKey = (over.ruleKey as string) ?? 'stockout_imminent';
  const category = (over.category as string) ?? 'inventory';
  return {
    ruleKey,
    observation: 'Chablis 2021 runs out in 3 days at the current pace.',
    recommendation: 'Draft a PO to the distributor today.',
    rationale: 'Lead time is 2 days; the cover is gone before the case lands.',
    category,
    urgency: 'now',
    stake: stakeOf(ruleKey, category),
    hand: handOf(ruleKey, category),
    score: 3,
    pinned: false,
    acted: false,
    status: 'active',
    reason: null,
    snoozeUntil: null,
    feedback: null,
    assignedTo: null,
    assignedName: null,
    updatedAt: null,
    firstSeenAt: null,
    subject: null,
    periodKey: null,
    // The gateway builds the keys; the page never does. A rule with no subject
    // and no period collapses all three to the bare key — which is exactly the
    // case the sheet has to disclose.
    suppression: {
      key: ruleKey,
      scope: 'rule',
      keys: { insight: ruleKey, subject: ruleKey, rule: ruleKey },
    },
    ...over,
  };
}

/** The founder's own example: a weekday finding, with all three scopes real. */
function weekdayEntry(over: Record<string, unknown> = {}) {
  const ruleKey = 'sales_below_weekday_baseline';
  return entry({
    ruleKey,
    category: 'sales',
    observation:
      'Wednesday sales came in 40% lower than your average Wednesday ($600 vs $1.0k, over 12 past Wednesdays).',
    subject: 'Wednesday',
    periodKey: 'd:2026-09-02',
    suppression: {
      key: `${ruleKey}#wednesday#d:2026-09-02`,
      scope: 'insight',
      keys: {
        insight: `${ruleKey}#wednesday#d:2026-09-02`,
        subject: `${ruleKey}#wednesday#*`,
        rule: ruleKey,
      },
    },
    ...over,
  });
}

/**
 * THE CLOCK IS PINNED, since 2026-09-04.
 *
 * The ribbon's window used to be relative to "now", so the fixtures were
 * derived from `Date.now()` to stop them rotting out of a rolling window. The
 * window is a CALENDAR MONTH now, and a derived date is the worse of the two
 * fragilities: run on the 1st, `now − 3 days` lands in the previous month and
 * every ribbon assertion silently stops testing the strip on screen. So the
 * clock is fixed to the 17th — a day with a fortnight of past and a fortnight
 * of future inside the same month — and the fixtures derive from that.
 */
const NOW = new Date('2026-09-17T12:00:00.000Z');
beforeAll(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
});

const dayKey = (back: number) =>
  new Date(NOW.getTime() - back * 86_400_000).toISOString().substring(0, 10);
const TODAY = dayKey(0);
const TILL_FROM = dayKey(21);
/** A day inside the window that DID carry a record. */
const TILL_DAY = dayKey(3);

const setDisposition = vi.fn(async () => true);
const dismissFn = vi.fn(async () => {});
const includeDay = vi.fn(async () => {});
const excludeDay = vi.fn(async () => true);
const ruleOutDay = vi.fn(async () => {});
const bulk = vi.fn(async () => {});
const restore = vi.fn(async () => {});
const wake = vi.fn(async () => {});
const refetch = vi.fn();
const loadGoals = vi.fn();
interface GoalInput {
  name: string;
  metricKey: string;
  targetValue: number;
  direction: 'at_least' | 'at_most';
  period: string;
  deadline: string;
  /** The rule the goal remembers it came from (migration `20260903161000`). */
  sourceRuleKey?: string;
}
interface GoalRes {
  ok: boolean;
  goal?: Record<string, unknown>;
  message?: string;
  expired?: boolean;
}
const createGoal = vi.fn(async (_input: GoalInput): Promise<GoalRes> => ({
  ok: true,
  goal: {
    id: 'g1',
    name: 'Wine revenue back to baseline',
    metricKey: 'wine_revenue',
    targetValue: 2500,
    currentValue: 0,
    deadline: '2026-09-10',
    status: 'active',
  },
}));

const base = {
  leaf: 'standing',
  setLeaf: vi.fn(),
  phase: 'ready',
  entries: [],
  failure: null,
  counts: { active: 1, snoozed: 2, dismissed: 3, done: 4 },
  rulesEvaluated: 17,
  generatedAt: '2026-09-02T19:04:00.000Z',
  suppressed: 0,
  suppressionsReadable: true,
  exclusions: { items: [], readable: true, problem: null },
  excludeDay,
  ruleOutDay,
  includeDay,
  // A manager's page: striking a day and counting it again are theirs (OPS-04).
  // Staff are drawn explicitly in "ruling a day out is an owner's or a manager's".
  canRuleOutDays: true,
  // `set: false` — most houses have never touched this preference (the
  // production-tenant shape is mostly single-tenant, minimal config). The
  // rail must say so honestly, never fabricate "Not armed, 07:00".
  digest: { set: false, digestEnabled: false, digestHour: 7, digestMinUrgency: 'this_week', recipientEmail: null, lastSentAt: null },
  team: undefined,
  teamFailed: false,
  loadTeam: vi.fn(),
  goals: [] as unknown,
  loadGoals,
  createGoal,
  // The till window behind the ribbon's record marks. A window with ONE day in
  // its series is the interesting fixture: every other day in it is absent,
  // which is what "no records" means and what must not become a zero.
  pos: {
    connected: true,
    from: TILL_FROM,
    to: TODAY,
    byDay: { [TILL_DAY]: 612 },
  } as unknown,
  posProblem: null,
  requestPosBack: vi.fn(),
  note: null,
  undo: null,
  clearUndo: vi.fn(),
  refetch,
  setDisposition,
  dismiss: dismissFn,
  restore,
  bulk,
  // A manager's page: the existing expectations are the whole-rule choices.
  // Staff are drawn explicitly in "rule-wide acts are owner/manager only".
  canActRuleWide: true,
  // Round 3: a manager may snooze for everyone; nothing hidden just for them.
  canSnoozeForEveryone: true,
  // The person's role in this house, as the shell reads it (normalRole).
  // Founder item 87: a Promotions hand is theirs only as owner or manager.
  role: 'manager',
  hiddenForYou: 0,
  personalSnoozesReadable: true,
  personalProblem: null,
  wake,
  // Sketch 122 (round 6): every source answered; the house holds no goal.
  sourcesUnread: [] as unknown,
  goalBook: { goals: [], total: 0, truncated: false } as unknown,
};

const SUB_READY_NOTHING_SENT = {
  phase: 'ready',
  status: { lastLetter: null, houseLastPost: null, blockers: [] },
  failure: null,
  looksUnmerged: false,
  refresh: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
};

/** The page as it arrives: every row closed but for the lead's finding and action. */
const drawClosed = (path = '/recommendations') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <RecommendationsNext />
    </MemoryRouter>,
  );

/** Open every closed row, so the evidence and the controls inside it can be read. */
const openRows = () => {
  for (const t of screen.queryAllByTestId('rc-toggle'))
    if (t.getAttribute('aria-expanded') === 'false') fireEvent.click(t);
};

/** Open the register filter, where the list has one. */
const openFilter = () => {
  const b = screen.queryByRole('button', { name: /^Filter/, expanded: false });
  if (b) fireEvent.click(b);
};

/** The page with every row and the filter open. */
const draw = (path = '/recommendations') => {
  const view = drawClosed(path);
  openRows();
  openFilter();
  return view;
};

/** More, then one of what it opens. Returns the sheet. */
const openMore = (item: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(screen.getByRole('button', { name: item }));
  return screen.getByRole('dialog', { name: item });
};

beforeEach(() => {
  setDisposition.mockClear();
  dismissFn.mockClear();
  excludeDay.mockClear();
  includeDay.mockClear();
  ruleOutDay.mockClear();
  bulk.mockClear();
  wake.mockClear();
  restore.mockClear();
  navigate.mockClear();
  loadGoals.mockClear();
  createGoal.mockClear();
  mockData.current = { ...base, entries: [] };
  mockSub.current = { ...SUB_READY_NOTHING_SENT };
});

describe('RecommendationsNext — the standing book', () => {
  it('files entries under THE ACT — the docket — and states the three facts on each', () => {
    mockData.current = {
      ...base,
      entries: [entry(), entry({ ruleKey: 'staff_spread', category: 'staff', urgency: 'this_week' })],
    };
    draw();

    // THE REWORK. The docket's sections are acts, not registers: a stockout is
    // an order and a server spread is a pre-shift. Filing both under what they
    // would CHANGE (stock · the floor) put two different jobs in two sections
    // that told nobody what to do with their hands.
    expect(screen.getByRole('heading', { name: 'Order it' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Brief the floor' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Stock' })).not.toBeInTheDocument();
    // the register survives as the rail that cuts across the docket
    expect(screen.getByRole('button', { name: /Stock/ })).toBeInTheDocument();

    const rows = screen.getAllByTestId('rc-entry');
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(within(row).getByText('Would change')).toBeInTheDocument();
      expect(within(row).getByText('Whose hand')).toBeInTheDocument();
      expect(within(row).getByText('Standing')).toBeInTheDocument();
    }
    // the hand names where the work actually lands
    expect(within(rows[0]).getByText(/Yours, in Orders/)).toBeInTheDocument();
    expect(within(rows[1]).getByText(/Yours, in Team/)).toBeInTheDocument();
  });

  /**
   * ADR 0288 (AW28): the register files by what acting on an entry changes,
   * and a pressed register's section head names what it leaves out. The
   * founder, 2026-10-04: "Money / Stock (Recommended)".
   */
  const headOf = (act: string) => screen.getByRole('heading', { name: act }).parentElement as HTMLElement;

  it('files a price change under Money, and a pressed head names the entries filed elsewhere', () => {
    mockData.current = {
      ...base,
      entries: [
        entry({ ruleKey: 'plowhorse_repricing', category: 'efficiency' }),
        entry({ ruleKey: 'margin_to_target', category: 'pricing' }),
        entry({ ruleKey: 'pairing_promotion', category: 'basket' }),
        entry({ ruleKey: 'stockout_imminent', category: 'inventory' }),
        entry({ ruleKey: 'margin_advice_blind', category: 'pricing' }),
        entry({ ruleKey: 'staff_spread', category: 'staff' }),
      ],
    };
    draw();

    const money = screen.getByRole('button', { name: /^Money\s*\d+$/ });
    expect(within(money).getByText('4')).toBeInTheDocument();
    fireEvent.click(money);
    expect(money).toHaveAttribute('aria-pressed', 'true');

    // all three price changes stand under Money, none filed elsewhere
    expect(within(headOf('Price it')).getByText('3')).toBeInTheDocument();
    expect(within(headOf('Price it')).queryByTestId('rc-act-elsewhere')).toBeNull();
    // the stockout is an order that changes stock: the head says so
    expect(within(headOf('Order it')).getByText('1')).toBeInTheDocument();
    expect(within(headOf('Order it')).getByTestId('rc-act-elsewhere')).toHaveTextContent(
      '· 1 more filed under stock',
    );
    // the hook the phone layout keys on (rec-next.css: the count drops to its own line)
    expect(headOf('Order it')).toHaveAttribute('data-elsewhere');
    expect(headOf('Price it')).not.toHaveAttribute('data-elsewhere');
    // a section with nothing under Money stays hidden; the rail carries it
    expect(screen.queryByRole('heading', { name: 'Brief the floor' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^All\s*\d+$/ }));
    expect(screen.queryAllByTestId('rc-act-elsewhere')).toHaveLength(0);
  });

  it('files the bottle moved by-the-glass under Stock, beside the idle stock', () => {
    mockData.current = {
      ...base,
      entries: [
        entry({ ruleKey: 'puzzle_activation', category: 'efficiency' }),
        entry({ ruleKey: 'dead_stock_capital', category: 'inventory' }),
      ],
    };
    draw();
    fireEvent.click(screen.getByRole('button', { name: /^Stock\s*\d+$/ }));
    expect(within(headOf('Move stock')).getByText('2')).toBeInTheDocument();
    expect(screen.queryAllByTestId('rc-act-elsewhere')).toHaveLength(0);
  });

  it('files the top sellers’ buffer under Stock beside the stockout, and the weekday move under The floor', () => {
    // The founder, 2026-10-04: "Stock (Recommended)" and "The floor (Recommended)".
    mockData.current = {
      ...base,
      entries: [
        entry({ ruleKey: 'stockout_imminent', category: 'inventory' }),
        entry({ ruleKey: 'revenue_concentration', category: 'risk' }),
        entry({ ruleKey: 'spend_acceleration', category: 'purchasing' }),
        entry({ ruleKey: 'weekday_gap', category: 'sales' }),
      ],
    };
    draw();
    fireEvent.click(screen.getByRole('button', { name: /^Stock\s*\d+$/ }));
    expect(within(headOf('Order it')).getByText('2')).toBeInTheDocument();
    expect(within(headOf('Order it')).getByTestId('rc-act-elsewhere')).toHaveTextContent(
      '· 1 more filed under vendors',
    );
    fireEvent.click(screen.getByRole('button', { name: /^The floor\s*\d+$/ }));
    expect(within(headOf('Schedule it')).getByText('1')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Order it' })).toBeNull();
  });

  it('says in the working why an entry would change what it says, from the rule’s own words', () => {
    mockData.current = {
      ...base,
      entries: [entry({ ruleKey: 'plowhorse_repricing', category: 'efficiency' })],
    };
    draw();
    const row = screen.getByTestId('rc-entry');
    expect(within(row).getByText('Would change').nextElementSibling).toHaveTextContent('Money');
    fireEvent.click(within(row).getByText('Details'));
    expect(screen.getByText('Why it would change money')).toBeInTheDocument();
    expect(screen.getByTestId('rc-register-why')).toHaveTextContent(/Raise those prices/);
  });

  /**
   * ADR 0288, the founder 2026-10-07: "Lower-case mid-sentence (Recommended)".
   * A register's name inside a sentence is lower-case; the rail, the "Would
   * change" fact and the act headings keep their capitals.
   */
  it('prints a register name lower-case inside a sentence, and as it is on the rail and the fact', () => {
    mockData.current = {
      ...base,
      entries: [
        // one act (Not yet filed: no rule is known by name), five registers
        entry({ ruleKey: 'a_rule_on_sales', category: 'sales' }),
        entry({ ruleKey: 'a_rule_on_inventory', category: 'inventory' }),
        entry({ ruleKey: 'a_rule_on_purchasing', category: 'purchasing' }),
        entry({ ruleKey: 'a_rule_on_staff', category: 'staff' }),
        entry({ ruleKey: 'a_rule_on_nothing', category: 'efficiency' }),
      ],
    };
    draw();
    // the rail keeps its capitals
    for (const name of ['Money', 'Stock', 'Vendors', 'The floor', 'Unfiled'])
      expect(screen.getByRole('button', { name: new RegExp(`^${name}\\s*\\d+$`) })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Money\s*\d+$/ }));
    // the head's sentence names the other four lower-case, in rail order
    expect(within(headOf('Not yet filed')).getByTestId('rc-act-elsewhere')).toHaveTextContent(
      '· 4 more filed under stock, vendors, the floor and unfiled',
    );
    // the act heading keeps its own capital
    expect(screen.getByRole('heading', { name: 'Not yet filed' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^The floor\s*\d+$/ }));
    const row = screen.getByTestId('rc-entry');
    // the fact is a value on its own, not a sentence: it keeps the capital
    expect(within(row).getByText('Would change').nextElementSibling).toHaveTextContent(/^The floor$/);
    fireEvent.click(within(row).getByText('Details'));
    expect(screen.getByText('Why it would change the floor')).toBeInTheDocument();
    expect(screen.queryByText('Why it would change The floor')).toBeNull();
  });

  it('says an unfiled entry is shown under unfiled, lower-case, inside its why', () => {
    mockData.current = {
      ...base,
      entries: [entry({ ruleKey: 'a_new_efficiency_rule', category: 'efficiency' })],
    };
    draw();
    const row = screen.getByTestId('rc-entry');
    expect(within(row).getByText('Would change').nextElementSibling).toHaveTextContent(/^Unfiled$/);
    fireEvent.click(within(row).getByText('Details'));
    const why = screen.getByTestId('rc-register-why');
    expect(why).toHaveTextContent('It is shown under unfiled rather than sorted by guesswork.');
    expect(why.textContent).not.toMatch(/Unfiled/);
  });

  it('a stored key named on Object.prototype stands under Unfiled and says why, never "undefined"', () => {
    // ADR 0288, audit of PR #611: `setAction` rejects only an empty key, so a
    // leaf row can carry `constructor`. It is an unknown rule, not an
    // inherited table row.
    mockData.current = {
      ...base,
      entries: [entry({ ruleKey: 'constructor', category: 'efficiency' })],
    };
    draw();
    const unfiled = screen.getByRole('button', { name: /^Unfiled\s*\d+$/ });
    expect(within(unfiled).getByText('1')).toBeInTheDocument();
    const row = screen.getByTestId('rc-entry');
    expect(within(row).getByText('Would change').nextElementSibling).toHaveTextContent('Unfiled');
    fireEvent.click(within(row).getByText('Details'));
    expect(screen.getByText('Why it is unfiled')).toBeInTheDocument();
    expect(screen.getByTestId('rc-register-why')).toHaveTextContent(/no register for this kind of entry/);
    expect(screen.queryByText(/undefined/)).toBeNull();
  });

  it('a stored rule key `__proto__` renders: Unfiled, and both forward doors refuse in words', () => {
    // ADR 0288, audit of PR #611 at 9d1d9fa53: `__proto__` read from the goal
    // and cutting tables by a plain `table[key]` is `Object.prototype`, a
    // truthy "refusal" that React cannot render, so the page threw.
    mockData.current = {
      ...base,
      entries: [entry({ ruleKey: '__proto__', category: 'efficiency' })],
    };
    draw();
    const row = screen.getByTestId('rc-entry');
    expect(within(row).getByText('Would change').nextElementSibling).toHaveTextContent('Unfiled');
    expect(screen.getByTestId('rc-goal-dark')).toHaveAttribute(
      'title',
      expect.stringContaining('no figure filed for this kind of entry'),
    );
    expect(screen.getByTestId('rc-cutting-dark')).toHaveAttribute(
      'title',
      expect.stringContaining('no cutting filed for this kind of entry'),
    );
    const note = row.querySelector('.rc-forward-note');
    expect(note).toHaveTextContent(/no figure filed for this kind of entry/);
    expect(note).toHaveTextContent(/no cutting filed for this kind of entry/);
    fireEvent.click(within(row).getByText('Details'));
    expect(screen.getByTestId('rc-register-why')).toHaveTextContent(/no register for this kind of entry/);
    expect(document.body.textContent).not.toMatch(/undefined|\[object Object\]/);
  });

  it('a stored urgency `__proto__` renders as its own word, never an inherited value', () => {
    mockData.current = {
      ...base,
      entries: [entry({ urgency: '__proto__' })],
    };
    draw();
    const row = screen.getByTestId('rc-entry');
    expect(within(row).getByText('__proto__')).toHaveClass('rc-micro');
    expect(document.body.textContent).not.toMatch(/undefined|\[object Object\]/);
  });

  it('a stored urgency named on Object.prototype ranks as an unknown urgency, after Tonight', () => {
    // `URGENCY_RANK['constructor']` was the `Object` function: the comparator
    // returned NaN and the entry kept its place above a Tonight entry.
    mockData.current = {
      ...base,
      entries: [
        entry({
          ruleKey: 'revenue_concentration',
          category: 'risk',
          urgency: 'constructor',
          score: 9,
          observation: 'Three wines carry most of the revenue.',
        }),
        entry({ ruleKey: 'stockout_imminent', category: 'inventory', urgency: 'now', score: 1 }),
      ],
    };
    draw();
    const rows = screen.getAllByTestId('rc-entry');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(/Chablis 2021 runs out/);
    expect(rows[1]).toHaveTextContent(/Three wines carry most of the revenue/);
    expect(within(rows[1]).getByText('constructor')).toHaveClass('rc-micro');
  });

  it('the rail says the register is filed by the rule where it says so, not only by category', () => {
    draw();
    expect(screen.queryByText(/Filed from the rule’s own category\./)).toBeNull();
    expect(screen.getByText(/Filed by the rule where its prescription\s+says so/)).toBeInTheDocument();
  });

  it('prints the denominator so a short book is a proven absence', () => {
    mockData.current = { ...base, entries: [entry()] };
    draw();
    expect(screen.getByText(/17 rules were read\./)).toBeInTheDocument();
    expect(screen.getByText(/1 entry stands/)).toBeInTheDocument();
  });

  it('says an empty book is empty, and why it might be short', () => {
    draw();
    expect(screen.getByText(/17 rules were read, and none of them stands/)).toBeInTheDocument();
    expect(screen.getByText(/stay silent without a POS/)).toBeInTheDocument();
  });

  it('shows an em dash for a standing time nothing records, and says so', () => {
    mockData.current = { ...base, entries: [entry()] };
    draw();
    const row = screen.getByTestId('rc-entry');
    // "Standing" is unknown when NOTHING recorded a first firing: a dash,
    // never "0 days", never today's date — and the page names the gap.
    expect(within(row).getByText('—')).toBeInTheDocument();
    expect(within(row).queryByText('0 days')).not.toBeInTheDocument();
    expect(
      within(row).getByText(/nothing has recorded when this entry first fired/),
    ).toBeInTheDocument();
  });

  it('reads standing from the first impression, and says which clock that is', () => {
    mockData.current = {
      ...base,
      entries: [
        weekdayEntry({
          firstSeenAt: new Date(Date.now() - 4 * 86_400_000).toISOString(),
          // The disposition clock says something DIFFERENT, and must not win:
          // when the book last recorded a decision is not when the rule fired.
          updatedAt: new Date().toISOString(),
        }),
      ],
    };
    draw();
    const row = screen.getByTestId('rc-entry');
    expect(within(row).getByText('4 days')).toBeInTheDocument();
    expect(within(row).getByText(/since it was first shown to you/)).toBeInTheDocument();
  });

  it('falls back to the disposition clock only when it must, and labels it', () => {
    mockData.current = {
      ...base,
      entries: [entry({ updatedAt: new Date(Date.now() - 2 * 86_400_000).toISOString() })],
    };
    draw();
    const row = screen.getByTestId('rc-entry');
    expect(within(row).getByText('2 days')).toBeInTheDocument();
    expect(
      within(row).getByText(/not when it first fired/),
    ).toBeInTheDocument();
  });

  it('says a 401 as an expired session, not as a failed request', () => {
    mockData.current = {
      ...base,
      phase: 'failed',
      entries: [],
      failure: { status: 401, message: 'Request failed', expired: true, forbidden: false },
    };
    draw();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/session has expired/);
    expect(alert).toHaveTextContent(/Nothing below is claimed/);
  });

  it('says any other failure in words with a retry, never as an empty book', () => {
    mockData.current = {
      ...base,
      phase: 'failed',
      entries: [],
      failure: { status: 500, message: 'upstream exploded', expired: false, forbidden: false },
    };
    draw();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not be read \(upstream exploded\)/);
    expect(screen.getByRole('alert')).toHaveTextContent(/this is not an empty book/);
    fireEvent.click(screen.getByText('Read it again'));
    expect(refetch).toHaveBeenCalled();
  });

  it('keeps act, dismiss, snooze, pin — and seals only the ruling-off', async () => {
    mockData.current = { ...base, entries: [entry()] };
    draw();
    const row = screen.getByTestId('rc-entry');

    // Sketch 122 Q2/Q3 (the founder, 2026-09-25, round 5): a hand-off only
    // opens the page where the work is done. Nothing is written here — "Order
    // it" is the honest two-step, drafted by hand in Orders.
    fireEvent.click(within(row).getByText('Draft the PO →'));
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(
        expect.stringContaining('/orders?rec=stockout_imminent'),
      ),
    );
    expect(setDisposition).not.toHaveBeenCalled();
    expect(within(row).getByTestId('rc-handoff')).toHaveTextContent(
      'Opens Orders to draft it by hand — nothing is recorded here, and the order is sealed there with the hold.',
    );

    fireEvent.click(within(row).getByText('Snooze'));
    fireEvent.click(
      within(within(row).getByRole('group', { name: 'Snooze it for you' })).getByText(
        'Until next week',
      ),
    );
    expect(setDisposition).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'snoozed', snoozeFor: 'me' }),
      expect.any(String),
      true,
      // the ITEM's key (ADR 0191) — for a rule naming nothing, its bare key
      'stockout_imminent',
    );

    fireEvent.click(within(row).getByText('Pin'));
    // …and a pin is undo-after (ADR 0112 F10, amended by sketch 122 Q2): the
    // write carries the patch that takes it back.
    expect(setDisposition).toHaveBeenCalledWith(
      expect.anything(),
      { pinned: true },
      expect.any(String),
      false,
      undefined,
      { pinned: false },
    );

    // the seal is rationed to one act: ruling the entry off, inside the working
    // (which is closed — and aria-hidden — until asked for)
    expect(screen.queryByRole('button', { name: 'Hold to rule off' })).not.toBeInTheDocument();
    fireEvent.click(within(row).getByText('Details'));
    expect(within(row).getByRole('button', { name: 'Hold to rule off' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Hold to dismiss/ })).not.toBeInTheDocument();
  });

  it('[superseded 2026-09-25, sketch 122 Q2] a hand-off writes nothing, so there is no "acted" write to wait for', async () => {
    // Until 2026-09-25 this test proved the page did not leave when the
    // "acted" write failed. The founder's round-5 answer removed the write:
    // "A hand-off that only opens another page records nothing." The page
    // now navigates at once and never posts.
    mockData.current = { ...base, entries: [entry()] };
    draw();
    fireEvent.click(within(screen.getByTestId('rc-entry')).getByText('Draft the PO →'));
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    expect(setDisposition).not.toHaveBeenCalled();
  });

  it('renders the acted-agent control disabled with its reason, and the post as a live control', () => {
    mockData.current = { ...base, entries: [entry()] };
    draw();
    fireEvent.click(within(screen.getByTestId('rc-entry')).getByText('Details'));

    const house = screen.getByRole('button', { name: 'Let Mudavym do it' });
    expect(house).toBeDisabled();
    expect(screen.getByText(/nothing in the gateway can carry out a recommendation/i)).toBeInTheDocument();

    // The post (sketch 120 item 2) reads the house's stored preference and
    // opens two real sheets — it is no longer a disabled placeholder. This
    // house has never set one, so the rail must say so honestly rather than
    // inventing "Not armed, 07:00" from the gateway's unset-row defaults.
    openMore('Letters');
    expect(screen.getByText('Not yet set for this house')).toBeInTheDocument();
    const housePost = screen.getByRole('button', { name: "The house's post" });
    const yourCopy = screen.getByRole('button', { name: 'Your copy' });
    expect(housePost).toBeEnabled();
    expect(yourCopy).toBeEnabled();
    // Carried from main (review D5): the page reads no deployment state, so no
    // text on it may assert one.
    expect(
      screen.queryByText(/no scheduler|nothing sends it|switched off|DIGEST_SEND_ENABLED/),
    ).not.toBeInTheDocument();
  });

  it('moves and acts from the keyboard', () => {
    mockData.current = { ...base, entries: [entry()] };
    draw();
    fireEvent.keyDown(window, { key: 'j' });
    fireEvent.keyDown(window, { key: 'p' });
    expect(setDisposition).toHaveBeenCalledWith(
      expect.objectContaining({ ruleKey: 'stockout_imminent' }),
      { pinned: true },
      expect.any(String),
      false,
      undefined,
      { pinned: false },
    );
    expect(screen.queryByRole('button', { name: 'Hold to rule off' })).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'e' });
    expect(screen.getByRole('button', { name: 'Hold to rule off' })).toBeInTheDocument();
  });

  it('the d key opens the dismissal sheet — it never dismisses on its own', () => {
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    fireEvent.keyDown(window, { key: 'j' });
    fireEvent.keyDown(window, { key: 'd' });
    // A dismissal now carries a scope; a keystroke cannot choose one.
    expect(dismissFn).not.toHaveBeenCalled();
    expect(screen.getByRole('group', { name: 'Dismiss this entry' })).toBeInTheDocument();
  });

  it('bulk-dismisses a selection with the dry die, no seal', () => {
    mockData.current = { ...base, entries: [entry(), entry({ ruleKey: 'dead_stock_capital' })] };
    draw();
    fireEvent.click(within(screen.getAllByTestId('rc-entry')[0]).getByText('Select'));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Dismiss them — whole rules'));
    // The bar asks the reason — a labelled signal, never a stamped one.
    expect(bulk).not.toHaveBeenCalled();
    const why = screen.getByRole('group', { name: 'Why dismiss them' });
    fireEvent.click(within(why).getByText('I disagree'));
    expect(bulk).toHaveBeenCalledWith(
      [expect.objectContaining({ ruleKey: 'stockout_imminent' })],
      expect.objectContaining({ status: 'dismissed', reason: 'disagree' }),
      expect.stringContaining('1'),
    );
  });

  it('opens the entry an ?insight= link asks for, and admits when it cannot', () => {
    mockData.current = { ...base, entries: [entry(), entry({ ruleKey: 'staff_spread', category: 'staff' })] };
    const { unmount } = draw('/recommendations?insight=staff_spread');
    // exactly one working is open, and it belongs to the linked entry: a
    // collapsed panel is aria-hidden, so *ByRole cannot see into it.
    const seals = screen.getAllByRole('button', { name: 'Hold to rule off' });
    expect(seals).toHaveLength(1);
    expect(seals[0].closest('article')).toHaveAttribute('id', 'rc-entry-staff_spread');
    unmount();

    // a link to something that is not standing says so instead of landing mute
    mockData.current = { ...base, entries: [entry()] };
    draw('/recommendations?insight=gone_rule');
    expect(screen.getByText(/which is not standing/)).toBeInTheDocument();
  });

  it('keeps every leaf, and a snoozed entry says when it wakes', () => {
    const wakes = new Date(Date.now() + 3 * 86_400_000).toISOString();
    mockData.current = {
      ...base,
      leaf: 'snoozed',
      entries: [entry({ status: 'snoozed', snoozeUntil: wakes, updatedAt: new Date().toISOString() })],
    };
    draw();
    for (const label of ['To do', 'Snoozed', 'Dismissed', 'Done', 'History'])
      expect(screen.getByRole('button', { name: new RegExp(`^${label}`) })).toBeInTheDocument();
    const row = screen.getByTestId('rc-entry');
    expect(within(row).getByText('Wakes')).toBeInTheDocument();
    expect(within(row).getByText('wakes in 3 days')).toBeInTheDocument();
    // a snoozed entry is not acted on from here — it is put back on the list
    expect(within(row).getByText('Put it back')).toBeInTheDocument();
    expect(within(row).queryByText(/Draft the PO/)).not.toBeInTheDocument();
  });
});

describe('RecommendationsNext — one glance: what to do first, and what it is worth', () => {
  const two = () => ({
    ...base,
    counts: { ...base.counts, active: 2 },
    entries: [
      entry({
        ruleKey: 'dead_stock_capital',
        urgency: 'this_month',
        score: 9,
        observation: '₺148,200 is locked in inventory for 9 wines that haven\'t sold in 60+ days (oldest: Barolo 2016, 214 days).',
        recommendation: 'Create a promo.',
      }),
      weekdayEntry(),
    ],
  });

  it('arrives closed: the most urgent entry shows its finding and its one action, the rest are one line', () => {
    mockData.current = two();
    drawClosed();
    const [lead, other] = screen.getAllByTestId('rc-entry');
    expect(within(lead).getByText('Do this first')).toBeInTheDocument();
    expect(within(lead).getByText(/came in 40% lower/)).toBeInTheDocument();
    expect(lead.querySelectorAll('.rc-act')).toHaveLength(1);
    expect(within(lead).getAllByRole('button')).toHaveLength(2); // the row, and its action
    expect(within(other).queryByText('Do this first')).toBeNull();
    expect(within(other).getAllByRole('button')).toHaveLength(1);
    expect(within(other).queryByText(/locked in inventory/)).toBeNull();
    expect(screen.getByText('2 to do · 1 tonight')).toBeInTheDocument();
  });

  it('puts what is due tonight first inside its act, whatever register it files under', () => {
    mockData.current = {
      ...base,
      entries: [
        entry({ ruleKey: 'margin_advice_blind', category: 'pricing', urgency: 'this_month' }),
        entry({ ruleKey: 'stockout_imminent', category: 'inventory', urgency: 'now' }),
      ],
    };
    drawClosed();
    expect(screen.getAllByTestId('rc-entry').map((r) => r.id)[0]).toBe('rc-entry-stockout_imminent');
  });

  it('prints each figure as the rule states it, and never adds them up', () => {
    mockData.current = two();
    drawClosed();
    const [lead, other] = screen.getAllByTestId('rc-entry');
    expect(within(lead).getByTestId('rc-worth')).toHaveTextContent('40% lower than a usual Wednesday');
    expect(within(other).getByTestId('rc-worth')).toHaveTextContent('₺148,200 tied up in idle stock');
    expect(screen.getAllByTestId('rc-worth')).toHaveLength(2);
  });

  it('shows no figure for a rule that states none, and says so once open', () => {
    mockData.current = { ...base, entries: [entry({ ruleKey: 'brand_new_rule' })] };
    drawClosed();
    expect(screen.queryByTestId('rc-worth')).toBeNull();
    openRows();
    expect(screen.getByText('The rule gives no figure')).toBeInTheDocument();
  });

  it('a row opens to its evidence and closes again', () => {
    mockData.current = two();
    drawClosed();
    const other = screen.getAllByTestId('rc-entry')[1];
    fireEvent.click(within(other).getByTestId('rc-toggle'));
    expect(within(other).getByText(/locked in inventory/)).toBeInTheDocument();
    expect(within(other).getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
    fireEvent.click(within(other).getByTestId('rc-toggle'));
    expect(within(other).getByTestId('rc-toggle')).toHaveAttribute('aria-expanded', 'false');
  });

  it('says on the page, not behind an explanation, what could not be read', () => {
    mockData.current = {
      ...two(),
      sourcesUnread: ['pour history'],
      suppressionsReadable: false,
      suppressed: null,
      personalSnoozesReadable: false,
    };
    drawClosed();
    expect(screen.getByTestId('rc-sources-unread')).toHaveTextContent('Not read: pour history.');
    for (const id of ['rc-sources-unread', 'rc-suppressed', 'rc-hidden-for-you'])
      expect(screen.getByTestId(id).closest('.mdv-why')).toBeNull();
  });

  it('never calls the list empty of work when a source went unread', () => {
    mockData.current = { ...base, entries: [], sourcesUnread: ['pour history'] };
    drawClosed();
    expect(screen.queryByText('Nothing to do')).toBeNull();
    expect(screen.getByText('Nothing found in what was read')).toBeInTheDocument();
  });

  it('a key pressed in a sheet does not act on the row behind it', () => {
    mockData.current = two();
    drawClosed();
    const sheet = openMore('Goals');
    fireEvent.keyDown(sheet, { key: 's' });
    fireEvent.keyDown(sheet, { key: 'p' });
    expect(setDisposition).not.toHaveBeenCalled();
  });

  it('a chosen day keeps narrowing the list after the calendar closes, and the page can clear it', () => {
    mockData.current = {
      ...base,
      entries: [entry({ firstSeenAt: `${TILL_DAY}T09:00:00.000Z` }), weekdayEntry()],
    };
    draw();
    openMore('Days');
    fireEvent.click(
      screen
        .getAllByTestId('mdv-ds-day')
        .find((d) => (d.getAttribute('aria-label') ?? '').includes('1 first fired'))!,
    );
    const chip = screen.getByTestId('rc-day-chip');
    expect(chip).toHaveTextContent('1 of 2');
    fireEvent.click(within(chip).getByText('Show every day'));
    expect(screen.getAllByTestId('rc-entry')).toHaveLength(2);
  });
});

describe('dismissal — the standing instruction, asked for and said back', () => {
  const openSheet = () => {
    const row = screen.getByTestId('rc-entry');
    fireEvent.click(within(row).getByText('Dismiss'));
    return row;
  };

  it('asks all three scopes, and starts on the exact finding', () => {
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    const row = openSheet();

    const exact = within(row).getByRole('radio', {
      name: /This exact finding — Wed 2 Sep/,
    });
    const everyWed = within(row).getByRole('radio', { name: /Every Wednesday, for this rule/ });
    const whole = within(row).getByRole('radio', {
      name: /This rule entirely, for this restaurant/,
    });
    expect(exact).toBeChecked();
    expect(everyWed).not.toBeChecked();
    expect(whole).not.toBeChecked();
  });

  it('posts the gateway key for the scope chosen — never one it built itself', () => {
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    const row = openSheet();

    fireEvent.click(within(row).getByText('I disagree'));
    fireEvent.click(within(row).getByRole('radio', { name: /Every Wednesday/ }));
    fireEvent.click(within(row).getByText('Dismiss it'));

    expect(dismissFn).toHaveBeenCalledWith(
      expect.objectContaining({ ruleKey: 'sales_below_weekday_baseline' }),
      expect.objectContaining({
        reason: 'disagree',
        scope: 'subject',
        key: 'sales_below_weekday_baseline#wednesday#*',
        excludeDate: null,
      }),
    );
  });

  it('will not dismiss without a reason, and says why the button is dark', () => {
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    const row = openSheet();
    expect(within(row).getByRole('button', { name: 'Dismiss it' })).toBeDisabled();
    expect(within(row).getByText(/Pick a reason first/)).toBeInTheDocument();
    fireEvent.click(within(row).getByText('Dismiss it'));
    expect(dismissFn).not.toHaveBeenCalled();
  });

  it('states what will never be shown, before the manager commits', () => {
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    const row = openSheet();
    expect(
      within(row).getByText(/this one finding about Wednesday on Wed 2 Sep/),
    ).toBeInTheDocument();
    expect(within(row).getByText(/Undo it from History/)).toBeInTheDocument();

    fireEvent.click(within(row).getByRole('radio', { name: /This rule entirely/ }));
    expect(
      within(row).getByText(/anything the rule sales_below_weekday_baseline finds/),
    ).toBeInTheDocument();
  });

  it('offers no narrower silence than the rule can support, and discloses it', () => {
    // `stockout_imminent` names no weekday and no date: all three gateway keys
    // are the bare rule key, so there is exactly one honest choice.
    mockData.current = { ...base, entries: [entry()] };
    draw();
    const row = openSheet();
    const only = within(row).getAllByRole('radio');
    expect(only).toHaveLength(1);
    // …and it is NAMED as what it is. Calling a total silence "this exact
    // finding" because it happens to be the narrowest key available would
    // promise something the store cannot keep.
    expect(only[0]).toHaveAccessibleName(/This rule entirely/);
    expect(
      within(row).getByText(/no narrower silence to offer/),
    ).toBeInTheDocument();
    expect(
      within(row).getByText(/anything the rule stockout_imminent finds/),
    ).toBeInTheDocument();
  });

  it('names the subject scope as the narrowest when the rule has no period', () => {
    const ruleKey = 'staff_spread';
    mockData.current = {
      ...base,
      entries: [
        entry({
          ruleKey,
          category: 'staff',
          subject: 'Ada',
          periodKey: null,
          suppression: {
            key: `${ruleKey}#ada#*`,
            scope: 'subject',
            keys: {
              insight: `${ruleKey}#ada#*`,
              subject: `${ruleKey}#ada#*`,
              rule: ruleKey,
            },
          },
        }),
      ],
    };
    draw();
    const row = openSheet();
    const radios = within(row).getAllByRole('radio');
    expect(radios).toHaveLength(2);
    expect(radios[0]).toHaveAccessibleName(/Every Ada, for this rule/);
    expect(radios[0]).toBeChecked();
    expect(radios[1]).toHaveAccessibleName(/This rule entirely/);
  });

  it('offers the day exclusion separately, and carries it on the choice', () => {
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    const row = openSheet();
    const box = within(row).getByRole('checkbox', {
      name: /Also exclude Wed 2 Sep from the analysis/,
    });
    expect(box).toBeEnabled();
    fireEvent.click(box);
    fireEvent.click(within(row).getByText('Not relevant'));
    fireEvent.click(within(row).getByText('Dismiss it'));
    expect(dismissFn).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ excludeDate: '2026-09-02' }),
    );
  });

  it('refuses the exclusion when the store cannot be read, and says why', () => {
    mockData.current = {
      ...base,
      entries: [weekdayEntry()],
      exclusions: {
        items: [],
        readable: false,
        problem: "Could not find the table 'public.analytics_day_exclusions'",
      },
    };
    draw();
    const row = openSheet();
    expect(
      within(row).getByRole('checkbox', { name: /Also exclude/ }),
    ).toBeDisabled();
    expect(
      within(row).getByText(/The exclusion store could not be read/),
    ).toBeInTheDocument();
  });

  it('offers nothing to exclude when the entry names no day', () => {
    mockData.current = { ...base, entries: [entry()] };
    draw();
    const row = openSheet();
    expect(within(row).getByRole('checkbox', { name: /Also exclude/ })).toBeDisabled();
    expect(within(row).getByText(/names no single day/)).toBeInTheDocument();
  });

  it('a dismissed entry says what is silenced and how to bring it back', () => {
    mockData.current = {
      ...base,
      leaf: 'dismissed',
      entries: [
        weekdayEntry({
          ruleKey: 'sales_below_weekday_baseline#wednesday#d:2026-09-02',
          status: 'dismissed',
        }),
      ],
    };
    draw();
    const said = screen.getByTestId('rc-silenced');
    expect(said).toHaveTextContent(/this one finding about wednesday on Wed 2 Sep/i);
    expect(said).toHaveTextContent(/The rule still reads every other day/);
    expect(screen.getByText('Put it back')).toBeInTheDocument();
  });

  it('counts what a dismissal withheld, so the denominator still adds up', () => {
    mockData.current = { ...base, entries: [weekdayEntry()], suppressed: 2 };
    draw();
    expect(screen.getByTestId('rc-suppressed')).toHaveTextContent(
      /2 entries were withheld because you dismissed them/,
    );
  });

  it('admits when the dismissal store could not be read at all', () => {
    mockData.current = {
      ...base,
      entries: [weekdayEntry()],
      suppressed: null,
      suppressionsReadable: false,
    };
    draw();
    // The dangerous failure is the silent one: a page that looks clean while
    // the dismissals never reached the engine.
    expect(screen.getByTestId('rc-suppressed')).toHaveTextContent(
      /may be standing below/,
    );
  });

  it('lists the days ruled out of the analysis, and can count one again', () => {
    mockData.current = {
      ...base,
      entries: [weekdayEntry()],
      exclusions: {
        items: [{ businessDate: '2026-09-02', reason: 'closed for the holiday', createdAt: null }],
        readable: true,
        problem: null,
      },
    };
    draw();
    openMore('Days');
    expect(screen.getByText('Wed 2 Sep')).toBeInTheDocument();
    expect(screen.getByText('closed for the holiday')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Count it again'));
    expect(includeDay).toHaveBeenCalledWith('2026-09-02');
  });
});

/**
 * Fourth pass, 2026-09-03 — the two forward doors.
 *
 * The founder asked for "couple buttons — that will let them set the
 * recommendations as goals, or have them see this changes in reports". These
 * pin what the buttons actually do, and — the load-bearing half — what they
 * refuse to do: a rule with no measurable metric and a rule with no cutting
 * both render DARK with the reason, rather than sending a manager to the
 * wrong figure or the wrong drawing.
 */
describe('RecommendationsNext — the two forward doors', () => {
  it('classifies the controls into carrying out and filing', () => {
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    const row = screen.getAllByTestId('rc-entry')[0];
    const file = within(row).getByRole('group', { name: 'Set it aside' });
    expect(within(row).getByText('Mark as briefed')).toBeInTheDocument();
    expect(within(file).queryByText('Mark as briefed')).toBeNull();
    for (const name of ['Snooze', 'Dismiss', 'Pin', 'Select'])
      expect(within(file).getByRole('button', { name })).toBeInTheDocument();
    expect(
      within(within(row).getByRole('group', { name: 'Follow it' })).getByText('Make this a goal'),
    ).toBeInTheDocument();
  });

  it('opens a goal sheet with the metric, direction and period derived from the rule', () => {
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    fireEvent.click(screen.getByText('Make this a goal'));
    expect(loadGoals).toHaveBeenCalled();
    // wine revenue, at least, over the week the "now" urgency implies
    expect(screen.getByText('Wine revenue')).toBeInTheDocument();
    expect(screen.getByLabelText("The goal's period")).toBeInTheDocument();
    const week = screen.getByRole('radio', { name: 'This week' }) as HTMLInputElement;
    expect(week.checked).toBe(true);
    // and it says why THIS metric, rather than leaving the mapping unexplained
    expect(screen.getByText(/same weekday.s baseline/)).toBeInTheDocument();
  });

  it('will not invent the target, and refuses to write without one', () => {
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    fireEvent.click(screen.getByText('Make this a goal'));
    const target = screen.getByLabelText('Target in $') as HTMLInputElement;
    expect(target.value).toBe('');
    expect(screen.getByText(/will not invent the number/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set the goal' })).toBeDisabled();
    fireEvent.change(target, { target: { value: '0' } });
    expect(screen.getByRole('button', { name: 'Set the goal' })).toBeDisabled();
  });

  it('writes the goal with everything the gateway needs, and nothing it did not ask for', async () => {
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    fireEvent.click(screen.getByText('Make this a goal'));
    fireEvent.change(screen.getByLabelText('Target in $'), { target: { value: '2500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set the goal' }));
    await waitFor(() => expect(createGoal).toHaveBeenCalled());
    const sent = createGoal.mock.calls[0][0];
    expect(sent).toMatchObject({
      metricKey: 'wine_revenue',
      targetValue: 2500,
      direction: 'at_least',
      period: 'week',
    });
    expect(sent.name).toBe('Wednesday wine revenue, after a soft Wednesday');
    expect(sent.deadline).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // an actor id is never sent from the client — the JWT is the only witness
    expect(sent).not.toHaveProperty('createdBy');
  });

  it('stores a rate as a fraction — 60% typed is 0.6 written', async () => {
    mockData.current = {
      ...base,
      entries: [entry({ ruleKey: 'pairing_promotion', category: 'basket', urgency: 'this_week' })],
    };
    draw();
    fireEvent.click(screen.getByText('Make this a goal'));
    fireEvent.change(screen.getByLabelText('Target in %'), { target: { value: '60' } });
    expect(screen.getByText(/Stored as 0\.6/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Set the goal' }));
    await waitFor(() => expect(createGoal).toHaveBeenCalled());
    expect(createGoal.mock.calls[0][0].targetValue).toBe(0.6);
  });

  it("shows the gateway's own refusal rather than a generic failure", async () => {
    createGoal.mockResolvedValueOnce({
      ok: false,
      message: 'targetValue must be > 0',
      expired: false,
    });
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    fireEvent.click(screen.getByText('Make this a goal'));
    fireEvent.change(screen.getByLabelText('Target in $'), { target: { value: '2500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set the goal' }));
    expect(await screen.findByTestId('rc-goal-refusal')).toHaveTextContent(
      'targetValue must be > 0',
    );
    // and the sheet stays open, so the mistake is fixable
    expect(screen.getByLabelText('Target in $')).toBeInTheDocument();
  });

  it('warns when a live goal already exists on the same figure, and says what that match is', () => {
    mockData.current = {
      ...base,
      entries: [weekdayEntry()],
      goals: [
        {
          id: 'g0',
          name: 'September wine push',
          metricKey: 'wine_revenue',
          targetValue: 4000,
          currentValue: 1200,
          deadline: '2026-09-30',
          status: 'active',
        },
      ],
    };
    draw();
    fireEvent.click(screen.getByText('Make this a goal'));
    const dup = screen.getByTestId('rc-goal-duplicate');
    expect(dup).toHaveTextContent('September wine push');
    // it never claims provenance it cannot read
    expect(dup).toHaveTextContent(/match on the figure, not on this entry/);
  });

  it('an unreadable goal list is said out loud, not treated as "no goals"', () => {
    mockData.current = { ...base, entries: [weekdayEntry()], goals: null };
    draw();
    fireEvent.click(screen.getByText('Make this a goal'));
    expect(screen.getByText(/goals could not be read/)).toBeInTheDocument();
    expect(screen.queryByTestId('rc-goal-duplicate')).not.toBeInTheDocument();
  });

  it('renders the goal button DARK, with the reason, for a rule no metric can measure', () => {
    mockData.current = { ...base, entries: [entry()] }; // stockout_imminent
    draw();
    const dark = screen.getByTestId('rc-goal-dark');
    expect(dark).toBeDisabled();
    expect(dark).toHaveAttribute('title', expect.stringContaining('availability event'));
    expect(screen.getByText(/availability event/)).toBeInTheDocument();
  });

  it('refuses to make a second goal out of an entry that is already about a goal', () => {
    mockData.current = {
      ...base,
      entries: [
        entry({ ruleKey: 'goal_behind_abc', category: 'goals', urgency: 'this_week' }),
      ],
    };
    draw();
    expect(screen.getByTestId('rc-goal-dark')).toBeDisabled();
    expect(screen.getByText(/double-count the same target/)).toBeInTheDocument();
  });

  it('sends "see it in reports" to the cutting whose register answers the rule', () => {
    mockData.current = { ...base, entries: [entry()] }; // stockout_imminent → restock
    draw();
    fireEvent.click(screen.getByText('See it in reports'));
    expect(navigate).toHaveBeenCalledWith(
      '/reports?cutting=restock&rec=stockout_imminent&from=recommendations',
    );
    // and it names the cutting, its basis, and what will actually happen
    expect(screen.getByText(/What to buy back/)).toBeInTheDocument();
    expect(screen.getByText(/the same register this rule read/)).toBeInTheDocument();
    expect(screen.getByText(/Add a cutting/)).toBeInTheDocument();
  });

  it('renders the reports button DARK, with the reason, where no cutting answers the rule', () => {
    mockData.current = {
      ...base,
      entries: [
        entry({ ruleKey: 'vendor_concentration', category: 'risk', urgency: 'this_month' }),
      ],
    };
    draw();
    const dark = screen.getByTestId('rc-cutting-dark');
    expect(dark).toBeDisabled();
    expect(screen.getByText(/No cutting answers this one/)).toBeInTheDocument();
    fireEvent.click(dark);
    expect(navigate).not.toHaveBeenCalled();
  });
});


/**
 * THE REWORK, 2026-09-03 — the docket, and the day strip as a ribbon.
 *
 * The founder: *"we need everything in a categorized classified section in
 * order for people to understand what to do as action"* and *"a calendar strip
 * that we can select and see that is highly advanced and elegant looking"*.
 *
 * What these pin is the part a screenshot cannot show:
 *  - the docket's sections are ACTS, and a one-entry section still carries its
 *    count and its money line;
 *  - the money line is WITHHELD IN WORDS, never totalled and never zero;
 *  - the ribbon hatches a day with no record and refuses to hatch anything at
 *    all when the till window could not be read;
 *  - selecting a day narrows the docket, and clearing it restores the book;
 *  - an entry no day can hold is SAID, not silently dropped;
 *  - a goal that names this rule makes the entry say it is being watched — and
 *    a goal set by hand does not.
 */
describe('RecommendationsNext — the docket', () => {
  it('carries a count on every section, and never a total of its money', () => {
    mockData.current = { ...base, entries: [entry()] };
    draw();
    const sections = screen.getAllByTestId('rc-act-section');
    expect(sections).toHaveLength(1);
    expect(within(sections[0]).getByText('1')).toBeInTheDocument();
    // no head states a sum: why not is said once, under the list
    expect(sections[0].querySelector('.rc-section-head')).toHaveTextContent(/^Order it1$/);
    expect(screen.getByTestId('rc-money-why')).toBeInTheDocument();
    expect(within(sections[0]).queryByText('$0')).not.toBeInTheDocument();
  });

  it('says once, under the list, why no section can be totalled', () => {
    mockData.current = { ...base, entries: [entry()] };
    draw();
    expect(screen.getByTestId('rc-money-why')).toHaveTextContent(
      /engine states each entry’s money inside its sentence, not as a field/,
    );
  });

  it('draws the founder’s fifth heading dark, with the reason, rather than leaving it out', () => {
    mockData.current = { ...base, entries: [entry()] };
    draw();
    const sheet = openMore('Change a rule');
    const dark = within(sheet).getByTestId('rc-change-a-rule');
    expect(within(dark).getByText(/^Not built/)).toBeInTheDocument();
    expect(within(dark).getByRole('button', { name: /Retune the rule/ })).toBeDisabled();
    expect(within(dark).getByText(/thresholds are constants/)).toBeInTheDocument();
  });

  it('files an unrecognised rule as unfiled rather than guessing a heading for it', () => {
    mockData.current = {
      ...base,
      entries: [entry({ ruleKey: 'brand_new_rule', category: 'sales' })],
    };
    draw();
    expect(screen.getByRole('heading', { name: 'Not yet filed' })).toBeInTheDocument();
  });

  it('states, in the working, why an entry is filed where it is', () => {
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    fireEvent.click(screen.getByText('Details'));
    expect(screen.getByTestId('rc-filing-why')).toHaveTextContent(/brief the floor/);
    // the act and the hand disagree here, and the page says so rather than
    // quietly filing by the hand
    expect(screen.getByTestId('rc-filing-why')).toHaveTextContent(/hand is Reports/);
  });
});

describe('RecommendationsNext — the ribbon', () => {
  const fired = (over = {}) =>
    entry({ ruleKey: 'stockout_imminent', firstSeenAt: `${TILL_DAY}T09:00:00.000Z`, ...over });

  it('hatches a day the till window holds no record for, and never draws it as a zero', () => {
    mockData.current = { ...base, entries: [fired()] };
    draw();
    openMore('Days');
    const blank = screen.getAllByTestId('mdv-ds-day').find((d) =>
      (d.getAttribute('aria-label') ?? '').includes('no record at all'),
    );
    expect(blank).toBeTruthy();
    expect(blank).toHaveAttribute('data-records', 'none');
    expect(blank?.textContent).not.toContain('0');
    expect(screen.getByTestId('rc-records-note')).toHaveTextContent(
      /never drawn as a bar of zero/,
    );
  });

  it('claims nothing about any day when the till window could not be read', () => {
    mockData.current = {
      ...base,
      entries: [fired()],
      pos: null,
      posProblem: 'Failed to load POS revenue',
    };
    draw();
    openMore('Days');
    expect(screen.getByTestId('rc-records-note')).toHaveTextContent(
      /could not be read \(Failed to load POS revenue\)/,
    );
    expect(
      screen.getAllByTestId('mdv-ds-day').filter((d) => d.getAttribute('data-records') === 'none'),
    ).toHaveLength(0);
  });

  it('says a house with no till is not a house with no trade', () => {
    mockData.current = {
      ...base,
      entries: [fired()],
      pos: { connected: false, from: TILL_FROM, to: TODAY, byDay: {} },
    };
    draw();
    openMore('Days');
    expect(screen.getByTestId('rc-records-note')).toHaveTextContent(
      /an absence of a POS is not an absence of trade/,
    );
  });

  it('narrows the docket to the entries that touch the selected day, and restores it', () => {
    mockData.current = {
      ...base,
      entries: [fired(), entry({ ruleKey: 'staff_spread', category: 'staff' })],
    };
    draw();
    openMore('Days');
    expect(screen.getAllByTestId('rc-entry')).toHaveLength(2);

    const day = screen
      .getAllByTestId('mdv-ds-day')
      .find((d) => (d.getAttribute('aria-label') ?? '').includes('1 first fired'))!;
    fireEvent.click(day);
    expect(screen.getAllByTestId('rc-entry')).toHaveLength(1);
    expect(screen.getByTestId('rc-dayhead')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show the whole list' }));
    expect(screen.getAllByTestId('rc-entry')).toHaveLength(2);
  });

  it('clears the selection on Escape, and moves the day with the arrow keys', () => {
    mockData.current = { ...base, entries: [fired()] };
    draw();
    openMore('Days');
    const days = screen.getAllByTestId('mdv-ds-day');
    fireEvent.click(days[3]);
    expect(screen.getByTestId('rc-dayhead')).toBeInTheDocument();

    fireEvent.keyDown(days[3], { key: 'ArrowRight' });
    expect(days[4]).toHaveFocus();

    fireEvent.keyDown(days[4], { key: 'Escape' });
    expect(screen.queryByTestId('rc-dayhead')).not.toBeInTheDocument();
  });

  it('selects the focused day on Enter and on Space, and toggles it off again', () => {
    // The strip used to rely on the button's native activation for this, so
    // "Enter selects" was true only by inheritance and Space scrolled the page
    // underneath. Both keys are handled in the strip's own onKeyDown now.
    mockData.current = { ...base, entries: [fired()] };
    draw();
    openMore('Days');
    const days = screen.getAllByTestId('mdv-ds-day');
    // The roving focus starts on today; one ArrowLeft moves it without
    // selecting anything, so what Enter acts on is unambiguous. (The page
    // renders a second strip below the ribbon, so index into the ribbon's own
    // cells by their `data-idx`, never by position in the query.)
    const todayIdx = days.findIndex((d) => d.getAttribute('data-today') === 'true');
    expect(todayIdx).toBeGreaterThan(0);
    const today = days[todayIdx];
    const yesterday = days[todayIdx - 1];
    fireEvent.keyDown(today, { key: 'ArrowLeft' });
    expect(yesterday).toHaveFocus();

    fireEvent.keyDown(yesterday, { key: 'Enter' });
    expect(screen.getByTestId('rc-dayhead')).toBeInTheDocument();
    expect(yesterday).toHaveAttribute('aria-pressed', 'true');
    expect(today).toHaveAttribute('aria-pressed', 'false');

    fireEvent.keyDown(yesterday, { key: 'Enter' });
    expect(screen.queryByTestId('rc-dayhead')).not.toBeInTheDocument();

    const space = createEvent.keyDown(yesterday, { key: ' ' });
    fireEvent(yesterday, space);
    expect(space.defaultPrevented).toBe(true); // or the page scrolls under it
    expect(yesterday).toHaveAttribute('aria-pressed', 'true');
  });

  it('states its two limits whether or not they bite today', () => {
    // A cap that only announces itself once it has already distorted the
    // picture is not a disclosure.
    mockData.current = { ...base, entries: [fired()] };
    draw();
    openMore('Days');
    const limits = screen.getByTestId('rc-ribbon-limits');
    expect(limits).toHaveTextContent(/at most forty rule keys/);
    expect(limits).toHaveTextContent(/no vendor cutoff exists/);
    // and nothing is undated in this fixture, so the OTHER line is absent
    expect(screen.queryByTestId('rc-undated')).not.toBeInTheDocument();
  });

  it('says how many entries no day can hold, rather than dropping them', () => {
    mockData.current = { ...base, entries: [entry({ firstSeenAt: null })] };
    draw();
    openMore('Days');
    expect(screen.getByTestId('rc-undated')).toHaveTextContent(
      /no first-fired date/,
    );
    expect(screen.getByTestId('rc-undated')).toHaveTextContent(/at most forty rule keys/);
  });

  it('an entry with no first-fired date is not drawn on today', () => {
    mockData.current = { ...base, entries: [entry({ firstSeenAt: null })] };
    draw();
    openMore('Days');
    const today = screen
      .getAllByTestId('mdv-ds-day')
      .find((d) => d.getAttribute('data-today') === 'true')!;
    expect(today.getAttribute('aria-label')).toContain('0 first fired');
  });

  it('strikes a day out of the analysis only after a reason is picked', () => {
    mockData.current = { ...base, entries: [fired()] };
    draw();
    openMore('Days');
    const day = screen
      .getAllByTestId('mdv-ds-day')
      .find((d) => (d.getAttribute('aria-label') ?? '').includes('1 first fired'))!;
    fireEvent.click(day);
    fireEvent.click(screen.getByRole('button', { name: /Rule this day out of the analysis/ }));

    const strike = screen.getByRole('button', { name: 'Rule it out' });
    expect(strike).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Closed' }));
    fireEvent.click(strike);
    expect(ruleOutDay).toHaveBeenCalledWith(TILL_DAY, 'closed');
  });

  it('refuses to offer the strike at all when the exclusion store could not be read', () => {
    mockData.current = {
      ...base,
      entries: [fired()],
      exclusions: { items: [], readable: false, problem: 'relation missing' },
    };
    draw();
    openMore('Days');
    const day = screen
      .getAllByTestId('mdv-ds-day')
      .find((d) => (d.getAttribute('aria-label') ?? '').includes('1 first fired'))!;
    fireEvent.click(day);
    const panel = screen.getByTestId('rc-dayhead');
    expect(
      within(panel).queryByRole('button', { name: /Rule this day out of the analysis/ }),
    ).not.toBeInTheDocument();
    expect(within(panel).getByText(/could not be read \(relation missing\)/)).toBeInTheDocument();
  });

  it('marks a day the manager already ruled out, and offers it back', () => {
    mockData.current = {
      ...base,
      entries: [fired()],
      exclusions: {
        items: [{ businessDate: TILL_DAY, reason: 'closed', createdAt: null }],
        readable: true,
        problem: null,
      },
    };
    draw();
    openMore('Days');
    const day = screen
      .getAllByTestId('mdv-ds-day')
      .find((d) => d.getAttribute('data-struck') === 'true')!;
    expect(day.getAttribute('aria-label')).toContain('out of the analysis');
    fireEvent.click(day);
    // the strip's own control, not the rail's list of every excluded day
    fireEvent.click(
      within(screen.getByTestId('rc-dayhead')).getByRole('button', { name: 'Count it again' }),
    );
    expect(includeDay).toHaveBeenCalledWith(TILL_DAY);
  });
});

/**
 * OPS-04 (2026-10-07). Striking a day out of the analysis, and counting it
 * again, are an owner's or a manager's: a struck day leaves every sales
 * baseline, and the gateway refuses anyone else (`RolesGuard`). Staff still see
 * the strike and its reason; they are offered neither control. Each case runs
 * the SAME fixture as staff and as a manager, so the difference is the role.
 */
describe('ruling a day out is an owner’s or a manager’s (OPS-04)', () => {
  const fired = (over = {}) =>
    entry({ ruleKey: 'stockout_imminent', firstSeenAt: `${TILL_DAY}T09:00:00.000Z`, ...over });
  const struck = {
    items: [{ businessDate: TILL_DAY, reason: 'closed', createdAt: null }],
    readable: true,
    problem: null,
  };
  const asStaff = {
    role: 'staff',
    canActRuleWide: false,
    canSnoozeForEveryone: false,
    canRuleOutDays: false,
  };
  const asManager = {
    role: 'manager',
    canActRuleWide: true,
    canSnoozeForEveryone: true,
    canRuleOutDays: true,
  };
  const pick = (attr: string, value: string) =>
    screen.getAllByTestId('mdv-ds-day').find((d) => (d.getAttribute(attr) ?? '').includes(value))!;

  it('[REVERT-FAILS] staff: a struck day is drawn with its reason, and nothing offers to count it again', () => {
    mockData.current = { ...base, ...asStaff, entries: [fired()], exclusions: struck };
    draw();
    openMore('Days');
    const day = pick('data-struck', 'true');
    expect(day.getAttribute('aria-label')).toContain('ruled out (closed)');
    fireEvent.click(day);
    const head = screen.getByTestId('rc-dayhead');
    expect(within(head).getByText(/Out of the analysis/)).toBeInTheDocument();
    expect(within(head).getByTestId('rc-ruleout-withheld')).toHaveTextContent(
      'Only an owner or manager can count it again.',
    );
    // neither the strip's control nor the rail's list offers it
    expect(screen.queryByRole('button', { name: 'Count it again' })).not.toBeInTheDocument();
    expect(screen.getByText('closed')).toBeInTheDocument();
    expect(includeDay).not.toHaveBeenCalled();
  });

  it('manager, same fixture: the strip and the rail both offer to count it again', () => {
    mockData.current = { ...base, ...asManager, entries: [fired()], exclusions: struck };
    draw();
    openMore('Days');
    fireEvent.click(pick('data-struck', 'true'));
    expect(screen.getAllByRole('button', { name: 'Count it again' })).toHaveLength(2);
    expect(screen.queryByTestId('rc-ruleout-withheld')).not.toBeInTheDocument();
  });

  it('[REVERT-FAILS] staff: a past day is not offered the strike, and the strip says whose it is', () => {
    mockData.current = { ...base, ...asStaff, entries: [fired()] };
    draw();
    openMore('Days');
    fireEvent.click(pick('aria-label', '1 first fired'));
    const head = screen.getByTestId('rc-dayhead');
    expect(
      within(head).queryByRole('button', { name: /Rule this day out of the analysis/ }),
    ).not.toBeInTheDocument();
    expect(within(head).getByTestId('rc-ruleout-withheld')).toHaveTextContent(
      /Ruling a day out of the analysis is for an owner or manager/,
    );
    expect(ruleOutDay).not.toHaveBeenCalled();
  });

  it('manager, same fixture: a past day is offered the strike', () => {
    mockData.current = { ...base, ...asManager, entries: [fired()] };
    draw();
    openMore('Days');
    fireEvent.click(pick('aria-label', '1 first fired'));
    const head = screen.getByTestId('rc-dayhead');
    expect(
      within(head).getByRole('button', { name: /Rule this day out of the analysis/ }),
    ).toBeEnabled();
    expect(within(head).queryByTestId('rc-ruleout-withheld')).not.toBeInTheDocument();
  });

  it('[REVERT-FAILS] staff: the dismissal sheet offers no "Also exclude", says whose it is, and carries no date', () => {
    mockData.current = { ...base, ...asStaff, entries: [weekdayEntry()] };
    draw();
    const row = screen.getByTestId('rc-entry');
    fireEvent.click(within(row).getByText('Dismiss'));
    expect(within(row).queryByRole('checkbox', { name: /Also exclude/ })).not.toBeInTheDocument();
    expect(within(row).getByTestId('rc-exclude-withheld')).toHaveTextContent(
      /Ruling Wed 2 Sep out of the analysis is for an owner or manager/,
    );
    fireEvent.click(within(row).getByText('Not relevant'));
    fireEvent.click(within(row).getByText('Dismiss it'));
    expect(dismissFn).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ excludeDate: null }),
    );
  });

  it('manager, same fixture: the dismissal sheet offers "Also exclude" and carries the date', () => {
    mockData.current = { ...base, ...asManager, entries: [weekdayEntry()] };
    draw();
    const row = screen.getByTestId('rc-entry');
    fireEvent.click(within(row).getByText('Dismiss'));
    expect(within(row).queryByTestId('rc-exclude-withheld')).not.toBeInTheDocument();
    fireEvent.click(within(row).getByRole('checkbox', { name: /Also exclude Wed 2 Sep/ }));
    fireEvent.click(within(row).getByText('Not relevant'));
    fireEvent.click(within(row).getByText('Dismiss it'));
    expect(dismissFn).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ excludeDate: '2026-09-02' }),
    );
  });

  it('[REVERT-FAILS] a box ticked while the house role read manager carries no date once it no longer does', () => {
    // The house role can drop out under an open sheet (a house switch resets
    // activeRole to null until the new house's row is read). The page's
    // rule-wide reading falls back to the account role, so canActRuleWide
    // stays true and the sheet's own reset does not run; canRuleOutDays reads
    // activeRole alone and goes false. The tick must not ride out on the
    // dismissal: the gateway would refuse the strike.
    mockData.current = { ...base, ...asManager, entries: [weekdayEntry()] };
    const view = draw();
    const row = screen.getByTestId('rc-entry');
    fireEvent.click(within(row).getByText('Dismiss'));
    fireEvent.click(within(row).getByRole('checkbox', { name: /Also exclude Wed 2 Sep/ }));
    expect(within(row).getByRole('checkbox', { name: /Also exclude Wed 2 Sep/ })).toBeChecked();
    mockData.current = {
      ...base,
      ...asManager,
      canRuleOutDays: false,
      entries: mockData.current.entries,
    };
    view.rerender(
      <MemoryRouter initialEntries={['/recommendations']}>
        <RecommendationsNext />
      </MemoryRouter>,
    );
    const again = screen.getByTestId('rc-entry');
    expect(within(again).queryByRole('checkbox', { name: /Also exclude/ })).not.toBeInTheDocument();
    fireEvent.click(within(again).getByText('Not relevant'));
    fireEvent.click(within(again).getByText('Dismiss it'));
    expect(dismissFn).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ excludeDate: null }),
    );
  });
});

describe('RecommendationsNext — a goal remembers the entry it came from', () => {
  const watched = {
    id: 'g7',
    name: 'Hold purchasing spend',
    metricKey: 'purchase_spend',
    targetValue: 9000,
    currentValue: 4000,
    deadline: '2026-09-10',
    status: 'active',
    sourceRuleKey: 'spend_acceleration',
  };
  const spend = () =>
    entry({ ruleKey: 'spend_acceleration', category: 'purchasing', urgency: 'this_week' });

  it('says an entry is being watched, and names the goal and its deadline', () => {
    mockData.current = { ...base, entries: [spend()], goals: [watched] };
    draw();
    expect(screen.getByTestId('rc-watched-stamp')).toBeInTheDocument();
    expect(screen.getByTestId('rc-watched')).toHaveTextContent(/Hold purchasing spend/);
    expect(screen.getByTestId('rc-watched')).toHaveTextContent(/due Thu 10 Sep/);
  });

  it('does NOT call an entry watched because a hand-set goal shares its figure', () => {
    // `source_rule_key` null means "a person typed this". Matching on the
    // metric instead would tell an owner their own target is a watch on a rule
    // they never saw.
    mockData.current = {
      ...base,
      entries: [spend()],
      goals: [{ ...watched, sourceRuleKey: null }],
    };
    draw();
    expect(screen.queryByTestId('rc-watched')).not.toBeInTheDocument();
    expect(screen.queryByTestId('rc-watched-stamp')).not.toBeInTheDocument();
  });

  it('sends the rule key with the goal it writes', async () => {
    mockData.current = { ...base, entries: [spend()], goals: [] };
    draw();
    fireEvent.click(screen.getByText('Make this a goal'));
    fireEvent.change(screen.getByLabelText('Target in $'), { target: { value: '9000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set the goal' }));
    await waitFor(() => expect(createGoal).toHaveBeenCalled());
    expect(createGoal.mock.calls[0][0].sourceRuleKey).toBe('spend_acceleration');
  });

  it('warns about the exact duplicate, not just about the figure', () => {
    mockData.current = { ...base, entries: [spend()], goals: [watched] };
    draw();
    fireEvent.click(screen.getByText('Make this a goal'));
    expect(screen.getByTestId('rc-goal-watching')).toHaveTextContent(
      /already being watched/,
    );
    expect(screen.queryByTestId('rc-goal-duplicate')).not.toBeInTheDocument();
  });
});

/* ══════════════════════════════════════════════════════════════════════════
   The founder's four decisions of 2026-09-04.
   ══════════════════════════════════════════════════════════════════════════ */

describe('RecommendationsNext — Schedule it, and the day-book', () => {
  const gap = () =>
    entry({
      ruleKey: 'weekday_gap',
      category: 'sales',
      observation: 'Friday is reliably your strongest day; Tuesday the weakest.',
      urgency: 'this_week',
    });

  it('gives the calendar acts a heading of their own, out of Price it', () => {
    mockData.current = {
      ...base,
      entries: [gap(), entry({ ruleKey: 'weekly_demand_slide', category: 'sales' })],
    };
    draw();
    expect(screen.getByRole('heading', { name: 'Schedule it' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Price it' })).not.toBeInTheDocument();
    const section = screen.getByRole('heading', { name: 'Schedule it' }).closest('.rc-section')!;
    expect(within(section as HTMLElement).getAllByTestId('rc-entry')).toHaveLength(2);
  });

  it('carries a day-book control on every entry there, and on no other entry', () => {
    mockData.current = { ...base, entries: [gap(), entry({ ruleKey: 'stockout_imminent' })] };
    draw();
    expect(screen.getAllByRole('button', { name: 'Put it on the day-book' })).toHaveLength(1);
  });

  it('says the calendar arrives filled in, and still prints the fields being carried', () => {
    mockData.current = { ...base, entries: [gap()] };
    draw();
    fireEvent.click(screen.getByRole('button', { name: 'Put it on the day-book' }));
    const panel = screen.getByRole('group', { name: 'Put it on the day-book' });
    // The calendar reads `?new=` since 2026-09-04 (CalendarNext.tsx:66-106).
    expect(panel).toHaveTextContent(/already filled in/);
    expect(panel).not.toHaveTextContent(/does not read this link/);
    // and the fields are still printed, so a person sees what crosses over
    expect(panel).toHaveTextContent('Move training, deliveries and counts into the quiet day');
    expect(panel).toHaveTextContent('custom');
    expect(panel).toHaveTextContent('weekday_gap');
  });

  it('opens the calendar on the day the strip has selected, and says so', () => {
    mockData.current = { ...base, entries: [gap()] };
    draw();
    fireEvent.click(screen.getByRole('button', { name: 'Put it on the day-book' }));
    const panel = screen.getByRole('group', { name: 'Put it on the day-book' });
    expect(panel).toHaveTextContent(dayKey(0));
    expect(panel).toHaveTextContent(/does not read a weekday out of the rule’s sentence/);
    fireEvent.click(screen.getByRole('button', { name: 'Open the calendar →' }));
    const href = navigate.mock.calls.at(-1)![0] as string;
    expect(href.startsWith('/calendar?new=')).toBe(true);
    const draft = JSON.parse(decodeURIComponent(href.slice('/calendar?new='.length)));
    expect(draft).toMatchObject({ date: dayKey(0), type: 'custom' });
    expect(draft.note).toContain('weekday_gap');
  });
});

describe('RecommendationsNext — Goals slipping', () => {
  const slipping = () =>
    entry({
      ruleKey: 'goal_behind_g-77',
      category: 'goals',
      observation: 'Goal "Lift wine revenue" is behind its linear pace (22% done).',
      recommendation:
        "Pick the single biggest lever from the insight feed for this goal's category and commit to it for 7 days before adding anything else.",
    });
  const theGoal = {
    id: 'g-77',
    name: 'Lift wine revenue',
    metricKey: 'wine_revenue',
    targetValue: 9000,
    currentValue: 2000,
    deadline: dayKey(-6),
    status: 'active',
    sourceRuleKey: null,
  };

  it('gives a behind-pace goal its own heading rather than “not yet filed”', () => {
    mockData.current = { ...base, entries: [slipping()], goals: [theGoal] };
    draw();
    expect(screen.getByRole('heading', { name: 'Goals slipping' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Not yet filed' })).not.toBeInTheDocument();
  });

  it('reads the goal list on arrival, because the section cannot say anything without it', () => {
    mockData.current = { ...base, entries: [slipping()], goals: [theGoal] };
    draw();
    expect(loadGoals).toHaveBeenCalled();
  });

  it('deep-links to the reports desk and NAMES the goal, because /reports reads no query', () => {
    mockData.current = { ...base, entries: [slipping()], goals: [theGoal] };
    draw();
    const slip = screen.getByTestId('rc-goal-slip');
    expect(slip).toHaveTextContent(/does not read this link’s query yet/);
    expect(slip).toHaveTextContent('Lift wine revenue');
    fireEvent.click(screen.getByRole('button', { name: 'See where the goal stands' }));
    const href = navigate.mock.calls.at(-1)![0] as string;
    expect(href).toContain('/reports?');
    expect(href).toContain('goal=g-77');
    expect(href).toContain('rec=goal_behind_g-77');
  });

  it('lists the levers the rule names, by the gateway’s own metric→category table', () => {
    mockData.current = {
      ...base,
      goals: [theGoal],
      entries: [
        slipping(),
        entry({ ruleKey: 'weekday_gap', category: 'sales' }),
        entry({ ruleKey: 'vendor_concentration', category: 'risk' }),
      ],
    };
    draw();
    const slip = screen.getByTestId('rc-goal-slip');
    expect(slip).toHaveTextContent(/sales and efficiency categories/);
    expect(slip).toHaveTextContent('weekday_gap');
    expect(slip).not.toHaveTextContent('vendor_concentration');
  });

  it('names NO lever when the goal list could not be read — not every lever', () => {
    mockData.current = { ...base, entries: [slipping()], goals: null };
    draw();
    const slip = screen.getByTestId('rc-goal-slip');
    expect(slip).toHaveTextContent(/could not read your goal list/);
    expect(slip).toHaveTextContent(/cannot say which category that is/);
  });

  it('keeps the refusal: no goal is ever made from a goal', () => {
    mockData.current = { ...base, entries: [slipping()], goals: [theGoal] };
    draw();
    const dark = screen.getByTestId('rc-goal-dark');
    expect(dark).toBeDisabled();
    expect(dark).toHaveAttribute('title', expect.stringContaining('double-count the same target'));
    expect(screen.getByTestId('rc-goal-slip')).toHaveTextContent(/No goal is made from a goal/);
  });
});

describe('RecommendationsNext — the month window', () => {
  it('shows the month containing today, drawn end to end', () => {
    mockData.current = { ...base, entries: [entry()] };
    draw();
    openMore('Days');
    expect(screen.getByTestId('mdv-ds-month')).toHaveTextContent('September 2026');
    expect(screen.getAllByTestId('mdv-ds-day')).toHaveLength(30);
  });

  it('draws the future half of the month EMPTY, never hatched', () => {
    mockData.current = { ...base, entries: [entry()] };
    draw();
    openMore('Days');
    const future = screen
      .getAllByTestId('mdv-ds-day')
      .filter((d) => d.getAttribute('data-records') === 'future');
    // the 18th to the 30th, with the clock pinned to the 17th
    expect(future).toHaveLength(13);
    expect(future[0]).toHaveAccessibleName(/neither a record nor an absence/);
    expect(future.some((d) => d.getAttribute('data-records') === 'none')).toBe(false);
  });

  it('walks to another month, asks the till for a window that reaches it, and clears the day', () => {
    const requestPosBack = vi.fn();
    mockData.current = { ...base, entries: [entry()], requestPosBack };
    draw();
    openMore('Days');
    // the current month asks back to its own 1st
    expect(requestPosBack).toHaveBeenLastCalledWith(17);
    fireEvent.click(
      screen.getAllByTestId('mdv-ds-day').find((d) => d.getAttribute('data-today') === 'true')!,
    );
    expect(screen.getByTestId('rc-dayhead')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show August 2026' }));
    expect(screen.getByTestId('mdv-ds-month')).toHaveTextContent('August 2026');
    expect(screen.getAllByTestId('mdv-ds-day')).toHaveLength(31);
    // a day selected in September is not a day in August
    expect(screen.queryByTestId('rc-dayhead')).not.toBeInTheDocument();
    // and the till window is asked back far enough to answer for August
    expect(requestPosBack).toHaveBeenLastCalledWith(48);
  });
});

describe('RecommendationsNext — the catalogue nav tab', () => {
  it('navigates client-side to /recommendations/catalog, the way react-router\'s Link does — a plain <a href> would full-page-reload instead and never mount the route below', () => {
    mockData.current = { ...base, entries: [entry()] };
    render(
      <MemoryRouter initialEntries={['/recommendations']}>
        <Routes>
          <Route path="/recommendations" element={<RecommendationsNext />} />
          <Route path="/recommendations/catalog" element={<div data-testid="rc-catalog-stub" />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('link', { name: 'All insight types' }));
    expect(screen.getByTestId('rc-catalog-stub')).toBeInTheDocument();
  });
});

/*
 * The founder, 2026-09-21 (ADR 0191): rule-wide dismiss and restore are
 * "owner/manager only and audited EVERYWHERE; staff keep dismissing a single
 * finding or subject" — and snooze and done are the ITEM's state, read the
 * same way by every surface. The gateway refuses a staff whole-rule write
 * with a 403; the page stops offering it and says why.
 */
describe('rule-wide acts are owner/manager only; snooze and done are the item', () => {
  const staff = { ...base, canActRuleWide: false, canSnoozeForEveryone: false };
  const openSheet = () => {
    const row = screen.getByTestId('rc-entry');
    fireEvent.click(within(row).getByText('Dismiss'));
    return row;
  };

  it('staff are offered this finding and this subject, never the whole rule', () => {
    mockData.current = { ...staff, entries: [weekdayEntry()] };
    draw();
    const row = openSheet();
    const radios = within(row).getAllByRole('radio');
    expect(radios).toHaveLength(2);
    expect(
      within(row).queryByRole('radio', { name: /This rule entirely/ }),
    ).not.toBeInTheDocument();
    expect(within(row).getByTestId('rc-dismiss-rule-withheld')).toBeInTheDocument();
  });

  it('staff cannot dismiss a rule that names nothing — the sheet says so and the button is dark', () => {
    mockData.current = { ...staff, entries: [entry()] };
    draw();
    const row = openSheet();
    expect(within(row).queryAllByRole('radio')).toHaveLength(0);
    expect(within(row).getByTestId('rc-dismiss-whole-rule-only')).toBeInTheDocument();
    fireEvent.click(within(row).getByText('Not relevant'));
    expect(within(row).getByRole('button', { name: 'Dismiss it' })).toBeDisabled();
    fireEvent.click(within(row).getByText('Dismiss it'));
    expect(dismissFn).not.toHaveBeenCalled();
  });

  it('staff see the bulk whole-rule dismissal dark', () => {
    mockData.current = { ...staff, entries: [entry()] };
    draw();
    fireEvent.click(within(screen.getByTestId('rc-entry')).getByText('Select'));
    expect(screen.getByTestId('rc-bulk-dismiss-dark')).toBeDisabled();
    expect(bulk).not.toHaveBeenCalled();
  });

  it('staff cannot return a whole-rule dismissal; a one-finding dismissal they can', () => {
    mockData.current = {
      ...staff,
      leaf: 'dismissed',
      entries: [
        entry({ status: 'dismissed', ruleWide: true, suppression: null }),
        entry({
          ruleKey: 'sales_below_weekday_baseline#wednesday#d:2026-09-02',
          status: 'dismissed',
          ruleWide: false,
          suppression: null,
        }),
      ],
    };
    draw();
    const [whole, one] = screen.getAllByTestId('rc-entry');
    expect(within(whole).getByTestId('rc-restore-dark')).toBeDisabled();
    fireEvent.click(within(one).getByText('Put it back'));
    expect(restore).toHaveBeenCalledWith('sales_below_weekday_baseline#wednesday#d:2026-09-02');
  });

  it("staff cannot return someone else's act — the gateway said so on the row (round 4, answer 5)", () => {
    mockData.current = {
      ...staff,
      leaf: 'dismissed',
      entries: [
        entry({
          ruleKey: 'stockout_imminent#*#fire:day:2026-09-21',
          status: 'dismissed',
          ruleWide: false,
          suppression: null,
          undoableByYou: false,
        }),
        entry({
          ruleKey: 'sales_below_weekday_baseline#wednesday#d:2026-09-02',
          status: 'dismissed',
          ruleWide: false,
          suppression: null,
          undoableByYou: null,
        }),
      ],
    };
    draw();
    const [theirs, unknown] = screen.getAllByTestId('rc-entry');
    expect(within(theirs).getByTestId('rc-restore-not-yours')).toBeDisabled();
    expect(
      within(theirs).getByText('Only the person who did this, or an owner or manager, can undo it.'),
    ).toBeInTheDocument();
    fireEvent.click(within(theirs).getByTestId('rc-restore-not-yours'));
    expect(restore).not.toHaveBeenCalled();
    // Could not tell: the control stays open — the gateway decides at the write.
    fireEvent.click(within(unknown).getByText('Put it back'));
    expect(restore).toHaveBeenCalledWith('sales_below_weekday_baseline#wednesday#d:2026-09-02');
  });

  it('a manager may return a whole-rule dismissal', () => {
    mockData.current = {
      ...base,
      leaf: 'dismissed',
      entries: [entry({ status: 'dismissed', ruleWide: true, suppression: null })],
    };
    draw();
    fireEvent.click(within(screen.getByTestId('rc-entry')).getByText('Put it back'));
    expect(restore).toHaveBeenCalledWith('stockout_imminent');
  });

  it('a snooze goes to the finding, so next Wednesday still stands', () => {
    mockData.current = { ...staff, entries: [weekdayEntry()] };
    draw();
    const row = screen.getByTestId('rc-entry');
    fireEvent.click(within(row).getByText('Snooze'));
    fireEvent.click(within(row).getByText('Until tomorrow'));
    expect(setDisposition).toHaveBeenCalledWith(
      expect.objectContaining({ ruleKey: 'sales_below_weekday_baseline' }),
      // Round 3: a staff snooze is theirs alone ("Only them").
      { status: 'snoozed', snoozeFor: 'me', snoozeUntil: expect.any(String) },
      expect.stringContaining('for you alone'),
      true,
      'sales_below_weekday_baseline#wednesday#d:2026-09-02',
    );
  });

  it('a bulk snooze goes to each finding', () => {
    mockData.current = { ...staff, entries: [weekdayEntry()] };
    draw();
    fireEvent.click(within(screen.getByTestId('rc-entry')).getByText('Select'));
    fireEvent.click(screen.getByText('Snooze a week — just me'));
    expect(bulk).toHaveBeenCalledWith(
      [expect.objectContaining({ ruleKey: 'sales_below_weekday_baseline' })],
      expect.objectContaining({ status: 'snoozed', snoozeFor: 'me' }),
      expect.stringContaining('for you alone'),
      true,
    );
  });
});

/**
 * ADR 0191 round 3 — the founder's answers of 2026-09-21, on the feed:
 * each firing is one card; "Already handled" is done; "Not right now" and a
 * staff snooze are the person's own; snooze for everyone is owners and
 * managers; the personal snoozes are said, listed and woken.
 */
describe('round 3: the dismiss list, the snooze audience and the firing', () => {
  const staff = { ...base, canActRuleWide: false, canSnoozeForEveryone: false };
  const openSheet = () => {
    const row = screen.getByTestId('rc-entry');
    fireEvent.click(within(row).getByText('Dismiss'));
    return row;
  };
  const FIRING = 'vendor_concentration#*#fire:month:2026-09';
  const firingEntry = () =>
    entry({
      ruleKey: 'vendor_concentration',
      category: 'risk',
      urgency: 'this_month',
      periodKey: 'fire:month:2026-09',
      suppression: {
        key: FIRING,
        scope: 'insight',
        keys: { insight: FIRING, subject: 'vendor_concentration', rule: 'vendor_concentration' },
      },
    });

  it("'Already handled' is recorded as done — at the item's key, never as a dismissal", () => {
    mockData.current = { ...staff, entries: [weekdayEntry()] };
    draw();
    const row = openSheet();
    fireEvent.click(within(row).getByText('Already handled'));
    expect(within(row).getByTestId('rc-choice-note')).toHaveTextContent(
      'Recorded as done, not as a dismissal.',
    );
    expect(within(row).queryByRole('radiogroup', { name: 'What to silence' })).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: 'Record it done' }));
    expect(setDisposition).toHaveBeenCalledWith(
      expect.objectContaining({ ruleKey: 'sales_below_weekday_baseline' }),
      { status: 'done' },
      expect.any(String),
      true,
      'sales_below_weekday_baseline#wednesday#d:2026-09-02',
    );
    expect(dismissFn).not.toHaveBeenCalled();
  });

  it("'Not right now' hides it from this person alone, until tomorrow", () => {
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    const row = openSheet();
    fireEvent.click(within(row).getByText('Not right now'));
    expect(within(row).getByTestId('rc-choice-note')).toHaveTextContent(
      'Hidden from you alone until tomorrow. Everyone else still sees it.',
    );
    fireEvent.click(within(row).getByRole('button', { name: 'Hide it from me' }));
    const call = setDisposition.mock.calls.at(-1) as unknown as unknown[];
    expect(call[1]).toEqual({ status: 'snoozed', snoozeFor: 'me', snoozeUntil: expect.any(String) });
    const until = Date.parse((call[1] as { snoozeUntil: string }).snoozeUntil);
    expect(until - Date.now()).toBeGreaterThan(23 * 3_600_000);
    expect(until - Date.now()).toBeLessThanOrEqual(24 * 3_600_000);
    expect(dismissFn).not.toHaveBeenCalled();
  });

  it('a manager may snooze for everyone; the choice is explicit', () => {
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    const row = screen.getByTestId('rc-entry');
    fireEvent.click(within(row).getByText('Snooze'));
    const everyone = within(row).getByRole('group', { name: 'Snooze it for everyone' });
    fireEvent.click(within(everyone).getByText('Until next week'));
    expect(setDisposition).toHaveBeenCalledWith(
      expect.anything(),
      { status: 'snoozed', snoozeFor: 'house', snoozeUntil: expect.any(String) },
      expect.stringContaining('for everyone'),
      true,
      'sales_below_weekday_baseline#wednesday#d:2026-09-02',
    );
  });

  it('staff are offered their own snooze only, and told why', () => {
    mockData.current = { ...staff, entries: [weekdayEntry()] };
    draw();
    const row = screen.getByTestId('rc-entry');
    fireEvent.click(within(row).getByText('Snooze'));
    expect(within(row).queryByRole('group', { name: 'Snooze it for everyone' })).toBeNull();
    expect(within(row).getByTestId('rc-snooze-for-everyone-withheld')).toHaveTextContent(
      'Only an owner or manager can snooze it for everyone.',
    );
  });

  it('a subject-less rule is this firing: staff can dismiss it, and the sheet names the firing', () => {
    mockData.current = { ...staff, entries: [firingEntry()] };
    draw();
    const row = openSheet();
    expect(within(row).queryByTestId('rc-dismiss-whole-rule-only')).toBeNull();
    fireEvent.click(within(row).getByText('I disagree'));
    expect(within(row).getByRole('radio', { name: /This firing only — Sep 2026/ })).toBeChecked();
    expect(within(row).getByText(/It comes back when the rule fires again with new numbers/)).toBeInTheDocument();
    // A firing is not a day of data: no exclusion is offered for it.
    expect(within(row).getByRole('checkbox')).toBeDisabled();
    fireEvent.click(within(row).getByText('Dismiss it'));
    expect(dismissFn).toHaveBeenCalledWith(
      expect.objectContaining({ ruleKey: 'vendor_concentration' }),
      expect.objectContaining({ reason: 'disagree', scope: 'insight', key: FIRING, excludeDate: null }),
    );
  });

  it('the standing leaf says how many are hidden just for you — and when that could not be read', () => {
    mockData.current = { ...base, entries: [weekdayEntry()], hiddenForYou: 2 };
    const { unmount } = draw();
    expect(screen.getByTestId('rc-hidden-for-you')).toHaveTextContent(
      '2 entries are hidden just for you',
    );
    unmount();
    mockData.current = { ...base, entries: [weekdayEntry()], personalSnoozesReadable: false };
    draw();
    expect(screen.getByTestId('rc-hidden-for-you')).toHaveTextContent(
      'What you snoozed for yourself could not be read',
    );
  });

  it('nothing is said when nothing is hidden for you and the read held', () => {
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    expect(screen.queryByTestId('rc-hidden-for-you')).toBeNull();
  });

  it("the Snoozed leaf wakes a person's own snooze — never a house restore", () => {
    mockData.current = {
      ...staff,
      leaf: 'snoozed',
      entries: [weekdayEntry({ status: 'snoozed', snoozeUntil: '2026-09-28T00:00:00.000Z', personal: true })],
    };
    draw();
    const row = screen.getByTestId('rc-entry');
    expect(within(row).getByTestId('rc-snoozed-for-you')).toHaveTextContent('Snoozed just for you');
    fireEvent.click(within(row).getByText('Wake it for me'));
    expect(wake).toHaveBeenCalledWith('sales_below_weekday_baseline');
    expect(restore).not.toHaveBeenCalled();
  });

  it('the Snoozed leaf says when your own snoozes could not be read', () => {
    mockData.current = { ...staff, leaf: 'snoozed', entries: [], personalProblem: 'timeout' };
    draw();
    expect(screen.getByTestId('rc-personal-unread')).toHaveTextContent('(timeout)');
  });

  it("undo of a snooze that was the person's own wakes it", () => {
    mockData.current = {
      ...staff,
      entries: [],
      note: 'Snoozed until tomorrow, for you alone.',
      undo: { ruleKey: FIRING, label: 'x', personal: true },
    };
    draw();
    fireEvent.click(screen.getByText('Undo'));
    expect(wake).toHaveBeenCalledWith(FIRING);
    expect(restore).not.toHaveBeenCalled();
  });
});

/**
 * ROUND 6 — sketch 122 direction B, "Goals in the Masthead" (the founder,
 * 2026-09-25, item 24: "direction B is better") and his round-5 answers to the
 * sketch's questions 2-10, all "Recommended" (ADR 0160 §108's bracket; ADR
 * 0112 F10 amended for Q2).
 */
describe('round 6 — the masthead, the one-tap acts, the delta and the post count', () => {
  const goalRow = (over: Record<string, unknown> = {}) => ({
    id: 'g-spend',
    name: 'Purchase spend ≤ 9,500',
    metricKey: 'purchase_spend',
    unit: 'currency',
    direction: 'at_most',
    current: 6180,
    target: 9500,
    progressPct: 6180 / 9500,
    onTrack: false,
    daysLeft: 14,
    unreadable: null,
    ...over,
  });

  it('the goals open from More, each with its pace and the figures it is read from', () => {
    mockData.current = {
      ...base,
      entries: [entry()],
      goalBook: {
        goals: [
          goalRow(),
          goalRow({ id: 'g-b', name: 'Bottles sold ≥ 340', metricKey: 'bottles_sold', unit: 'units', direction: 'at_least', current: 210, target: 340, progressPct: 210 / 340, onTrack: true }),
        ],
        total: 2,
        truncated: false,
      },
    };
    draw();
    // the page itself leads with what to do
    expect(screen.getByRole('heading', { level: 1, name: 'Recommendations' })).toBeInTheDocument();
    expect(screen.queryByTestId('rc-mgoal')).toBeNull();
    const mast = openMore('Goals');
    const rows = within(mast).getAllByTestId('rc-mgoal');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAttribute('data-pace', 'behind');
    expect(within(rows[0]).getByText('6,180 of 9,500')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Behind')).toBeInTheDocument();
    expect(within(rows[1]).getByText('On pace')).toBeInTheDocument();
    // No currency symbol is invented: the progress read carries none.
    expect(within(mast).queryByText(/\$/)).not.toBeInTheDocument();
  });

  it('says every goal state in words: reading, unread, none, a goal whose figure failed, and more than the column holds', () => {
    mockData.current = { ...base, goalBook: undefined };
    const { unmount } = draw();
    openMore('Goals');
    expect(screen.getByText('Reading the house’s goals…')).toBeInTheDocument();
    unmount();

    mockData.current = { ...base, goalBook: null };
    const second = draw();
    openMore('Goals');
    expect(screen.getByTestId('rc-mast-goals-unread')).toHaveTextContent('Your goals could not be read');
    second.unmount();

    mockData.current = { ...base, goalBook: { goals: [], total: 0, truncated: false } };
    const third = draw();
    openMore('Goals');
    expect(screen.getByTestId('rc-mast-goals-none')).toBeInTheDocument();
    third.unmount();

    mockData.current = {
      ...base,
      goalBook: {
        goals: [
          goalRow({ id: 'a', unreadable: 'metric query failed', current: null, progressPct: null, onTrack: null }),
          goalRow({ id: 'b' }),
          goalRow({ id: 'c' }),
          goalRow({ id: 'd' }),
        ],
        total: 4,
        truncated: false,
      },
    };
    draw();
    openMore('Goals');
    const rows = screen.getAllByTestId('rc-mgoal');
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText(/could not be read \(metric query failed\)/)).toBeInTheDocument();
    expect(within(rows[0]).queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('1 more goal is in Reports.')).toBeInTheDocument();
  });

  it('suggests a goal on a figure no goal watches — and "Set a goal" opens that entry’s own sheet with the target blank', () => {
    mockData.current = { ...base, entries: [weekdayEntry()], goals: [] };
    draw();
    openMore('Goals');
    const suggest = screen.getByTestId('rc-mgoal-suggest');
    expect(within(suggest).getByText('Wednesday wine revenue, after a soft Wednesday')).toBeInTheDocument();
    fireEvent.click(within(suggest).getByText('Set a goal →'));
    const sheet = screen.getByRole('group', { name: 'Make this a goal' });
    expect(within(sheet).getByLabelText('Target in $')).toHaveValue(null);
    expect(within(sheet).getByRole('button', { name: 'Set the goal' })).toBeDisabled();
  });

  it('suggests nothing when the house already holds a goal on that figure, or when the goal list could not be read', () => {
    mockData.current = {
      ...base,
      entries: [weekdayEntry()],
      goals: [{ id: 'g', name: 'x', metricKey: 'wine_revenue', targetValue: 1, currentValue: 0, deadline: null, status: 'active', sourceRuleKey: null }],
    };
    const { unmount } = draw();
    openMore('Goals');
    expect(screen.queryByTestId('rc-mgoal-suggest')).not.toBeInTheDocument();
    unmount();
    mockData.current = { ...base, entries: [weekdayEntry()], goals: null };
    draw();
    openMore('Goals');
    expect(screen.queryByTestId('rc-mgoal-suggest')).not.toBeInTheDocument();
  });

  it('Q4, the quiet tier as its substitute: names the sources that did not answer, and never reads an absent field as "all answered"', () => {
    mockData.current = { ...base, sourcesUnread: ['cashflow', 'goals'] };
    const { unmount } = draw();
    expect(screen.getByTestId('rc-quiet-tier')).toHaveTextContent(
      'The engine could not read 2 of its sources (cashflow and goals), so entries that depend on them could not fire.',
    );
    unmount();
    mockData.current = { ...base, sourcesUnread: [] };
    const second = draw();
    expect(screen.getByTestId('rc-quiet-tier')).toHaveTextContent(/Every source the engine reads answered/);
    second.unmount();
    mockData.current = { ...base, sourcesUnread: null };
    draw();
    expect(screen.getByTestId('rc-quiet-tier')).toHaveTextContent(/does not say which of the engine’s sources answered/);
  });

  it('ADR 0292 (the founder 2026-10-07, "Say it couldn’t be read"): an insight read the engine could not make is named, and an empty book is not called clear', () => {
    // The gateway names the insight bundle's own refused reads in house words.
    mockData.current = { ...base, entries: [], sourcesUnread: ['pour history', 'till checks'] };
    const { unmount } = draw();
    expect(screen.getByTestId('rc-quiet-tier')).toHaveTextContent(
      'The engine could not read 2 of its sources (pour history and till checks), so entries that depend on them could not fire.',
    );
    expect(
      screen.getByText(
        '17 rules were read, and none of them stands, but the engine could not read 2 of its sources, so the list is not proven clear.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/The list is clear/)).not.toBeInTheDocument();
    expect(screen.getByText('Nothing stands against what the engine could read.')).toBeInTheDocument();
    expect(screen.queryByText('Nothing stands against tonight’s numbers.')).not.toBeInTheDocument();
    unmount();

    // Every source answered: the empty book is clear, as before.
    mockData.current = { ...base, entries: [], sourcesUnread: [] };
    const second = draw();
    expect(screen.getByText('17 rules were read, and none of them stands. The list is clear.')).toBeInTheDocument();
    expect(screen.getByText('Nothing stands against tonight’s numbers.')).toBeInTheDocument();
    second.unmount();

    // An older gateway that does not say: none stands, and neither the voice nor
    // the headline claims every source was read.
    mockData.current = { ...base, entries: [], sourcesUnread: null };
    draw();
    expect(screen.getByText('17 rules were read, and none of them stands.')).toBeInTheDocument();
    expect(screen.queryByText(/The list is clear/)).not.toBeInTheDocument();
    expect(screen.getByText('Nothing stands against what the engine read.')).toBeInTheDocument();
    expect(screen.queryByText('Nothing stands against tonight’s numbers.')).not.toBeInTheDocument();
  });

  it('Q2 + Q7: a floor entry is briefed with one tap — recorded at once, undo-after, and it does not leave the page', () => {
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    const row = screen.getByTestId('rc-entry');
    const tap = within(row).getByTestId('rc-brief');
    expect(tap).toHaveTextContent('Mark as briefed');
    expect(tap).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(tap);
    expect(setDisposition).toHaveBeenCalledWith(
      expect.objectContaining({ ruleKey: 'sales_below_weekday_baseline' }),
      { acted: true },
      'Marked as briefed — still standing.',
      false,
      undefined,
      { acted: false },
    );
    expect(navigate).not.toHaveBeenCalled();
    // Q7 "Keep both verbs": the hand-off is still there, and records nothing.
    fireEvent.click(within(row).getByText('Open Reports →'));
    expect(navigate).toHaveBeenCalledWith(expect.stringContaining('/reports?rec=sales_below_weekday_baseline'));
    expect(setDisposition).toHaveBeenCalledTimes(1);
  });

  it('a briefed entry says so, stays standing, and the tap takes it back', () => {
    mockData.current = { ...base, entries: [weekdayEntry({ acted: true })] };
    draw();
    const row = screen.getByTestId('rc-entry');
    expect(within(row).getByTestId('rc-brief')).toHaveAttribute('aria-pressed', 'true');
    expect(within(row).getByTestId('rc-receipt')).toHaveTextContent('Marked as briefed. Still standing');
    fireEvent.click(within(row).getByTestId('rc-brief'));
    expect(setDisposition).toHaveBeenCalledWith(
      expect.anything(),
      { acted: false },
      'Briefing taken back.',
      false,
      undefined,
      { acted: true },
    );
  });

  it('the a key briefs a floor entry and hands off everything else', async () => {
    mockData.current = { ...base, entries: [weekdayEntry()] };
    const { unmount } = draw();
    fireEvent.keyDown(window, { key: 'j' });
    fireEvent.keyDown(window, { key: 'a' });
    expect(setDisposition).toHaveBeenCalledWith(expect.anything(), { acted: true }, expect.any(String), false, undefined, { acted: false });
    expect(navigate).not.toHaveBeenCalled();
    unmount();
    setDisposition.mockClear();
    mockData.current = { ...base, entries: [entry()] };
    draw();
    fireEvent.keyDown(window, { key: 'j' });
    fireEvent.keyDown(window, { key: 'a' });
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(expect.stringContaining('/orders?')));
    expect(setDisposition).not.toHaveBeenCalled();
  });

  it('Undo on a one-tap act that stays on the leaf posts its inverse, not a restore', () => {
    const e = weekdayEntry({ acted: true });
    const clearUndo = vi.fn();
    mockData.current = {
      ...base,
      entries: [e],
      note: 'Marked as briefed — still standing.',
      undo: { ruleKey: e.ruleKey, label: 'x', inverse: { entry: e, patch: { acted: false } } },
      clearUndo,
    };
    draw();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(clearUndo).toHaveBeenCalled();
    expect(setDisposition).toHaveBeenCalledWith(e, { acted: false }, 'Undone.', false);
    expect(restore).not.toHaveBeenCalled();
    expect(wake).not.toHaveBeenCalled();
  });

  it('Q9, per reader: the delta is measured from THIS reader’s last letter, and never calls an uncarried entry "new"', () => {
    const a = entry();
    const b = weekdayEntry();
    mockData.current = { ...base, entries: [a, b] };
    mockSub.current = {
      ...SUB_READY_NOTHING_SENT,
      status: {
        lastLetter: { periodKey: '2026-09-16', sentAt: '2026-09-16T04:00:00Z', ruleKeys: [a.ruleKey, 'weekday_gap'] },
        houseLastPost: { periodKey: '2026-09-16', sent: 2, atCap: false },
        blockers: [],
      },
    };
    draw();
    openMore('Letters');
    const cut = screen.getByTestId('rc-delta');
    expect(cut).toHaveTextContent('Since your letter of Wed 16 Sep');
    expect(cut).toHaveTextContent('1 entry stands that it did not carry · 1 it carried no longer stands.');
    expect(cut).not.toHaveTextContent(/\bnew\b/i);
    // Q8, count not who — beside the post.
    expect(screen.getByTestId('rc-post-count')).toHaveTextContent(
      'Last sent Wed 16 Sep: 2 letters. Who received one is not shown.',
    );
  });

  it('Q8 + Q9: says there is no letter yet, an unread copy, and a letter that did not record what it carried — each in words', () => {
    mockData.current = { ...base, entries: [entry()] };
    const { unmount } = draw();
    openMore('Letters');
    expect(screen.getByTestId('rc-delta-none')).toBeInTheDocument();
    expect(screen.getByTestId('rc-post-count')).toHaveTextContent('No letter has gone out from this house yet.');
    unmount();

    mockSub.current = { ...SUB_READY_NOTHING_SENT, phase: 'unreachable', status: null, failure: { message: 'boom', expired: false } };
    const second = draw();
    openMore('Letters');
    expect(screen.getByTestId('rc-delta-unread')).toHaveTextContent('could not be read (boom)');
    expect(screen.queryByTestId('rc-post-count')).not.toBeInTheDocument();
    second.unmount();

    mockSub.current = {
      ...SUB_READY_NOTHING_SENT,
      status: { lastLetter: { periodKey: '2026-09-16', sentAt: 'x', ruleKeys: null }, houseLastPost: null, blockers: [] },
    };
    draw();
    openMore('Letters');
    expect(screen.getByTestId('rc-delta-unknown')).toBeInTheDocument();
  });
});

/*
 * Founder item 87, 2026-09-28 (OD-176, ADR 0191), verbatim option label: "Show
 * card, hand to manager (Recommended)" — "Staff still see the recommendation,
 * but the card says \"a manager's, in Promotions\" and has no Act button. They
 * stay informed and are never sent to a page that refuses them." Rejected:
 * "Hide these cards from staff", "Leave it as it is". `GET /promotions` is
 * owner/manager only (ADR-0124-PROMOTIONS-ROLE-GATE), and the shell's rooms
 * table hides the room from staff (rooms.ts minRole).
 */
describe('founder item 87 — a Promotions hand is a manager’s for staff (OD-176)', () => {
  const staff = { ...base, role: 'staff', canActRuleWide: false, canSnoozeForEveryone: false };
  const PROMOTIONS: Array<[string, string, string]> = [
    ['dead_stock_capital', 'inventory', 'Create the promo'],
    ['puzzle_activation', 'efficiency', 'Feature by-the-glass'],
    ['pairing_promotion', 'basket', 'Promote the pairing'],
    ['a_basket_rule_not_filed_by_name', 'basket', 'Open Promotions'],
  ];

  it('staff see the card handed to a manager, with no Act control and no navigation', async () => {
    for (const [ruleKey, category, label] of PROMOTIONS) {
      mockData.current = { ...staff, entries: [entry({ ruleKey, category })] };
      const { unmount } = draw();
      const row = screen.getByTestId('rc-entry');
      // they stay informed: the card and its finding are still there
      expect(within(row).getByText(/Chablis 2021 runs out/)).toBeInTheDocument();
      expect(within(row).getByText('A manager’s, in Promotions')).toBeInTheDocument();
      expect(within(row).queryByText(/Yours, in/)).not.toBeInTheDocument();
      // no Act control of either shape, and no link to the page
      expect(within(row).queryByText(`${label} →`)).not.toBeInTheDocument();
      expect(within(row).queryByRole('button', { name: new RegExp(label) })).not.toBeInTheDocument();
      expect(within(row).queryByRole('link', { name: new RegExp(label) })).not.toBeInTheDocument();
      expect(within(row).getByTestId('rc-handoff')).toHaveTextContent(
        'The work is done in Promotions, which only an owner or manager can open',
      );
      // the `a` key reaches the same act() — it must not navigate either
      fireEvent.keyDown(window, { key: 'j' });
      fireEvent.keyDown(window, { key: 'a' });
      await Promise.resolve();
      expect(navigate).not.toHaveBeenCalled();
      unmount();
    }
  });

  it('owners and managers are unchanged: yours, in Promotions, and Act opens it', async () => {
    for (const role of ['owner', 'manager']) {
      for (const [ruleKey, category, label] of PROMOTIONS) {
        navigate.mockClear();
        mockData.current = { ...base, role, entries: [entry({ ruleKey, category })] };
        const { unmount } = draw();
        const row = screen.getByTestId('rc-entry');
        expect(within(row).getByText('Yours, in Promotions')).toBeInTheDocument();
        expect(within(row).queryByText(/A manager’s/)).not.toBeInTheDocument();
        fireEvent.click(within(row).getByRole('button', { name: `${label} →` }));
        await waitFor(() =>
          expect(navigate).toHaveBeenCalledWith(
            `/promotions?rec=${ruleKey}&from=recommendations`,
          ),
        );
        unmount();
      }
    }
  });

  it('a role not known, not yet read, or not a house role is read as staff — it fails closed', async () => {
    for (const role of [null, undefined, 'admin', 'Owner']) {
      navigate.mockClear();
      mockData.current = { ...base, role, entries: [entry({ ruleKey: 'dead_stock_capital' })] };
      const { unmount } = draw();
      const row = screen.getByTestId('rc-entry');
      expect(within(row).getByText('A manager’s, in Promotions')).toBeInTheDocument();
      expect(within(row).queryByText('Create the promo →')).not.toBeInTheDocument();
      fireEvent.keyDown(window, { key: 'j' });
      fireEvent.keyDown(window, { key: 'a' });
      await Promise.resolve();
      expect(navigate).not.toHaveBeenCalled();
      unmount();
    }
  });

  it('staff keep every other hand: Orders is still theirs to open', async () => {
    mockData.current = { ...staff, entries: [entry()] };
    draw();
    const row = screen.getByTestId('rc-entry');
    expect(within(row).getByText('Yours, in Orders')).toBeInTheDocument();
    fireEvent.click(within(row).getByText('Draft the PO →'));
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(expect.stringContaining('/orders?rec=stockout_imminent')),
    );
  });
});

describe('what a list hides is never hidden in silence', () => {
  it('a register chosen on To do does not follow the reader to another list', () => {
    const rows = [
      entry(),
      entry({ ruleKey: 'vendor_concentration', category: 'risk', urgency: 'this_month' }),
      entry({ ruleKey: 'spend_acceleration', category: 'purchasing', urgency: 'this_week' }),
    ];
    const page = () => (
      <MemoryRouter>
        <RecommendationsNext />
      </MemoryRouter>
    );
    for (const leaf of ['snoozed', 'dismissed', 'done', 'history']) {
      mockData.current = { ...base, entries: rows };
      const view = render(page());
      openFilter();
      fireEvent.click(screen.getByRole('button', { name: /^Vendors/ }));
      expect(screen.getAllByTestId('rc-entry').length).toBeLessThan(rows.length);

      mockData.current = { ...base, leaf, entries: rows };
      view.rerender(page());
      expect(screen.getAllByTestId('rc-entry')).toHaveLength(rows.length);

      mockData.current = { ...base, entries: rows };
      view.rerender(page());
      expect(screen.getAllByTestId('rc-entry')).toHaveLength(rows.length);
      expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
      view.unmount();
    }
  });

  it('says on the page, on every list, that the excluded days could not be read', () => {
    for (const leaf of ['standing', 'snoozed', 'dismissed', 'done', 'history']) {
      mockData.current = {
        ...base,
        leaf,
        entries: [entry()],
        exclusions: { items: [], readable: false, problem: 'relation missing' },
      };
      const { unmount } = drawClosed();
      const notice = screen.getByTestId('rc-exclusions-unread');
      expect(notice).toHaveAttribute('role', 'status');
      expect(notice).toHaveTextContent(
        'Your excluded days could not be read (relation missing). Averages here may still count days you ruled out.',
      );
      unmount();
    }
  });

  it('says nothing about excluded days while they are being read, or when they were', () => {
    for (const exclusions of [undefined, { items: [], readable: true, problem: null }]) {
      mockData.current = { ...base, entries: [entry()], exclusions };
      const { unmount } = drawClosed();
      expect(screen.queryByTestId('rc-exclusions-unread')).not.toBeInTheDocument();
      unmount();
    }
  });

  it('says beside the list when the feed does not say which sources answered', () => {
    mockData.current = { ...base, entries: [entry()], sourcesUnread: null };
    const { unmount } = drawClosed();
    expect(screen.getByTestId('rc-sources-unsaid')).toHaveTextContent(/does not say which sources/);
    unmount();
    mockData.current = { ...base, entries: [entry()], sourcesUnread: [] };
    drawClosed();
    expect(screen.queryByTestId('rc-sources-unsaid')).not.toBeInTheDocument();
  });

  it('a lead whose work is a manager’s says whose it is while it is closed', () => {
    mockData.current = {
      ...base,
      role: 'staff',
      canActRuleWide: false,
      canSnoozeForEveryone: false,
      entries: [entry({ ruleKey: 'dead_stock_capital' })],
    };
    drawClosed();
    expect(screen.getByTestId('rc-lead-held')).toHaveTextContent('A manager’s, in Promotions');
    openRows();
    expect(screen.queryByTestId('rc-lead-held')).not.toBeInTheDocument();
    expect(screen.getByTestId('rc-handoff')).toBeInTheDocument();
  });

  it('says why a follow control cannot run beside it, not only on hover', () => {
    mockData.current = {
      ...base,
      entries: [entry({ ruleKey: 'vendor_concentration', category: 'risk' })],
    };
    const { unmount } = draw();
    const follow = screen.getByRole('group', { name: 'Follow it' });
    expect(within(follow).getByTestId('rc-follow-refused')).toHaveTextContent(
      'No goal can be held on this. No report draws this.',
    );
    unmount();
    mockData.current = { ...base, entries: [weekdayEntry()] };
    draw();
    expect(screen.queryByText(/No goal can be held on this/)).not.toBeInTheDocument();
  });

  it('starts a month under the weekday its 1st falls on', () => {
    mockData.current = { ...base, entries: [entry()] };
    draw();
    openMore('Days');
    // 1 September 2026 is a Tuesday.
    expect(screen.getByRole('region', { name: 'Days' }).style.getPropertyValue('--rc-first-day')).toBe('2');
  });
});
