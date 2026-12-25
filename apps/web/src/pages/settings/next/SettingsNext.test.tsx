/**
 * SettingsNext render contract.
 *
 * The verdict this page answers is KEEP (Editorial) + "there should be more",
 * and "more" was defined as substance per setting rather than more switches.
 * These tests hold the things that would make that claim false if they
 * regressed:
 *
 *  1. the legacy ten `?tab=` registers stay deep-linkable in both directions,
 *     under their legacy names, with `cellar` appended;
 *  2. every setting carries its provenance line — where it is kept, WHAT the
 *     date is a date of, and when, or an em dash saying why there is none;
 *  3. the Features register renders ONE control per registry-ACTIVE flag the
 *     GATEWAY returned (including the Mudavym redesign group) and lists the
 *     switch-less capabilities without controls;
 *  4. `enable_ai_autonomous_send` is granted by the hold-to-approve ceremony
 *     and revoked by one plain button — it is never a toggle;
 *
 *  plus the honesty states: a failed read says which register failed, a 403
 *  says it was refused, and a setting nothing reads shows its stored value
 *  with no control.
 *
 * THE SECOND-PASS ADDITIONS
 * -------------------------
 * The audit found five false claims of ABSENCE, so five tests now pin the
 * opposite of each: quiet hours keeps a real switch (it is read by the alerting
 * agent), a member shows a GRANTED date, an invite shows an ISSUED date, a chain
 * and a branch each show their own last-changed date. A test that only checked
 * "an em dash appears" would have passed against every one of those bugs.
 *
 * The data hook is mocked, so nothing here touches the network. None of these
 * assertions would pass against the scaffold this file replaced.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { openRows } from '@/components/settings/houseListTestKit';
import { MemoryRouter, useLocation } from 'react-router-dom';

const mock = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock('./useSettingsNextData', async () => {
  const actual = await vi.importActual<typeof import('./useSettingsNextData')>('./useSettingsNextData');
  return { ...actual, useSettingsNextData: () => mock.current };
});

// The staff gate now reads role from AuthContext BEFORE the data hook mounts
// (PR #419). Mirror `mock.current.role` so existing fixtures keep driving it.
// Measurement's house pour reads the pricing register (recipes walk G13).
vi.mock('@/services/api/pricing', () => ({
  getTargetMargin: () =>
    Promise.resolve({
      restaurantId: 'r', bottlePct: null, glassPct: null, bandPct: null,
      pour: { confirmed: false, ml: null, confirmedAt: null, confirmedBy: null },
      readable: true, reason: null, statedAt: null, statedBy: null,
    }),
  confirmPourSize: vi.fn(),
}));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { userId: 'u1', role: (mock.current.role as string | null | undefined) ?? 'owner' },
    activeRole: (mock.current.role as string | null | undefined) ?? 'owner',
    activeRestaurantId: 'r1',
    availableRestaurants: [],
    refreshBranches: vi.fn(),
  }),
}));

// Transient legacy modals — mounted by the team/locations registers, and not
// under test here.
// Mail reading reads the house's data terms through react-query; this page
// suite mounts no QueryClientProvider, and the terms have their own suites.
vi.mock('../../../hooks/queries/useDataTerms', () => ({
  useDataTerms: () => ({ data: undefined }),
  useDataTermsSignInBusy: () => false,
  useInvalidateDataTerms: () => vi.fn(),
}));
vi.mock('@/components/team/InviteTeamDialog', () => ({
  InviteTeamDialog: ({ open }: { open: boolean }) => (open ? <div data-testid="invite-sheet" /> : null),
}));
vi.mock('@/components/team/TeamLaborSettings', () => ({ TeamLaborSettings: () => null }));
vi.mock('@/components/team/TeamGoalsSettings', () => ({ TeamGoalsSettings: () => null }));
vi.mock('@/components/locations/AddLocationDialog', () => ({ AddLocationDialog: () => null }));
vi.mock('@/components/locations/CreateChainDialog', () => ({ CreateChainDialog: () => null }));
vi.mock('@/components/locations/AssignToChainDialog', () => ({ AssignToChainDialog: () => null }));
vi.mock('@/components/locations/EditLocationChainDialog', () => ({ EditLocationChainDialog: () => null }));

// The Cellar register mounts the cellar rebuild's own control and its own
// react-query hook. Both are tested where they live
// (`pages/cellar/next/CellarRegisters.test.tsx`); what this file owns is that
// Settings mounts them rather than growing a second implementation, and that a
// failed readout still reaches the reader as words.
const cellar = vi.hoisted(() => ({
  current: {
    data: null as unknown,
    loading: false,
    error: null as string | null,
    save: { mutateAsync: vi.fn(), isPending: false, error: null },
    refetch: vi.fn(),
  },
}));
vi.mock('@/pages/cellar/next/useCellarNextData', () => ({
  HOLD_CEREMONIES: ['hold', 'auto'] as const,
  GAZETTEER_MEASURE_IDS: [
    'bottles',
    'titles',
    'par',
    'offbook',
    'parUnset',
    'registers',
  ] as const,
  useCellarRegisters: () => cellar.current,
  useCellarSettings: () => ({
    data: {
      restaurantId: 'r1',
      holdCeremony: 'hold',
      holdCeremonyConfigured: false,
      gazetteerMeasures: ['bottles', 'titles', 'par', 'offbook'],
      gazetteerMeasuresConfigured: false,
      setBy: null,
      setAt: null,
      readable: true,
      readError: null,
    },
    loading: false,
    save: {
      mutate: vi.fn(),
      mutateAsync: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    },
  }),
}));
vi.mock('@/pages/cellar/next/cellar-next.css', () => ({}));

/**
 * The collapse gate (2026-09-04). OFF by default, so every test written before
 * this pass keeps measuring the shipping page unchanged.
 */
const design = vi.hoisted(() => ({ connections: false }));
vi.mock('@/lib/mudavym/useMudavymDesign', () => ({
  useMudavymDesign: (page: string) => (page === 'connections' ? design.connections : false),
  MUDAVYM_PAGES: [] as const,
  // Real value, not a stub: FeaturesSection reads this to decide whether
  // `mudavym_design_settings` still renders as a switch (it does not — see
  // "SettingsNext — features" below), and that is exactly LIVE_PAGES's
  // real membership as of this pass (useMudavymDesign.ts).
  LIVE_PAGES: new Set(['settings']),
}));

import SettingsNext from './SettingsNext';
import { sectionsFor } from './st-format';

/** Every setting that has its own row with the connections page off. */
const IDS = sectionsFor(false).map((s) => s.id);

function remote(data: unknown, status = 'ok') {
  return { status, data, error: status === 'error' ? 'gateway unreachable' : null, reload: vi.fn(), set: vi.fn() };
}

const saveFlag = vi.fn();
const savePrefs = vi.fn();
const saveNotif = vi.fn();

/** Three days back — renders as "3 days ago" through `fmtWhen`. */
const THREE_DAYS_AGO = new Date(Date.now() - 3 * 86_400_000).toISOString();

function notifPrefs(over: Record<string, unknown> = {}) {
  return {
    userId: 'u1', email: true, push: true, sms: false,
    categories: { inventory: true, orders: true, calendar: true, system: true, ai: true },
    lowStock: { enabled: true, instantFirstAlert: true, criticalImmediate: true, digestFrequency: 'daily', digestTime: '12:00' },
    quietHours: { enabled: false, startTime: '22:00', endTime: '08:00' },
    ordersMode: 'both', reportsMode: 'both', updatedAt: null,
    ...over,
  };
}

function base(over: Record<string, unknown> = {}) {
  return {
    restaurantId: 'r1',
    userId: 'u1',
    role: 'owner',
    canManage: true,
    isOwner: true,
    locations: [],
    refreshBranches: vi.fn(),
    team: remote({ members: [], invites: [], invitesDenied: false }),
    flags: remote({}),
    ical: remote({
      connected: true,
      createdAt: '2026-09-21T12:00:00Z',
      issuedAt: '2026-09-21T12:00:00Z',
      lastFetchedAt: null,
      role: 'owner',
      scope: 'Your link shows everything: every shift and every event in this house.',
      categories: null,
      canPickCategories: true,
      areasModelled: false,
      houseLinkRetired: false,
    }),
    icalIssued: null,
    // `remote(null)` (pre-109A) collided with a real defect this pass found
    // rather than caused: `Register` (`SectionKit.tsx`) treats ANY `data ===
    // null` as a failed read, but `sender`'s own fetcher legitimately
    // resolves to `null` on a SUCCESSFUL read when no `sender_identity`
    // template row exists yet (`useSettingsNextData.ts` — `.find(...) ??
    // null`) — a state `EmailSection` was clearly written to handle (`row ?
    // ... : 'nothing is on file yet'`) but can never reach, because `Register`
    // intercepts it first and prints "could not be read — unknown error" over
    // an ordinary "nobody has set one yet" restaurant. Never surfaced before
    // 109A because only one panel rendered at a time; now that every register
    // is on screen together it collided with the Features error test's own
    // `getByRole('alert')`. Flagged for its own fix (see the settings-build
    // note); this fixture just stops asserting a state the page cannot really
    // reach for a house with a sign-off already on file.
    sender: remote({ id: 's1', type: 'sender_identity', body: 'the team', updatedAt: null }),
    chains: remote([]),
    pos: remote({ providers: { summary: { total: 0, byTier: {}, byStatus: {} }, providers: [] }, status: null, statusError: null }),
    prefs: remote({ preferences: {}, updatedAt: null }),
    notif: remote(null, 'idle'),
    integrations: remote({ catalog: [], connections: [] }),
    vendorTerms: remote(vendorTermsRegister()),
    thresholds: remote(thresholdsRegister()),
    ledger: remote(ledgerRegister()),
    houseCurrency: remote(currencyRegister()),
    // Pre-existing gap, surfaced (not caused) by sketch 109A: no test here
    // ever set `?tab=carrying-cost`, so `houseCarryingCost`'s absence from
    // this fixture never crashed anything — one panel of sixteen was simply
    // never mounted. Rendering all sixteen together makes every register's
    // fixture load-bearing on every test.
    houseCarryingCost: remote(carryingCostRegister()),
    // Sketch 109A additions (2026-09-17): graft B's hours editor and the
    // recommendations digest sender. Both are eager registers now (every
    // register is, since the interview renders all sixteen together), so a
    // fixture that omitted them would crash `HoursSection`/`DigestRow` on
    // `undefined.status` the moment a test mounted the page.
    hours: remote({ restaurantId: 'r1', timezone: 'Europe/Istanbul', operatingHours: null, updatedAt: null }),
    digest: remote({ stated: false, digestEnabled: false, digestHour: 7, digestMinUrgency: 'this_week', recipientEmail: null, lastSentAt: null }),
    houseAskTraining: remote({
      restaurantId: 'r1',
      optedOut: false,
      readable: true,
      reason: null,
      statedAt: null,
      statedBy: null,
    }),
    // ADR 0207 (2026-09-21): Time zone and Mail reading are eager registers
    // on the interview page like every other, so their fixtures are load-
    // bearing on every test that mounts the page.
    houseTimeZone: remote({
      restaurantId: 'r1', zone: 'Europe/Istanbul', unreadZone: null, country: 'TR',
      readable: true, reason: null, statedAt: null, statedBy: null,
    }),
    houseToneScoring: remote({
      restaurantId: 'r1', enabled: false, readable: true, reason: null, statedAt: null, statedBy: null,
    }),
    writer: { busy: null, failed: null, run: vi.fn(), clear: vi.fn() },
    saveFlag, savePrefs, saveNotif,
    saveSender: vi.fn(), sendTestEmail: vi.fn(),
    createIcal: vi.fn(), regenerateIcal: vi.fn(), revokeIcal: vi.fn(),
    setMemberRole: vi.fn(), removeMember: vi.fn(), revokeInvite: vi.fn(), disconnectIntegration: vi.fn(),
    saveVendorTerms, saveThreshold, saveCurrency,
    saveCarryingCost: vi.fn(() => Promise.resolve(true)),
    saveHours: vi.fn(() => Promise.resolve(true)),
    saveDigest: vi.fn(() => Promise.resolve(true)),
    saveAskTraining: vi.fn(() => Promise.resolve(true)),
    saveTimeZone: vi.fn(() => Promise.resolve(true)),
    saveToneScoring: vi.fn(() => Promise.resolve(true)),
    ...over,
  };
}

/* ── The fourth pass's three registers ───────────────────────────────────── */

const saveVendorTerms = vi.fn(() => Promise.resolve(true));
const saveThreshold = vi.fn(() => Promise.resolve(true));
const saveCurrency = vi.fn(() => Promise.resolve(true));

/**
 * The currency readout as `GET /settings/currency` returns it.
 *
 * The default fixture is the state ELEVEN of the fourteen production houses are
 * in as of 2026-09-05: no code recorded, in a country the app's own table can
 * offer a default for. A fixture that started from a recorded code would have
 * let the "not recorded" branch — the whole reason this register exists — go
 * untested.
 */
function currencyRegister(over: Record<string, unknown> = {}) {
  return {
    restaurantId: 'r1',
    code: null,
    country: 'Türkiye',
    readable: true,
    reason: null,
    statedAt: null,
    statedBy: null,
    ...over,
  };
}

/**
 * The carrying-cost readout, shaped exactly as `CarryingCostSection.test.tsx`'s
 * own `reg()` fixture — reused rather than redeclared, per that register's own
 * "stated before it is recorded" rule (nothing is invented as a starting
 * value, so the default fixture is the unanswered state).
 */
function carryingCostRegister(over: Record<string, unknown> = {}) {
  return {
    restaurantId: 'r1',
    percentPerMonth: null,
    basis: null,
    readable: true,
    reason: null,
    statedAt: null,
    statedBy: null,
    ...over,
  };
}

/**
 * A vendor-terms readout shaped exactly as the gateway returns one.
 *
 * Every cell carries a source, because that is the contract the register
 * renders against — a cell with a value and no source must not be
 * constructible, in a fixture any more than in production.
 */
function vendorTermsRegister(over: Record<string, unknown> = {}) {
  return {
    restaurantId: 'r1',
    vendors: [
      {
        providerId: 'p1',
        providerName: 'Anadolu Şarapçılık',
        ordersInWindow: 214,
        lastOrderedAt: THREE_DAYS_AGO,
        deliveryWeekdays: {
          value: [1, 3, 5], source: 'inferred', n: 214, confidence: 'high',
          basis: '214 signed arrivals',
        },
        orderCutoff: {
          value: { time: '14:00', offsetDays: 1 }, source: 'stated',
          statedBy: { userId: 'u9', name: 'Selin Kara' }, statedAt: THREE_DAYS_AGO,
          contradiction: null,
        },
        minimumOrder: {
          value: 2500, source: 'inferred', n: 96, confidence: 'high',
          basis: '96 delivered orders with a cost — the smallest they have ACCEPTED',
        },
        // ADR 0116 dropped `providers.lead_time_days DEFAULT 7` and NULLed every
        // row that carried it, so the server no longer emits the "indistinguishable
        // from the default" reason at all — a NULL is the unasked question and a
        // number is a term. This fixture matches what the gateway returns now.
        leadTimeDays: {
          value: null, source: 'unknown',
          reason: 'no delivered order in the window carries both a request and a delivery date',
        },
        paymentTerms: {
          value: null, source: 'unknown',
          reason: 'no table records when a vendor invoice was raised or settled',
        },
        notes: null,
        statedBy: { userId: 'u9', name: 'Selin Kara' },
        statedAt: THREE_DAYS_AGO,
      },
    ],
    currency: { code: 'TRY', isColumnDefault: false },
    zone: { zone: 'Europe/Istanbul', isColumnDefault: false },
    windowDays: 365,
    sources: {
      providers: { readable: true, reason: null, rows: 1 },
      statedTerms: { readable: true, reason: null, rows: 1 },
      orders: { readable: true, reason: null, rows: 214 },
    },
    ...over,
  };
}

/**
 * The one path that enforces the thresholds — mirrors `ENFORCED_AT` in
 * `apps/api-gateway/src/settings/approval-thresholds.service.ts`. Written out
 * rather than imported, because a web test that imported a gateway constant
 * would pass even if the gateway stopped sending the field.
 */
const ENFORCED_AT =
  'apps/api-gateway/src/procurement/procurement.service.ts approveOrder → assertApprovalAllowed';

function thresholdsRegister(over: Record<string, unknown> = {}) {
  return {
    restaurantId: 'r1',
    thresholds: [
      {
        rule: 'manager_ceiling', enabled: true, amountLimit: 15000, percentLimit: null,
        requiredRole: 'owner',
        setBy: { userId: 'u9', name: 'Deniz Aksoy' }, updatedAt: THREE_DAYS_AGO,
      },
    ],
    policyEmpty: false,
    readable: true,
    reason: null,
    retrospective: {
      counts: [
        { rule: 'manager_ceiling', tested: 118, wouldHaveFired: 23 },
        { rule: 'new_vendor', tested: 118, wouldHaveFired: 4 },
        { rule: 'price_jump', tested: 0, wouldHaveFired: 0 },
      ],
      ordersRead: 118, windowDays: 365, readable: true, reason: null,
      caveat: 'Counted over the last 365 days only.',
    },
    enforcement: {
      // ADR 0116. The register renders its opening sentence from THIS array, so
      // the fixture is the whole difference between the page claiming a gate and
      // the page admitting there is none. `enforcedByNothing()` below drives the
      // other branch.
      enforcedBy: [ENFORCED_AT],
      wouldBeEnforcedAt: ENFORCED_AT,
      note: 'approveOrder reads the order, reads these rules, resolves the actor\'s role and refuses the seal with the rule and the number in words.',
    },
    ...over,
  };
}

function ledgerRegister(over: Record<string, unknown> = {}) {
  return {
    restaurantId: 'r1',
    entries: [
      {
        id: 'a1', occurredAt: THREE_DAYS_AGO, action: 'feature_flag_changed',
        register: 'features', entityType: 'restaurant_feature_flag', entityId: 'r1',
        subject: 'enable_ai_autonomous_send',
        actor: { userId: 'u9', name: 'Deniz Aksoy', email: 'd@example.com' },
        fields: { enable_ai_autonomous_send: { from: false, to: true } },
      },
    ],
    readable: true,
    reason: null,
    oldestAt: THREE_DAYS_AGO,
    recordingSince: '2026-09-03',
    ...over,
  };
}

/**
 * Renders the live URL so the `?tab=` write-back is assertable, not assumed.
 *
 * The fragment is part of it since the collapse: a redirect that reached
 * `/connections` but dropped `#till` would look identical here otherwise, and
 * landing at the top of a long list is exactly the failure the anchors exist to
 * prevent.
 */
function Where() {
  const loc = useLocation();
  return <output data-testid="where">{`${loc.pathname}${loc.search}${loc.hash}`}</output>;
}

function mount(url = '/settings') {
  const view = render(
    <MemoryRouter initialEntries={[url]}>
      <SettingsNext />
      <Where />
    </MemoryRouter>,
  );
  openRows();
  return view;
}

// jsdom carries no layout engine and does not implement `scrollIntoView` at
// all. Sketch 109A's continuous scroll uses it (once, for a `?tab=` deep link,
// and for a contents-column click) — the component itself already guards a
// missing implementation so production degrades safely, but a real function
// here lets these tests assert WHICH element was scrolled to.
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

beforeEach(() => {
  vi.clearAllMocks();
  design.connections = false;
  mock.current = base();
  // `loading: true` is the honest default for a hook this fixture never
  // resolves: `data: null, loading: false, error: null` reads to
  // `CellarRegistersControl` as `!readout` with neither a real error nor a
  // fetch in flight, which is its OWN error branch (`registers-control-error`)
  // — invisible before sketch 109A because Cellar was the only lazily-mounted
  // register on the whole page and no test outside its own two happened to
  // mount it; now that every register renders together it collided with the
  // Features error test's own single `alert`.
  cellar.current = {
    data: null,
    loading: true,
    error: null,
    save: { mutateAsync: vi.fn(), isPending: false, error: null },
    refetch: vi.fn(),
  };
});

describe('SettingsNext — the editorial spine', () => {
  it('opens on a list with one link per setting, and mounts none of them', () => {
    mount();
    const nav = screen.getByRole('navigation', { name: 'Settings' });
    for (const id of IDS) {
      expect(within(nav).getByTestId(`st-row-${id}`)).toHaveAttribute('href', `/settings?tab=${id}`);
    }
    expect(screen.queryByTestId(/^st-section-/)).not.toBeInTheDocument();
    // Where each value is kept, and who recorded it, is still said; it is behind one tap.
    expect(screen.getByText(/\w+ kept for this restaurant, three on your account, one in this browser only/i)).toBeInTheDocument();
    expect(screen.getByText(/also record who changed them/i)).toBeInTheDocument();
    expect(screen.getByText(/The others are not\s+recorded there yet/i)).toBeInTheDocument();
  });

  it('finds a setting by a word in it, and says so when nothing matches', () => {
    mount();
    const search = screen.getByRole('searchbox', { name: 'Find a setting' });
    fireEvent.change(search, { target: { value: 'currency' } });
    expect(screen.getByTestId('st-row-currency')).toBeInTheDocument();
    expect(screen.queryByTestId('st-row-team')).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'zzzz' } });
    expect(screen.getByText('No setting matches “zzzz”.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(screen.getByTestId('st-row-team')).toBeInTheDocument();
  });

  /**
   * The certainty tally (§13.40, founder "Lane answers batch 2" ~09:30Z):
   * "ship the counted sentence now (from data, labelled 'computed here')".
   * `certaintyTally.test.ts` owns the pure-function arithmetic; this is the
   * one integration point proving the real page actually renders it, wired
   * to real `SettingsNextData`, not a mock of `certaintyTally.ts` itself.
   */
  it('shows the certainty tally, computed from the mounted data', () => {
    mount();
    // base(): carrying cost unstated, currency unstated, hours open unstated
    // + timezone manual, digest unstated, notif idle (contributes nothing) —
    // 1 of 5 certainty-stamped rows stated.
    const tally = screen.getByTestId('st-certainty-tally');
    expect(tally).toHaveTextContent('Stated so far: 1 of 5 certainty-stamped settings — computed here.');
  });

  it('the tally count moves with the data it is computed from — not a static string', () => {
    mock.current = base({
      houseCurrency: remote(currencyRegister({ code: 'USD' })), // +1 counted
      notif: remote(notifPrefs()), // +4 rows, all manual once loaded
    });
    mount();
    const tally = screen.getByTestId('st-certainty-tally');
    // 1 (hours timezone) + 1 (currency, now stated) + 4 (notify, now loaded) = 6 of 9.
    expect(tally).toHaveTextContent('Stated so far: 6 of 9 certainty-stamped settings — computed here.');
  });

  it('opens every ?tab= deep link on that one setting, with a way back', () => {
    for (const id of IDS) {
      const view = mount(`/settings?tab=${id}`);
      expect(screen.getByTestId(`st-section-${id}`)).toBeInTheDocument();
      expect(screen.getAllByTestId(/^st-section-/)).toHaveLength(1);
      expect(screen.getByTestId('where')).toHaveTextContent(`/settings?tab=${id}`);
      expect(screen.getByRole('link', { name: 'All settings' })).toHaveAttribute('href', '/settings');
      view.unmount();
    }
  });

  it('opens an old #st-section- anchor as the setting it named', () => {
    mount('/settings#st-section-hours');
    expect(screen.getByTestId('st-section-hours')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/settings?tab=hours');
  });

  it('says a read that answered but could not see the value was not read, on the closed row', () => {
    mock.current = base({ houseCurrency: remote(currencyRegister({ readable: false, reason: 'HTTP 500' })) });
    mount();
    expect(screen.getByTestId('st-row-currency')).toHaveTextContent(/Could not be read/);
    expect(screen.getByTestId('st-row-currency')).not.toHaveTextContent(/Not set/);
    expect(screen.queryByTestId('st-next')).not.toHaveTextContent(/currency/i);
  });

  it('still counts the locations when only the chains read failed or was refused', () => {
    const locations = [{ id: 'b1', name: 'Kaya' }, { id: 'b2', name: 'Moda' }];
    mock.current = base({ locations, chains: remote(null, 'error') });
    const { unmount } = mount();
    expect(screen.getByTestId('st-row-locations')).toHaveTextContent('2 locations · chains could not be read');
    unmount();
    mock.current = base({ locations, chains: remote(null, 'denied') });
    mount();
    expect(screen.getByTestId('st-row-locations')).toHaveTextContent('2 locations · chains not yours to see');
  });

  it('never counts unread invites as none', () => {
    const settled = { houseCurrency: remote(currencyRegister({ code: 'TRY' })), hours: remote({ restaurantId: 'r1', timezone: null, operatingHours: { mon: [] }, updatedAt: null }) };
    const members = [{ userId: 'u1', name: 'Deniz', role: 'owner' }];
    mock.current = base({ ...settled, team: remote({ members, invites: [], invitesDenied: false }) });
    const { unmount } = mount();
    expect(screen.getByTestId('st-next')).toHaveTextContent('Invite your people');
    unmount();
    mock.current = base({ ...settled, team: remote({ members, invites: null, invitesDenied: true }) });
    mount();
    expect(screen.getByTestId('st-row-team')).toHaveTextContent('1 person · invites not shown to you');
    expect(screen.queryByTestId('st-next')).not.toBeInTheDocument();
  });

  it('puts you back on the row you came from', () => {
    mount('/settings?tab=currency');
    fireEvent.click(screen.getByRole('link', { name: 'All settings' }));
    expect(screen.getByTestId('st-row-currency')).toHaveFocus();
  });

  it('carries the mudavym token scope on its own root, and takes a forced ground', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsNext ground="charcoal" />
      </MemoryRouter>,
    );
    const root = container.querySelector('.mudavym');
    expect(root).not.toBeNull();
    expect(root).toHaveAttribute('data-ground', 'charcoal');
  });

  it('sends staff away without pretending the settings are empty', () => {
    mock.current = base({ role: 'staff' });
    mount();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Ask a manager');
    expect(screen.queryByRole('navigation', { name: 'Settings' })).not.toBeInTheDocument();
  });
});

describe('SettingsNext — features', () => {
  const flags = {
    enable_ai_negotiation: true,
    enable_ai_autonomous_send: false,
    mudavym_design_settings: false,
    mudavym_design_calendar: true,
  };

  it('renders one control per ACTIVE flag the gateway returned, grouped as the redesign', () => {
    mock.current = base({ flags: remote(flags) });
    mount('/settings?tab=features');
    fireEvent.click(screen.getByRole('button', { name: 'New page designs · 2' }));
    expect(screen.getByRole('switch', { name: /Calendar — Mudavym design/i })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('switch', { name: /Calendar — Mudavym design/i }));
    expect(saveFlag).toHaveBeenCalledWith('mudavym_design_calendar', false);
  });

  // ADR 0149 row 36 / ADR 0160: `/settings` cleared its sketch review and now
  // resolves the redesign for every house in code (LIVE_PAGES,
  // useMudavymDesign.ts). The column is still returned by the gateway (kept
  // for backward compatibility), but a switch this page's own hook never
  // reads again would be exactly the dead control ADR 0020 forbids.
  it('does not offer a switch for itself once its own page is live for everyone', () => {
    mock.current = base({ flags: remote(flags) });
    mount('/settings?tab=features');
    expect(screen.queryByRole('switch', { name: /Settings — Mudavym design/i })).not.toBeInTheDocument();
    expect(screen.getByText(/live for everyone/i)).toBeInTheDocument();
    expect(screen.getByText(/always opens in the Mudavym design, whatever this switch says/i)).toBeInTheDocument();
    expect(saveFlag).not.toHaveBeenCalledWith('mudavym_design_settings', expect.anything());
  });

  it('gives the house-inbox reader its own row, naming what ON means', () => {
    mock.current = base({ flags: remote({ ...flags, enable_house_inbox_read: false }) });
    mount('/settings?tab=features');
    const toggle = screen.getByRole('switch', { name: /Read this house's mailbox/i });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText(/reads the mail in the account somebody here connected/i)).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(saveFlag).toHaveBeenCalledWith('enable_house_inbox_read', true);
  });

  // 2026-09-05: `PUT /settings/feature-flags` runs `assertCanManageRestaurant`,
  // so the route refuses a member who is neither owner nor manager. The state
  // under test is `role: null` — a role that could not be RESOLVED — because
  // staff never reach this page at all (the gate above it sends them to "Ask a
  // manager"), so a staff fixture would prove nothing about these controls.
  // Disabled, not hidden: a switch you cannot see is one you cannot plan around.
  it('renders every feature control disabled, with the reason, for a non-manager', () => {
    mock.current = base({
      canManage: false,
      role: null,
      flags: remote({ ...flags, enable_house_inbox_read: false }),
    });
    mount('/settings?tab=features');

    fireEvent.click(screen.getByRole('button', { name: 'New page designs · 2' }));
    // Scoped to the Features register: every OTHER register is on screen too
    // now (the interview renders all sixteen together), and several of them —
    // Notifications' doors, for one — are gated by account ownership, not by
    // `canManage`, so a page-wide switch scan would fail on controls this
    // fixture never claimed to disable.
    const featuresSection = screen.getByTestId('st-section-features');
    expect(within(featuresSection).getByText(/Only an owner or a manager of this restaurant may change this/i))
      .toBeInTheDocument();
    for (const sw of within(featuresSection).getAllByRole('switch')) expect(sw).toBeDisabled();
    expect(within(featuresSection).getByRole('button', { name: /Hold to allow AI to send/i })).toBeDisabled();
    // The values stay legible.
    expect(within(featuresSection).getByRole('switch', { name: /Calendar — Mudavym design/i }))
      .toHaveAttribute('aria-checked', 'true');
  });

  it('lists switch-less capabilities without a control', () => {
    mock.current = base({ flags: remote(flags) });
    mount('/settings?tab=features');
    const noSwitch = screen.getAllByText('no switch');
    expect(noSwitch.length).toBeGreaterThan(0);
    // and none of them is a control
    for (const el of noSwitch) expect(el.tagName).not.toBe('BUTTON');
  });

  it('grants autonomous sending only through the hold ceremony, never a toggle', () => {
    mock.current = base({ flags: remote(flags) });
    mount('/settings?tab=features');
    expect(screen.queryByRole('switch', { name: /Send AI replies without my approval/i })).not.toBeInTheDocument();
    const hold = screen.getByRole('button', { name: /Hold to allow AI to send/i });
    // Keyboard path: arm, then confirm.
    fireEvent.keyDown(hold, { key: 'Enter' });
    expect(saveFlag).not.toHaveBeenCalled();
    fireEvent.keyDown(hold, { key: 'Enter' });
    expect(saveFlag).toHaveBeenCalledWith('enable_ai_autonomous_send', true);
  });

  it('revokes autonomous sending with one plain button — the cheap direction', () => {
    mock.current = base({ flags: remote({ ...flags, enable_ai_autonomous_send: true }) });
    mount('/settings?tab=features');
    fireEvent.click(screen.getByRole('button', { name: /Stop sending on its own/i }));
    expect(saveFlag).toHaveBeenCalledWith('enable_ai_autonomous_send', false);
  });

  it('says a failed read in words, and never as an empty register', () => {
    mock.current = base({ flags: remote(null, 'error') });
    mount('/settings?tab=features');
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/could not be read/i);
    expect(alert).toHaveTextContent(/this is not an empty register/i);
    // Scoped: every register is on the page together, so a switch elsewhere
    // must not count here.
    expect(within(screen.getByTestId('st-section-features')).queryByRole('switch')).not.toBeInTheDocument();
  });

  it('says a refusal is a refusal', () => {
    mock.current = base({ chains: remote(null, 'denied') });
    mount('/settings?tab=locations');
    expect(screen.getByText(/Chains were not opened for your role/i)).toBeInTheDocument();
  });
});

// BLOCKER, found 2026-09-18 and fixed here: `Register` (`SectionKit.tsx`)
// used to treat `remote.data === null` as a failed read regardless of
// `status` — but `sender` legitimately resolves to `null` on a SUCCESSFUL
// read when this restaurant has never set a sign-off (`useSettingsNextData.ts`
// — `.find(...) ?? null`). Every other test in this file gives `sender` a
// real row (see the fixture's own comment above) specifically to dodge this
// bug; this block is the one that actually mounts the state the bug was in,
// so it would fail against the pre-fix `Register`.
describe('SettingsNext — a house with no sign-off yet is not a failed read', () => {
  it('reads "nothing is on file yet", never "could not be read"', () => {
    mock.current = base({ sender: remote(null) });
    mount('/settings?tab=email');
    const section = screen.getByTestId('st-section-email');
    expect(within(section).getByText(/nothing is on file yet/i)).toBeInTheDocument();
    expect(within(section).queryByText(/could not be read/i)).not.toBeInTheDocument();
    expect(within(section).queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('SettingsNext — provenance and unknowns', () => {
  it('dates a setting the gateway dates, and em-dashes one it does not', () => {
    mock.current = base({ notif: remote(notifPrefs({ updatedAt: THREE_DAYS_AGO })) });
    mount('/settings?tab=notifications');
    expect(screen.getAllByText(/kept · your account/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/3 days ago/).length).toBeGreaterThan(0);

    // The features register has no changed-at column at all — em dash, with the
    // reason, and never a fabricated "just now".
    mock.current = base({ flags: remote({ enable_ai_negotiation: true, enable_ai_autonomous_send: false }) });
    mount('/settings?tab=features');
    const dashes = screen.getAllByText(/— the settings row has no changed-at column/);
    expect(dashes.length).toBeGreaterThan(0);
    expect(screen.queryByText(/changed · just now/)).not.toBeInTheDocument();
  });

  it('shows a preference nothing reads as a record, with no switch', () => {
    mock.current = base({
      notif: remote(notifPrefs({
        categories: { inventory: true, orders: false, calendar: true, system: true, ai: true },
      })),
    });
    mount('/settings?tab=notifications');
    // Said in the house's words; the file citations stay in a code comment
    // (push is a real switch now, read by the phone leg).
    expect(screen.queryByText(/push-gate|push-is-not-resolved-here|notification_agent\.py/)).not.toBeInTheDocument();
    // Email and SMS are real, so they keep their switches.
    expect(screen.getByRole('switch', { name: /Email notifications/i })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /SMS notifications/i })).toBeInTheDocument();
    // The category that is off is shown as a stored value, not as a switch.
    expect(screen.getAllByText('stored: off').length).toBe(1);
    // Four categories on; push is no longer a stored-only record (it has a switch).
    expect(screen.getAllByText('stored: on').length).toBe(4);
  });

  it('gives push a real switch, because the phone leg now reads it (QA round 4 B1)', () => {
    // It rendered as a dead record ("Nothing in the product sends a push
    // notification") while the gateway pushed through Expo and ignored it.
    // `push/push-gate.ts` reads `push_enabled` now, so the switch is real.
    mock.current = base({ notif: remote(notifPrefs({ push: true })) });
    mount('/settings?tab=notifications');
    expect(screen.queryByText(/Nothing in the product sends a push notification/i)).not.toBeInTheDocument();
    const toggle = screen.getByRole('switch', { name: /^Push notifications$/i });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);
    expect(saveNotif).toHaveBeenCalledWith('push', { push: false });
    expect(screen.getByText(/critical alerts included/i)).toBeInTheDocument();
    // Audit follow-up: three gateway pushes read no preference
    // (team/notes.service.ts, schedule.service.ts, team.service.ts call
    // push.sendToUsers directly), so the copy names them rather than
    // promising the switch covers every push.
    expect(
      screen.getByText(
        /does not yet cover three pushes: a note from your manager, a shift offer asking you to cover, and the notice that someone left the team still reach your phone with it off/i,
      ),
    ).toBeInTheDocument();
  });

  it('keeps a real switch on quiet hours, because the alerting agent reads it', () => {
    // The audit's BLOCKER 1: the first pass rendered this as a dead record on a
    // three-runtime grep. `notification_agent._is_quiet_hours` reads the very
    // row this page writes, so removing the control was a capability loss
    // justified by an unchecked claim.
    mock.current = base({
      notif: remote(notifPrefs({ quietHours: { enabled: true, startTime: '23:00', endTime: '07:00' } })),
    });
    mount('/settings?tab=notifications');
    const toggle = screen.getByRole('switch', { name: /^Quiet hours$/i });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    // The window itself is editable only while the switch is on.
    expect(screen.getByLabelText(/Quiet hours start/i)).toHaveValue('23:00');
    fireEvent.click(toggle);
    expect(saveNotif).toHaveBeenCalledWith('quiet.enabled', {
      quietHours: { enabled: false, startTime: '23:00', endTime: '07:00' },
    });
    // And it is honest about the half that does NOT honour it.
    expect(screen.getByText(/consult this window and sends on its own clock/i)).toBeInTheDocument();
    // Audit follow-up: only the phone leg reads the window on the house's
    // clock; the agent reads `datetime.now()` (notification_agent.py:1539).
    // The copy must not claim the whole window is on the house's clock, and
    // it names the direct pushes that ignore the window, the crew broadcast
    // included (team.controller.ts `wants()` reads the push switch only).
    expect(screen.queryByText(/Read on this house’s clock/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(/judges the window on its server’s clock, not yet on this house’s/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /A crew broadcast from your manager, a note from your manager, a shift offer and the notice that someone left the team are still pushed\s+inside the window/i,
      ),
    ).toBeInTheDocument();
  });

  it('says what each date is a date OF — granted for access, issued for an invite', () => {
    mock.current = base({
      team: remote({
        members: [{ user_id: 'u1', role: 'owner', users: { name: 'Deniz', email: 'd@x.com' }, created_at: THREE_DAYS_AGO }],
        invites: [{ id: 'i1', code: 'ABC123', role: 'manager', expires_at: new Date(Date.now() + 5 * 86_400_000).toISOString(), created_at: THREE_DAYS_AGO }],
        invitesDenied: false,
      }),
    });
    mount('/settings?tab=team');
    expect(screen.getByText(/granted · 3 days ago/i)).toBeInTheDocument();
    expect(screen.getByText(/issued · 3 days ago/i)).toBeInTheDocument();
    // "granted" is not "changed", and the row says where a change WOULD be filed.
    expect(screen.getByText(/no column records a later change to this access/i)).toBeInTheDocument();
    expect(screen.getByText(/before\s+and after, under What changed here/)).toBeInTheDocument();
    // In house words: no table or action name on screen.
    expect(screen.queryByText(/member_role_changed|system_audit_log/)).toBeNull();
  });

  it('shows the chain and branch dates the gateway now returns', () => {
    mock.current = base({
      chains: remote([{ id: 'c1', name: 'Harbour Group', updated_at: THREE_DAYS_AGO }]),
      locations: [
        { id: 'r1', name: 'Kadikoy', city: 'Istanbul', chain_id: 'c1', chain_name: 'Harbour Group', updated_at: THREE_DAYS_AGO },
        { id: 'r2', name: 'Besiktas', city: null, chain_id: null, chain_name: null },
      ],
    });
    mount('/settings?tab=locations');
    // One for the chain, one for the branch that carries a date.
    expect(screen.getAllByText(/changed · 3 days ago/i).length).toBe(2);
    // The branch with no date on it gets an em dash naming why — never a
    // substituted date, and never the other branch's.
    expect(screen.getByText(/reached your session without one/i)).toBeInTheDocument();
  });

  it('opens the invite sheet on arrival from the first-menu page (?invite=1), and not otherwise', () => {
    mount('/settings?tab=team&invite=1');
    expect(screen.getByTestId('invite-sheet')).toBeInTheDocument();
  });

  it('leaves the invite sheet shut without ?invite=1', () => {
    mount('/settings?tab=team');
    expect(screen.queryByTestId('invite-sheet')).toBeNull();
  });

  it('does not fabricate an empty roster out of a failed read', () => {
    mount('/settings?tab=team');
    expect(screen.getByText(/either a branch with nobody on it/i)).toBeInTheDocument();
  });

  it('says out loud that the measurement register never leaves this browser', () => {
    mount('/settings?tab=measurement');
    expect(screen.getAllByText(/Kept in this browser only/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/kept · this browser/i).length).toBeGreaterThan(0);
  });

  it('does not promise the calendar feed subscribes anywhere', () => {
    mount('/settings?tab=calendar');
    expect(screen.getByText(/No external calendar app has been observed subscribing/i)).toBeInTheDocument();
    expect(screen.getByText('Untested')).toBeInTheDocument();
  });

  it('never shows an address the read did not issue — the link is shown once (ADR 0111, 2026-09-21)', () => {
    mount('/settings?tab=calendar');
    // Round 6t, "Show once": the same sentence every surface uses.
    expect(screen.getByText(/shown only once, when it is made.*“Get a new link” makes a new address/i)).toBeInTheDocument();
    expect(screen.queryByText(/api\/v1\/calendar\/feed/)).toBeNull();
  });

  it('shows the address marked as a secret in the moment after it was made', () => {
    const address = `https://api.mudavym.test/api/v1/calendar/feed/${'e'.repeat(64)}.ics`;
    mock.current = base({ icalIssued: address });
    mount('/settings?tab=calendar');
    expect(screen.getByText(address)).toHaveAttribute('data-secret', 'credential');
  });

  it('arms "Get a new link" before it fires', () => {
    const regenerateIcal = vi.fn();
    mock.current = base({ regenerateIcal });
    mount('/settings?tab=calendar');
    fireEvent.click(screen.getAllByRole('button', { name: /^Get a new link$/ }).at(-1)!);
    expect(regenerateIcal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Yes, make a new link/i }));
    expect(regenerateIcal).toHaveBeenCalled();
  });

  it('arms "Stop my link" before it fires', () => {
    const revokeIcal = vi.fn();
    mock.current = base({ revokeIcal });
    mount('/settings?tab=calendar');
    fireEvent.click(screen.getAllByRole('button', { name: /^Stop my link$/ }).at(-1)!);
    expect(revokeIcal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Yes, stop my link/i }));
    expect(revokeIcal).toHaveBeenCalled();
  });

  it('no link yet: only "Connect my calendar", and the switched-off house link is named — the GET never minted it', () => {
    const createIcal = vi.fn();
    const none = {
      connected: false, createdAt: null, issuedAt: null, lastFetchedAt: null, role: 'manager',
      scope: 'Your link shows the house calendar and every shift.', categories: null,
      canPickCategories: false, areasModelled: false, houseLinkRetired: true,
    };
    mock.current = base({ ical: remote(none), createIcal });
    mount('/settings?tab=calendar');
    expect(screen.getByText(/shared calendar link for this house was switched off/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Get a new link$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Stop my link$/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Connect my calendar$/ }));
    expect(createIcal).toHaveBeenCalled();
  });

  it('mounts the cellar rebuild’s own register control rather than a second copy', () => {
    cellar.current = {
      ...cellar.current,
      loading: false,
      data: {
        restaurantId: 'r1',
        registers: [
          { id: 'wines', carried: true, decidedBy: 'confirmed', confidence: 'high', basis: '1,284 bottles in the books.', evidence: { inventoryRows: 1284, menuRows: 96, catalogueRows: 0, nameOnly: false }, needsEvidence: false },
          { id: 'whiskey', carried: false, decidedBy: 'inferred', confidence: 'low', basis: 'The books suggest this.', evidence: { inventoryRows: 0, menuRows: 38, catalogueRows: 0, nameOnly: true }, needsEvidence: false },
        ],
        carried: ['wines'],
        decidedBy: 'mixed',
        awaitingConfirmation: false,
        needsEvidence: [],
        sources: {
          answers: { readable: true, reason: null, rows: 2 },
          inventory: { readable: true, reason: null, rows: 1284 },
          menu: { readable: true, reason: null, rows: 96 },
          cocktails: { readable: true, reason: null, rows: 0 },
          catalogue: { readable: true, reason: null, rows: 0 },
        },
        unmappedKinds: {},
        unmappedCatalogueTypes: {},
      },
    };
    mount('/settings?tab=cellar');
    expect(screen.getByRole('heading', { level: 1, name: 'Drinks you carry' })).toBeInTheDocument();
    expect(screen.getByTestId('registers-control')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /Wines register/i })).toHaveAttribute('aria-checked', 'true');
    // Settings supplies the settings-shaped facts around it, and does not
    // invent a date the readout does not carry.
    expect(screen.getByText(/No date is kept for each answer/i)).toBeInTheDocument();
  });

  it('says a failed cellar readout in words, never as seven registers switched off', () => {
    cellar.current = { ...cellar.current, loading: false, data: null, error: 'HTTP 500' };
    mount('/settings?tab=cellar');
    const section = screen.getByTestId('st-section-cellar');
    const alert = within(section).getByRole('alert');
    expect(alert).toHaveTextContent(/could not be read/i);
    expect(alert).toHaveTextContent(/it is\s*unread/i);
    // Gazetteer-measure toggles still draw (including "Registers carried");
    // the unread claim is the register switches, labelled "Wines register".
    expect(within(section).queryByRole('switch', { name: / register$/i })).not.toBeInTheDocument();
  });

  it('names the off-library measure as the cellar tile does — rows with no wine-library link (ADR 0293)', () => {
    // The founder, 2026-10-05: "Rename, small follow-up (Recommended)". The
    // switch and the cellar tile read the same words; the id is unchanged.
    mount('/settings?tab=cellar');
    const section = screen.getByTestId('st-section-cellar');
    expect(within(section).getByRole('switch', { name: 'Carried, not in the wine library' })).toHaveAttribute('aria-checked', 'true');
    expect(within(section).queryByText('Carried but off this read')).not.toBeInTheDocument();
  });

  it('stamps no client-side date on the POS connector', () => {
    // Audit NIT 8: the first pass wrote `new Date()` into the stored blob and
    // read it back as provenance. The row now carries the record's own date.
    mock.current = base({
      prefs: remote({ preferences: { posConfig: { activeProvider: 'toast' } }, updatedAt: THREE_DAYS_AGO }),
      pos: remote({
        providers: { summary: { total: 1, byTier: {}, byStatus: {} }, providers: [{ key: 'toast', name: 'Toast', status: 'live', authModel: 'oauth_2', docsUrl: null }] },
        status: null,
        statusError: null,
      }),
    });
    mount('/settings?tab=pos');
    expect(screen.getByText(/shared with every other setting kept on your account/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/POS connector/i), { target: { value: 'toast' } });
    expect(savePrefs).toHaveBeenCalledWith('pos', { posConfig: { activeProvider: 'toast' } });
  });
});

/**
 * THE FOURTH PASS — the three registers the founder asked to be built for real.
 *
 * Every test below pins the OPPOSITE of the plausible wrong behaviour, because
 * each of these registers has a shape that would look right while lying:
 *
 *  - a lead time of "7 days" read straight off `providers.lead_time_days`,
 *    which is that column's DEFAULT and therefore proves nothing;
 *  - an inferred cutoff printed as a time rather than as the bracket the
 *    evidence actually supports;
 *  - an inferred "minimum" printed as a minimum rather than as the upper bound
 *    it is;
 *  - a threshold register that lets an owner believe a ceiling is holding when
 *    nothing in the gateway reads it;
 *  - an audit trail whose empty list reads as "nobody changed anything" rather
 *    than "recording started on this date".
 */
describe('SettingsNext — vendor terms', () => {
  it('renders an unknown lead time as an em dash with the reason beside it', () => {
    mount('/settings?tab=vendor-terms');
    expect(screen.getByRole('heading', { level: 1, name: 'Vendor terms' })).toBeInTheDocument();
    // ADR 0116 dropped the column default, so the gateway no longer emits the
    // "indistinguishable from the default" reason at all — an unknown lead time
    // now says why the INFERENCE could not run. The em dash and the reason
    // beside it are what this test is really for; the reason's wording moved.
    expect(screen.queryByText('7 days')).not.toBeInTheDocument();
    const cells = screen.getAllByText('—');
    expect(cells.length).toBeGreaterThan(0);
    expect(
      screen.getByTitle(/no delivered order in the window carries both a request and a delivery date/i),
    ).toBeInTheDocument();
    // And the old escape hatch is gone from the page's copy.
    expect(screen.queryByTitle(/column default \(providers\.lead_time_days\)/i)).not.toBeInTheDocument();
  });

  it('shows a stated cutoff with the day it closes on, and names who said so', () => {
    mount('/settings?tab=vendor-terms');
    expect(screen.getByText('14:00, the day before')).toBeInTheDocument();
    expect(screen.getByTitle(/stated/i)).toBeInTheDocument();
  });

  it('states an inferred minimum as an upper bound, never as the minimum', () => {
    mount('/settings?tab=vendor-terms');
    // The leading ≤ is the whole claim: every order in the books is one the
    // vendor accepted, so the smallest proves the floor is at most that.
    expect(screen.getByText(/≤/)).toBeInTheDocument();
    expect(
      screen.getByText(/smallest order the vendor accepted, so the floor is at most that/i),
    ).toBeInTheDocument();
  });

  it('carries the receipt count and the confidence on every inferred cell', () => {
    mount('/settings?tab=vendor-terms');
    expect(screen.getByText('inferred · 214 · high')).toBeInTheDocument();
    expect(screen.getByText('inferred · 96 · high')).toBeInTheDocument();
  });

  it('marks the closed row of a vendor whose orders contradict what was stated, and only that one', () => {
    const [vendor] = vendorTermsRegister().vendors;
    const clash = 'the last 40 deliveries landed on Wednesday';
    mock.current = base({
      vendorTerms: remote(vendorTermsRegister({
        vendors: [
          vendor,
          { ...vendor, providerId: 'p2', providerName: 'Ege Balık', deliveryWeekdays: { value: [2, 5], source: 'stated', contradiction: clash } },
        ],
      })),
    });
    const { unmount } = mount('/settings?tab=vendor-terms');
    const row = (name: RegExp) => screen.getByRole('button', { name });
    expect(row(/Ege Balık/)).toHaveTextContent('Closes 14:00, the day before · orders disagree');
    expect(row(/Ege Balık/).querySelector('.hl-state')).toHaveAttribute('data-tone', 'warn');
    expect(row(/Anadolu/)).not.toHaveTextContent(/disagree/);
    expect(row(/Anadolu/).querySelector('.hl-state')).toHaveAttribute('data-tone', 'plain');
    expect(screen.getByText(clash)).toBeInTheDocument();
    unmount();
    mount();
    expect(screen.getByTestId('st-row-vendor-terms')).toHaveTextContent('2 of 2 vendors stated · orders disagree with 1');
    expect(screen.getByTestId('st-row-vendor-terms').querySelector('.hl-state')).toHaveAttribute('data-tone', 'warn');
  });

  it('says the stated-terms book could not be READ rather than showing nothing stated', () => {
    mock.current = base({
      vendorTerms: remote(
        vendorTermsRegister({
          sources: {
            providers: { readable: true, reason: null, rows: 1 },
            statedTerms: { readable: false, reason: 'the table is not present on this database', rows: null },
            orders: { readable: true, reason: null, rows: 214 },
          },
        }),
      ),
    });
    mount('/settings?tab=vendor-terms');
    expect(
      screen.getByText(/book of stated terms could not be read/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/not\s+a house that has stated nothing/i)).toBeInTheDocument();
  });

  it('sends ONLY the field the person touched — an untouched field is absent, not null', async () => {
    mount('/settings?tab=vendor-terms');
    // Scoped: DigestRow's own "Record" button (sketch 109A) shares the exact
    // label, since every register is on the page together now.
    const section = screen.getByTestId('st-section-vendor-terms');
    fireEvent.click(within(section).getByRole('button', { name: 'Record' }));
    fireEvent.change(screen.getByLabelText(/Closes at/i), { target: { value: '11:30' } });
    fireEvent.click(within(section).getByRole('button', { name: /Record what they said/i }));
    expect(saveVendorTerms).toHaveBeenCalledTimes(1);
    const [providerId, body] = saveVendorTerms.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(providerId).toBe('p1');
    expect(body).toEqual({ orderCutoffTime: '11:30' });
    // The gateway reads an explicit null as "withdraw the statement", so an
    // untouched field must never appear in the payload at all.
    expect(Object.keys(body)).not.toContain('deliveryWeekdays');
    expect(Object.keys(body)).not.toContain('paymentTerms');
  });

  it('does not seed the editor from an inference — a guess must not become the house’s word', () => {
    mount('/settings?tab=vendor-terms');
    const section = screen.getByTestId('st-section-vendor-terms');
    fireEvent.click(within(section).getByRole('button', { name: 'Record' }));
    // Delivery weekdays are INFERRED for this vendor, so no day is pressed and
    // the button that would record them stays inert until somebody chooses.
    const monday = within(section).getByRole('button', { name: 'Monday' });
    expect(monday).toHaveAttribute('aria-pressed', 'false');
    expect(within(section).getByRole('button', { name: /Record what they said/i })).toBeDisabled();
  });
});

describe('SettingsNext — approval thresholds', () => {
  /**
   * REGRESSION OF ADR 0116, inverted rather than deleted.
   *
   * This used to assert "Nothing stops an order yet", which was true for two
   * passes. What matters is not which sentence the page shows but that it shows
   * the one the SERVER's `enforcement.enforcedBy` implies — the field is
   * measured, so the page tells the truth in both directions without either
   * sentence being authored for the state it describes. Both branches are
   * tested; testing only one would let the page hard-code either claim.
   */
  it('says it is ENFORCED, in the house\'s words, without printing the code path', () => {
    mount('/settings?tab=thresholds');
    expect(screen.getByText(/Enforced\./i)).toBeInTheDocument();
    expect(screen.getByText(/Every order is checked against these rules before it can be sealed/i)).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(ENFORCED_AT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).not.toBeInTheDocument();
    expect(screen.queryByText(/Nothing stops an order yet/i)).not.toBeInTheDocument();
  });

  it('goes BACK to admitting nothing stops an order if the gate is ever removed', () => {
    mock.current = base({
      thresholds: remote(
        thresholdsRegister({
          enforcement: {
            enforcedBy: [],
            wouldBeEnforcedAt: ENFORCED_AT,
            note: 'approveOrder writes status without consulting a role or an amount.',
          },
        }),
      ),
    });
    mount('/settings?tab=thresholds');
    expect(screen.getByText(/Nothing stops an order yet/i)).toBeInTheDocument();
    expect(screen.queryByText(/^Enforced\.$/)).not.toBeInTheDocument();
  });

  it('lets an owner or manager set a rule', () => {
    mount('/settings?tab=thresholds');
    expect(screen.getAllByRole('button', { name: /Set it|Change it/ })[0]).not.toBeDisabled();
    expect(screen.queryByText(/Only an owner or a manager/i)).not.toBeInTheDocument();
  });

  it('DISABLES the editor for a role that could not be read, with the reason in words', () => {
    // The founder's call: "only certain high tier like manager or owner can
    // adjust it". The server refuses either way (`threshold-writes-are-role-
    // gated.spec.ts`, 7 cases); this is the courtesy half.
    //
    // The state under test is `role: null` — a person whose role could not be
    // RESOLVED, which `AuthContext` produces both when `/auth/me/role` fails and
    // when the person has no access row. It is deliberately not `role: 'staff'`:
    // staff never reach this page at all (`SettingsNext.tsx:142` sends them to
    // "Ask a manager"), so a staff fixture would have tested the gate above it
    // and proved nothing about this control. An unresolved role IS reachable,
    // and it is the case that matters — a role nobody could read must not be
    // able to raise a ceiling.
    //
    // Disabled, not hidden: the rule and its number stay legible, because a
    // limit you cannot see is one you cannot plan around.
    mock.current = base({ canManage: false, role: null });
    mount('/settings?tab=thresholds');

    expect(screen.getAllByText(/Only an owner or a manager of this restaurant may set a threshold/i)[0])
      .toBeInTheDocument();
    for (const b of screen.getAllByRole('button', { name: /Set it|Change it/ })) {
      expect(b).toBeDisabled();
    }
    // The rule and its number are still on the page.
    expect(screen.getByText('23 of 118')).toBeInTheDocument();
  });

  it('staff never see the register at all — the page gate is above this control', () => {
    // Stated so the test above cannot be misread as "staff see a disabled
    // editor". They see "Ask a manager" and no register.
    mock.current = base({ canManage: false, role: 'staff' });
    mount('/settings?tab=thresholds');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Ask a manager');
    expect(screen.queryByText(/Only an owner or a manager of this restaurant may set a threshold/i))
      .not.toBeInTheDocument();
  });

  it('shows how often each rule WOULD have fired, with its denominator', () => {
    mount('/settings?tab=thresholds');
    expect(screen.getByText('23 of 118')).toBeInTheDocument();
    expect(screen.getByText('4 of 118')).toBeInTheDocument();
  });

  it('names who set a rule and when', () => {
    mount('/settings?tab=thresholds');
    expect(screen.getByText(/set by Deniz Aksoy · 3 days ago/i)).toBeInTheDocument();
  });

  const ceiling = () => screen.getByText(/^over .*15,000/).textContent;

  it('says no currency is recorded only when the read answered with none', () => {
    mount('/settings?tab=thresholds');
    expect(ceiling()).toContain('over 15,000, no currency recorded, — an owner must sign');
  });

  it.each([
    ['failed', remote(null, 'error')],
    ['was refused', remote(null, 'denied')],
    ['answered that the row could not be read', remote(currencyRegister({ readable: false, reason: 'HTTP 500' }))],
  ])('says the currency could not be read when that read %s', (_how, houseCurrency) => {
    mock.current = base({ houseCurrency });
    mount('/settings?tab=thresholds');
    expect(ceiling()).toContain('over 15,000, currency could not be read, — an owner must sign');
  });

  it.each(['idle', 'loading'] as const)('claims nothing about the currency while its read is %s', (status) => {
    mock.current = base({ houseCurrency: remote(null, status) });
    mount('/settings?tab=thresholds');
    expect(ceiling()).toContain('over 15,000 — an owner must sign');
  });

  it('distinguishes a house that set no rule from one that chose "anyone, any amount"', () => {
    mock.current = base({
      thresholds: remote(thresholdsRegister({ thresholds: [], policyEmpty: true })),
    });
    mount('/settings?tab=thresholds');
    expect(screen.getByText(/No rule is set/i)).toBeInTheDocument();
    expect(screen.getByText(/not the same as choosing/i)).toBeInTheDocument();
  });

  it('refuses to set a rule with no number, rather than writing one that cannot fire', () => {
    mock.current = base({
      thresholds: remote(thresholdsRegister({ thresholds: [], policyEmpty: true })),
    });
    mount('/settings?tab=thresholds');
    // Both the amount rule and the percent rule say it, and both are refused.
    expect(screen.getAllByText(/A rule with no number cannot fire/i)).toHaveLength(2);
    const setButtons = screen.getAllByRole('button', { name: /Set it/i });
    expect(setButtons).toHaveLength(3);
    // Two of the three need a number and are refused without one; the
    // first-order rule needs none and stays settable.
    expect(setButtons.filter((b) => (b as HTMLButtonElement).disabled)).toHaveLength(2);
  });

  it('records a changed ceiling through the writer', () => {
    mount('/settings?tab=thresholds');
    const amount = screen.getByDisplayValue('15000');
    fireEvent.change(amount, { target: { value: '20000' } });
    fireEvent.click(screen.getAllByRole('button', { name: /Change it/i })[0]);
    expect(saveThreshold).toHaveBeenCalledWith('manager_ceiling', {
      enabled: true,
      amountLimit: 20000,
      percentLimit: null,
      requiredRole: 'owner',
    });
  });
});

describe('SettingsNext — the settings record', () => {
  it('ends a line at a person, and shows what the value was before', () => {
    mount('/settings?tab=ledger');
    expect(screen.getByRole('heading', { level: 1, name: 'What changed here' })).toBeInTheDocument();
    expect(screen.getByText('Feature: enable_ai_autonomous_send')).toBeInTheDocument();
    expect(screen.getByText('Deniz Aksoy')).toBeInTheDocument();
    expect(screen.getByText('off')).toBeInTheDocument();
    expect(screen.getByText('on')).toBeInTheDocument();
  });

  it('says when recording began, so an empty list is not read as a quiet house', () => {
    mock.current = base({
      ledger: remote(ledgerRegister({ entries: [], oldestAt: null })),
    });
    mount('/settings?tab=ledger');
    expect(screen.getByText(/2026-09-03/)).toBeInTheDocument();
    expect(screen.getByText(/left no row and\s+cannot be recovered/i)).toBeInTheDocument();
    expect(screen.getByText(/it is empty, not unreadable/i)).toBeInTheDocument();
  });

  it('says an unreadable log could not be READ, not that nothing changed', () => {
    mock.current = base({
      ledger: remote(ledgerRegister({ entries: [], readable: false, reason: 'connection reset' })),
    });
    mount('/settings?tab=ledger');
    expect(screen.getByRole('alert')).toHaveTextContent(/could not be read — connection reset/i);
    expect(screen.getByText(/not a house where nothing has changed/i)).toBeInTheDocument();
  });

  it('names the registers whose changes it does NOT cover, so their silence means nothing', () => {
    mount('/settings?tab=ledger');
    // Scoped: every named register is ALSO its own heading elsewhere on the
    // page now (e.g. "Email sign-off" is both this list's item and its own
    // register's `<h3>`), since the interview renders all sixteen together.
    const section = screen.getByTestId('st-section-ledger');
    expect(within(section).getByText(/A change made in one of these eight is not logged here yet/i)).toBeInTheDocument();
    for (const label of ['Email sign-off', 'Locations & chains', 'Cellar registers']) {
      expect(within(section).getByText(new RegExp(`^${label}, `))).toBeInTheDocument();
    }
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   THE COLLAPSE, 2026-09-04 — "Move the registers and collapse the four tabs."

   ADR 0114 justified `/connections` on a surface count that FELL; until this
   landed it had risen — a new route PLUS fourteen tabs. Fourteen become eleven
   registers and one line out.

   Every test above runs with the flag OFF and is unchanged, which is this
   pass's proof that production is untouched. These flip it.
   ═══════════════════════════════════════════════════════════════════════════ */

describe('the collapse — four connection tabs become one line', () => {
  beforeEach(() => {
    design.connections = true;
  });

  it('drops exactly the four connection settings, keeps the rest, and links to where they went', () => {
    mount();
    const nav = screen.getByRole('navigation', { name: 'Settings' });
    for (const gone of ['services', 'email', 'pos', 'calendar']) {
      expect(within(nav).queryByTestId(`st-row-${gone}`)).not.toBeInTheDocument();
    }
    for (const { id } of sectionsFor(true)) {
      expect(within(nav).getByTestId(`st-row-${id}`)).toBeInTheDocument();
    }
    expect(within(nav).getByRole('link', { name: /^Connections/ })).toHaveAttribute('href', '/connections');
  });

  it('finds the connections row by the four words people used for it', () => {
    mount();
    for (const word of ['POS', 'email', 'calendar', 'services']) {
      fireEvent.change(screen.getByRole('searchbox', { name: 'Find a setting' }), { target: { value: word } });
      expect(screen.getByRole('link', { name: /^Connections/ })).toBeInTheDocument();
    }
  });

  it('sends every one of the four `?tab=` deep links to its own register, not to the top', () => {
    for (const [tab, anchor] of [
      ['services', 'grants'],
      ['pos', 'till'],
      ['email', 'sender'],
      ['calendar', 'feed'],
    ] as const) {
      const view = mount(`/settings?tab=${tab}`);
      expect(screen.getByTestId('where')).toHaveTextContent(`/connections#${anchor}`);
      view.unmount();
    }
  });

  it('recognises a collapsed id rather than silently opening the default register', () => {
    // The ids stay in `SECTION_IDS` for exactly this reason. Dropping them
    // would make `?tab=pos` an unrecognised parameter, and an unrecognised
    // parameter opens Team — a bookmark quietly changing what it opens.
    const view = mount('/settings?tab=pos');
    expect(screen.getByTestId('where')).toHaveTextContent('/connections#till');
    view.unmount();
  });

  it('keeps the four tabs when the route does not exist', () => {
    design.connections = false;
    const view = mount('/settings?tab=pos');
    expect(screen.getByTestId('st-section-pos')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/settings?tab=pos');
    view.unmount();
    mount();
    for (const id of ['services', 'pos', 'email', 'calendar']) {
      expect(screen.getByTestId(`st-row-${id}`)).toBeInTheDocument();
    }
    expect(screen.queryByRole('link', { name: /^Connections/ })).not.toBeInTheDocument();
  });
});
