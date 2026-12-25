/**
 * CalendarNext render contract.
 *
 * Two things are under test and nothing else: the founder's KEEP verdict
 * ("I really prefer the new version") kept whole — Month / Week / Day / Agenda,
 * drag to move, click an empty slot to create, full editing, custom types,
 * vendor links, the command-palette deep link — and the honesty rules: an
 * unread register says so in words, an unknown is an em dash, a control with
 * no backend is disabled with a reason, and the thing that is deliberately not
 * built (the meeting memo) is genuinely absent.
 *
 * The data hook is mocked; the components are the real ones.
 */

import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';

const state = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock('./useCalendarNextData', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./useCalendarNextData')>();
  return { ...actual, useCalendarNextData: () => state.current };
});

// MeetingNotePanel (always mounted, `open` merely gates its content) reads
// `useDayNotes` for its "already recorded" line, and the page reads
// `useDayNotesInRange` to keep meetings that already carry a note off the
// "without a note" list (2026-09-21, calendar_day_notes). `notesRange.current`
// is what that range read answers; by default it answered, with no notes.
const notesRange = vi.hoisted(() => ({
  current: { data: [] as unknown[] | undefined, isError: false, error: null as unknown },
}));
vi.mock('@/hooks/queries', () => ({
  useDayNotes: () => ({ data: [], isLoading: false }),
  useDayNotesInRange: () => notesRange.current,
}));

/* The caller's own calendar link (ADR 0111, 2026-09-21). Its behaviour —
   read on open, make only on a click — is `CalendarLinkSheet.test.tsx`'s;
   here it is a fixed state so the page renders without a gateway. */
const calLink = vi.hoisted(() => ({
  current: {
    link: null as null | Record<string, unknown>,
    loading: false,
    readError: null,
    justIssued: null,
    alreadyMade: false,
    busy: null,
    actError: null,
    connect: async () => {},
    renew: async () => {},
    stop: async () => {},
    pick: async () => {},
    reload: () => {},
  },
}));
vi.mock('@/components/calendar-link/useMyCalendarLink', () => ({
  useMyCalendarLink: () => calLink.current,
}));
vi.mock('../../../services/api/calendar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/api/calendar')>();
  return { ...actual, listHouseCalendarLinks: vi.fn(async () => []) };
});

import CalendarNext from './CalendarNext';
import { SEAL_HEX } from './cal-format';
import { formatMoney } from '@/lib/currency';
import type { CalEvent } from './useCalendarNextData';

/* ── fixtures ─────────────────────────────────────────────────────────────── */

function event(over: Partial<CalEvent> & { id: string; title: string; date: string }): CalEvent {
  return {
    seriesId: over.id,
    isOccurrence: false,
    description: null,
    type: 'delivery',
    endDate: null,
    startTime: '09:00',
    endTime: '10:00',
    allDay: false,
    status: 'pending',
    providerId: null,
    orderId: null,
    source: 'manual',
    color: null,
    isRecurring: false,
    reminderEnabled: false,
    reminderDaysBefore: null,
    reminderSent: false,
    ...over,
  };
}

const mutation = () => ({ mutate: vi.fn(), isPending: false, error: null });

/**
 * The reminder cron's status, as `GET /calendar/reminders/status` returns it.
 * Defaults to a served house that ran nine minutes before the fake clock, so a
 * test that wants "never run" or "not served" has to say so.
 */
function reminderStatus(over: Record<string, unknown> = {}) {
  return {
    jobName: 'calendar-reminders',
    cronExpression: '*/15 * * * *',
    intervalMinutes: 15,
    lookaheadDays: 60,
    granularity: 'days' as const,
    served: true,
    servedReason: null,
    armed: true,
    armedFlag: 'CALENDAR_REMINDERS_ENABLED',
    timeZone: 'America/Los_Angeles',
    ledgerReadable: true,
    lastRun: {
      startedAt: new Date(2026, 8, 15, 11, 51, 0).toISOString(),
      finishedAt: new Date(2026, 8, 15, 11, 51, 2).toISOString(),
      considered: 4,
      sent: 3,
      deferredQuietHours: 1,
      expired: 0,
      failed: 0,
      truncated: false,
      error: null,
    },
    nextRunAt: new Date(2026, 8, 15, 12, 15, 0).toISOString(),
    unconfirmed: 0,
    pending: 2,
    deliveredToMe: 7,
    viewer: {
      remindersEnabled: true,
      quietHours: { enabled: false, start: '22:00', end: '08:00' },
      usingDefaults: false,
    },
    ...over,
  };
}

/**
 * One day of the published forecast, as `GET /calendar/weather` returns it.
 * NWS's own numbers for Palo Alto on 2026-09-03, recorded live.
 */
function reading(over: Record<string, unknown> = {}) {
  return {
    businessDate: '2026-09-17',
    issuer: 'NOAA/NWS',
    issuerDetail: 'MTR/91,89',
    issuedAt: new Date(2026, 8, 15, 5, 26, 0).toISOString(),
    fetchedAt: new Date(2026, 8, 15, 11, 55, 0).toISOString(),
    validFrom: '2026-09-17T06:00:00-07:00',
    validTo: '2026-09-18T06:00:00-07:00',
    temperatureHigh: 75,
    temperatureLow: 58,
    temperatureUnit: 'F' as const,
    precipitationProbability: 27,
    precipitationAmountMm: null,
    windSummary: '2 to 12 mph',
    shortForecast: 'Mostly Sunny then Chance Light Rain',
    ...over,
  };
}

/** The weather window with readings on one day, unless a test says otherwise. */
function weatherWindow(over: Record<string, unknown> = {}) {
  const readings = (over.readings as ReturnType<typeof reading>[] | undefined) ?? [reading()];
  return {
    window: {
      from: '2026-08-31',
      to: '2026-10-04',
      coordinate: { latitude: 37.4419, longitude: -122.143 },
      readings,
      forecastInAdvance: [],
      refusal: null,
      refusalReason: null,
      staleReason: null,
      ageMinutes: 5,
      issuer: 'NOAA/NWS',
      horizonDays: 7,
      advisories: [],
      advisoriesReadable: true,
      ...(over.window as Record<string, unknown>),
    },
    byDay: new Map(readings.map((r) => [r.businessDate, r])),
    isLoading: false,
    isError: false,
    errorMessage: '',
  };
}

/** A passed day's reconciliation, as `GET /calendar/day-record` returns it. */
function reconciled(over: Record<string, unknown> = {}) {
  return {
    businessDate: '2026-09-08',
    recorded: {
      covers: 41,
      netSales: 3100,
      netSalesCheckCount: 12,
      checkCount: 12,
      excluded: false,
      exclusionReason: null,
      ...(over.recorded as Record<string, unknown>),
    },
    forecastInAdvance: {
      issuer: 'NOAA/NWS',
      issuedAt: new Date(2026, 8, 5, 5, 26, 0).toISOString(),
      leadDays: 3,
      temperatureHigh: 75,
      temperatureLow: 58,
      temperatureUnit: 'F' as const,
      precipitationProbability: 27,
      shortForecast: 'Mostly Sunny',
    },
    line: 'The forecast that stood before this day is kept beside the record; no covers model exists yet to score it against.',
    ...over,
  };
}

function recordWindow(over: Record<string, unknown> = {}) {
  const days = (over.days as ReturnType<typeof reconciled>[] | undefined) ?? [reconciled()];
  return {
    window: {
      from: '2026-08-31',
      to: '2026-10-04',
      days,
      // The house's own money, sent with the takings (ADR 0287).
      currency: { code: 'USD', readable: true },
      posConnected: true,
      recordedRefusal: null,
      weatherRefusal: null,
      pairsWritten: 0,
      ...(over.window as Record<string, unknown>),
    },
    byDay: new Map(days.map((d) => [d.businessDate, d])),
    isLoading: false,
    isError: false,
    errorMessage: '',
  };
}

function mkData(over: Record<string, unknown> = {}) {
  const events = (over.events as CalEvent[] | undefined) ?? [];
  const byDay = new Map<string, CalEvent[]>();
  for (const e of events) byDay.set(e.date, [...(byDay.get(e.date) ?? []), e]);
  return {
    start: '2026-08-31',
    end: '2026-10-04',
    events,
    shown: events,
    hiddenByFilter: 0,
    unexpandedSeries: [],
    byDay,
    hasEvents: true,
    isLoading: false,
    isError: false,
    forbidden: false,
    errorMessage: '',
    noRestaurant: false,
    refetch: vi.fn(),
    eventTypes: [
      { id: 'default-delivery', name: 'Delivery', color: '#3b82f6', isDefault: true },
      { id: 'ct-1', name: 'Cellar audit', color: SEAL_HEX, isDefault: false },
    ],
    typesKnown: true,
    providersById: new Map([['pv-1', { id: 'pv-1', name: 'Bodega Álvaro' }]]),
    providerList: [{ id: 'pv-1', name: 'Bodega Álvaro' }],
    providersKnown: true,
    ordersById: new Map(),
    ordersKnown: true,
    isRuledOff: () => false,
    reminderJob: {
      status: reminderStatus(),
      isLoading: false,
      isError: false,
      errorMessage: '',
      refetch: vi.fn(),
    },
    weather: weatherWindow(),
    record: recordWindow(),
    create: mutation(),
    update: mutation(),
    move: { ...mutation(), mutateAsync: vi.fn().mockResolvedValue({}) },
    readEvent: vi.fn().mockResolvedValue(null),
    remove: mutation(),
    createType: mutation(),
    deleteType: mutation(),
    ...over,
  };
}

const page = (path = '/calendar') => (
  <MemoryRouter initialEntries={[path]}>
    <CalendarNext />
  </MemoryRouter>
);
function draw(path?: string) {
  return render(page(path));
}

/** The entry's own line in the month: this week's panel may name it as well. */
const onGrid = (title: string) => within(screen.getByRole('grid')).getByText(title);

beforeEach(() => {
  // A fixed clock so the month grid is the same page of the book every run.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 8, 15, 12, 0, 0));
  state.current = mkData();
  notesRange.current = { data: [], isError: false, error: null };
});

afterEach(() => {
  vi.useRealTimers();
});

/* ── the verdict: the page the founder liked, kept whole ──────────────────── */

describe('CalendarNext — the KEEP', () => {
  it('opens on the month, with the day as the unit of record', () => {
    state.current = mkData({
      events: [event({ id: 'e1', title: 'Vega Sicilia crate', date: '2026-09-17' })],
    });
    draw();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('September 2026');
    expect(onGrid('Vega Sicilia crate')).toBeInTheDocument();
    // deliveries are the spine — the ribbon carries the seal rule
    expect(onGrid('Vega Sicilia crate').closest('button')).toHaveAttribute('data-spine', 'true');
    expect(screen.getByText(/1 delivery/)).toBeInTheDocument();
    // and every day of the grid is drawn, present or absent
    expect(screen.getByLabelText(/Thursday, September 17/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Friday, September 18 — nothing written/)).toBeInTheDocument();
  });

  it('draws the magnifications as one sliding pill with a shortcut hint on each', () => {
    draw();
    const group = screen.getByRole('group', { name: 'Magnification' });
    expect(group).toHaveClass('mdv-pill');
    expect(group.querySelectorAll('.mdv-pill__thumb')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Week' })).toHaveAttribute('title', 'Week (w)');
    fireEvent.click(screen.getByRole('button', { name: 'Agenda' }));
    expect(screen.getByRole('button', { name: 'Month' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Agenda' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('carries all four magnifications and switches between them', () => {
    draw();
    for (const label of ['Month', 'Week', 'Day', 'Agenda']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Week' }));
    expect(screen.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('all day')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Agenda' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('The next ninety days');
  });

  it('moves an event by dragging its ribbon onto another day', () => {
    const data = mkData({
      events: [event({ id: 'e1', title: 'Vega Sicilia crate', date: '2026-09-17' })],
    });
    state.current = data;
    draw();
    fireEvent.dragStart(onGrid('Vega Sicilia crate'));
    const target = screen.getByLabelText(/Friday, September 18/);
    fireEvent.dragOver(target);
    fireEvent.drop(target);
    expect(data.move.mutateAsync).toHaveBeenCalledWith({
      id: 'e1',
      patch: { eventDate: '2026-09-18' },
    });
  });

  it('opens the sheet on the hour when an empty slot in the week grid is clicked', () => {
    const { container } = draw();
    fireEvent.click(screen.getByRole('button', { name: 'Week' }));
    const slots = container.querySelectorAll('.cn-slot');
    expect(slots.length).toBeGreaterThan(0);
    fireEvent.click(slots[7]);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText('Starts')).toHaveValue('13:00');
    // Opened on an hour, so it is a timed entry.
    expect(screen.getByLabelText('All day')).not.toBeChecked();
  });

  it('a new entry opened on a day is all day, and is sent so without touching the box (r29 finding 5)', () => {
    const create = mutation();
    state.current = mkData({ create });
    draw('/calendar?openModal=true&date=2026-09-28');
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByLabelText('All day')).toBeChecked();
    expect(within(sheet).queryByLabelText('Starts')).not.toBeInTheDocument();
    fireEvent.change(within(sheet).getByLabelText('Title'), { target: { value: 'Stocktake' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Write it in' }));
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ allDay: true, eventDate: '2026-09-28' });
    expect(create.mutate.mock.calls[0][0].eventTime).toBeUndefined();
  });

  it('an entry being edited keeps its own all-day choice', () => {
    state.current = mkData({ events: [event({ id: 'e1', title: 'Vega Sicilia crate', date: '2026-09-17', allDay: false })] });
    draw();
    fireEvent.click(onGrid('Vega Sicilia crate'));
    expect(within(screen.getByRole('dialog')).getByLabelText('All day')).not.toBeChecked();
  });

  it('wears the house sheet: portalled, tokened, and closed by Esc (ADR 0112)', () => {
    // Was a hand-rolled `.cn-scrim` + `aside.cn-sheet` with its own Esc handler
    // and no focus trap. The primitive owns all of it now, so what this pins is
    // that the calendar actually goes through it rather than keeping a copy.
    draw('/calendar?openModal=true&date=today');
    const root = document.querySelector('.mdv-ovl') as HTMLElement;
    expect(root).not.toBeNull();
    expect(root.parentElement).toBe(document.body);
    expect(root).toHaveClass('mdv-ovl--sheet', 'mudavym');
    expect(document.querySelector('.cn-sheet')).toBeNull();
    expect(document.querySelector('.cn-scrim')).toBeNull();
    // The form inside is untouched — same classes, same copy.
    expect(root.querySelector('form.cn-form')).not.toBeNull();
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('deep-links into create from the command palette, including date=today', () => {
    draw('/calendar?openModal=true&date=today');
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByLabelText('Date')).toHaveValue('2026-09-15');
  });

  it('edits an existing entry, custom types included', async () => {
    const data = mkData({
      createType: { ...mutation(), mutateAsync: vi.fn().mockResolvedValue({}) },
      events: [event({ id: 'e1', title: 'Vega Sicilia crate', date: '2026-09-17' })],
    });
    state.current = data;
    draw();
    fireEvent.click(onGrid('Vega Sicilia crate'));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByLabelText('Title')).toHaveValue('Vega Sicilia crate');
    // the server-backed custom type is offered, and can be added to
    expect(within(sheet).getByRole('button', { name: 'Cellar audit' })).toBeInTheDocument();
    expect(
      within(sheet).getByRole('button', { name: 'Delete the Cellar audit type' }),
    ).toBeInTheDocument();
    fireEvent.change(within(sheet).getByLabelText('New type name'), { target: { value: 'Stocktake' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add' }));
    expect((data.createType as unknown as { mutateAsync: ReturnType<typeof vi.fn> }).mutateAsync).toHaveBeenCalledWith({
      name: 'Stocktake',
      color: SEAL_HEX,
    });
    await act(async () => undefined);
    // Emptied only once the server has it, so a refusal keeps the name.
    expect(within(sheet).getByLabelText('New type name')).toHaveValue('');
  });
});

/* ── the house idiom: a delivery that arrived is ruled off ────────────────── */

describe('CalendarNext — ruling off', () => {
  it('rules a day off only when every delivery on it arrived', () => {
    const events = [
      event({ id: 'e1', title: 'Vega Sicilia crate', date: '2026-09-17', status: 'completed' }),
      event({ id: 'e2', title: 'Chablis pallet', date: '2026-09-17' }),
    ];
    state.current = mkData({ events, isRuledOff: (e: CalEvent) => e.status === 'completed' });
    draw();
    fireEvent.click(screen.getByLabelText(/Thursday, September 17/));
    expect(screen.getByText('1 of 2 ruled off — the day is still open.')).toBeInTheDocument();
    expect(screen.queryByText(/every delivery on this day arrived/)).not.toBeInTheDocument();
  });

  it('rules the day off, under the seal, once the account is settled', () => {
    const events = [
      event({ id: 'e1', title: 'Vega Sicilia crate', date: '2026-09-17', status: 'completed' }),
    ];
    state.current = mkData({ events, isRuledOff: () => true });
    draw();
    fireEvent.click(screen.getByLabelText(/Thursday, September 17/));
    expect(screen.getByText(/Ruled off — every delivery on this day arrived/)).toBeInTheDocument();
  });
});

/* ── honesty ──────────────────────────────────────────────────────────────── */

describe('CalendarNext — honesty', () => {
  it('says a failed read in words, not as an empty month, and offers a retry', () => {
    const data = mkData({
      hasEvents: false,
      isError: true,
      errorMessage: 'Network Error',
      events: [],
    });
    state.current = data;
    draw();
    expect(screen.getByRole('alert')).toHaveTextContent(
      /calendar register could not be read \(Network Error\)/,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/Nothing below is claimed/);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(data.refetch).toHaveBeenCalled();
  });

  it('names a 403 as a permission answer rather than a quiet schedule', () => {
    state.current = mkData({ hasEvents: false, isError: true, forbidden: true, events: [] });
    draw();
    expect(screen.getByRole('status')).toHaveTextContent(/403/);
    expect(screen.getByRole('status')).toHaveTextContent(/not an empty schedule/);
  });

  it('renders an em dash — never a zero — for a register that has not answered', () => {
    state.current = mkData({
      hasEvents: false,
      isLoading: false,
      events: [],
      ordersKnown: false,
    });
    draw();
    expect(screen.getByText('— The book has not been read.')).toBeInTheDocument();
    // The orders come with the book now: an unread book already says it, and
    // a second "orders book" line would describe the same read twice.
    expect(screen.queryByText(/orders book has not answered/)).not.toBeInTheDocument();
    expect(screen.queryByText('0 deliveries')).not.toBeInTheDocument();
  });

  it('says the orders are unknown only when a line in view links an order', () => {
    state.current = mkData({
      events: [event({ id: 'e1', title: 'Fish', date: '2026-09-17', orderId: 'o-1' })],
      ordersById: null,
      ordersKnown: false,
    });
    const { unmount } = draw();
    expect(screen.getByText(/orders book has not answered, so a delivery/)).toBeInTheDocument();
    unmount();

    state.current = mkData({
      events: [event({ id: 'e1', title: 'Fish', date: '2026-09-17' })],
      ordersById: null,
      ordersKnown: false,
    });
    draw();
    expect(screen.queryByText(/orders book has not answered/)).not.toBeInTheDocument();
  });

  it('names a linked order by number and says its state in words', () => {
    state.current = mkData({
      events: [
        event({ id: 'e1', title: 'Fish', date: '2026-09-17', orderId: 'o-1' }),
        event({ id: 'e2', title: 'Wine', date: '2026-09-17', orderId: 'o-2', startTime: '11:00', endTime: '12:00' }),
        event({ id: 'e3', title: 'Bread', date: '2026-09-17', orderId: 'o-gone', startTime: '13:00', endTime: '14:00' }),
      ],
      ordersById: new Map([
        ['o-1', { id: 'o-1', orderNumber: 'PO-0007', status: 'PARTIALLY_RECEIVED' }],
        ['o-2', { id: 'o-2', orderNumber: null, status: 'IN_TRANSIT' }],
      ]),
      ordersKnown: true,
    });
    draw();
    fireEvent.click(screen.getByLabelText(/Thursday, September 17/));
    expect(screen.getByText(/order PO-0007 · partly arrived/)).toBeInTheDocument();
    expect(screen.getByText(/an order with no number · on the way/)).toBeInTheDocument();
    expect(screen.getByText(/order no longer in the orders book/)).toBeInTheDocument();
    expect(screen.queryByText(/PARTIALLY_RECEIVED|IN_TRANSIT/)).not.toBeInTheDocument();
  });

  it('says a window past the read cap is partial, in the house\'s words', () => {
    state.current = mkData({ truncated: true, windowTotal: 5210, windowRead: 5000 });
    draw();
    const note = screen.getByText(/This period holds 5,210 entries and only the first 5,000 are drawn/);
    expect(note.textContent).toMatch(/counts on this page are short/);
    expect(screen.queryByText(/gateway/i)).not.toBeInTheDocument();
  });

  it('admits an unread vendor book on the line that needed it', () => {
    state.current = mkData({
      events: [event({ id: 'e1', title: 'Vega Sicilia crate', date: '2026-09-17', providerId: 'pv-9' })],
      providersById: null,
      providersKnown: false,
      providerList: [],
    });
    draw();
    fireEvent.click(screen.getByLabelText(/Thursday, September 17/));
    expect(screen.getByText(/vendor — the vendor book has not answered/)).toBeInTheDocument();
  });

  it('offers the email reminder channel disabled, with the reason', () => {
    draw();
    fireEvent.click(screen.getByRole('button', { name: 'New event' }));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByRole('button', { name: 'Email' })).toBeDisabled();
    expect(within(sheet).getByText(/Email stays\s+disabled because nothing sends it/)).toBeInTheDocument();
  });

  it('refuses the vendor link and the repeat rule on edit, in words, instead of dropping them', () => {
    state.current = mkData({
      events: [
        event({ id: 'e1', title: 'Vega Sicilia crate', date: '2026-09-17', providerId: 'pv-1' }),
      ],
    });
    draw();
    fireEvent.click(onGrid('Vega Sicilia crate'));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByText(/the update route accepts no vendor field/)).toBeInTheDocument();
    expect(within(sheet).getByText(/no recurrence field/)).toBeInTheDocument();
  });

  it('never asks for a meeting memo it cannot store', () => {
    state.current = mkData({
      events: [event({ id: 'e1', title: 'Tasting with Álvaro', date: '2026-09-17', type: 'meeting' })],
    });
    draw();
    fireEvent.click(onGrid('Tasting with Álvaro'));
    expect(screen.queryByText(/memo/i)).not.toBeInTheDocument();
  });

  it('says how many entries the filter is holding back', () => {
    state.current = mkData({ hiddenByFilter: 3 });
    draw();
    expect(screen.getByText(/3 entries are held back by the filter/)).toBeInTheDocument();
  });

  // Sweep 2026-09-28 row 16: a series whose dates cannot be drawn is named,
  // never left looking like a one-off entry.
  it('names a repeating entry whose dates could not be drawn', () => {
    state.current = mkData({
      unexpandedSeries: [{ id: 'ev-9', title: 'Cellar count', reason: 'its repeat rule was not returned' }],
    });
    draw();
    expect(
      screen.getByText(/One repeating entry could not be drawn on every date it falls on/),
    ).toHaveTextContent('“Cellar count”: its repeat rule was not returned');
  });

  // Sweep 2026-09-28 row 19: adding or deleting a custom type used to fail in
  // silence. Both refusals reach the sheet's failure banner.
  it.each([
    ['createType', 'type name taken'],
    ['deleteType', 'type in use'],
  ])('says so when %s is refused', (key, message) => {
    const data = mkData({
      events: [event({ id: 'e1', title: 'Vega Sicilia crate', date: '2026-09-17' })],
      [key]: { mutate: vi.fn(), isPending: false, error: new Error(message) },
    });
    state.current = data;
    draw();
    fireEvent.click(onGrid('Vega Sicilia crate'));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByText(`${message}. Nothing was saved.`)).toBeInTheDocument();
  });
});

describe('CalendarNext — an entry over several days (QA round 4 B5)', () => {
  it('lets an all-day entry carry an end day, and sends it', () => {
    const create = mutation();
    state.current = mkData({ create });
    draw('/calendar?openModal=true&date=2026-09-28');
    const sheet = screen.getByRole('dialog');
    fireEvent.change(within(sheet).getByLabelText('Title'), { target: { value: 'Autumn closure' } });
    // All day is already on for a new entry opened on a day (r29 finding 5).
    expect(within(sheet).getByLabelText('All day')).toBeChecked();
    const ends = within(sheet).getByLabelText('Ends on (optional)');
    expect(ends).not.toBeDisabled();
    fireEvent.change(ends, { target: { value: '2026-10-02' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Write it in' }));
    expect(create.mutate).toHaveBeenCalledTimes(1);
    expect(create.mutate.mock.calls[0][0]).toMatchObject({
      allDay: true,
      eventDate: '2026-09-28',
      eventDateEnd: '2026-10-02',
    });
  });

  it('sends null when a stored end day is cleared, so the gateway drops it', () => {
    const update = mutation();
    state.current = mkData({
      events: [event({ id: 'c1', title: 'Autumn closure', date: '2026-09-17', endDate: '2026-09-19', allDay: true })],
      update,
    });
    draw();
    fireEvent.click(screen.getAllByText('Autumn closure')[0]);
    const sheet = screen.getByRole('dialog');
    fireEvent.change(within(sheet).getByLabelText('Ends on (optional)'), { target: { value: '' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save the entry' }));
    expect(update.mutate.mock.calls[0][0].patch.eventDateEnd).toBeNull();
  });

  it('leaves the end day out of an edit that did not touch it', () => {
    const update = mutation();
    state.current = mkData({
      events: [event({ id: 'c1', title: 'Autumn closure', date: '2026-09-17', allDay: true })],
      update,
    });
    draw();
    fireEvent.click(screen.getAllByText('Autumn closure')[0]);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save the entry' }));
    expect(update.mutate.mock.calls[0][0].patch.eventDateEnd).toBeUndefined();
  });

  it('refuses an end day before the start in the sheet, and writes nothing', () => {
    const create = mutation();
    state.current = mkData({ create });
    draw('/calendar?openModal=true&date=2026-09-28');
    const sheet = screen.getByRole('dialog');
    fireEvent.change(within(sheet).getByLabelText('Title'), { target: { value: 'Autumn closure' } });
    fireEvent.change(within(sheet).getByLabelText('Ends on (optional)'), { target: { value: '2026-09-20' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Write it in' }));
    expect(create.mutate).not.toHaveBeenCalled();
    expect(
      within(sheet).getByText('An entry cannot end before the day it starts. Nothing was saved.'),
    ).toBeInTheDocument();
  });

  it("prints the gateway's own sentence for a refusal, never the transport's", () => {
    const refusal = Object.assign(new Error('Request failed with status code 400'), {
      isAxiosError: true,
      response: { status: 400, data: { message: 'An entry cannot end before the day it starts.' } },
    });
    state.current = mkData({
      events: [event({ id: 'e1', title: 'Vega Sicilia crate', date: '2026-09-17' })],
      update: { mutate: vi.fn(), isPending: false, error: refusal },
    });
    draw();
    fireEvent.click(onGrid('Vega Sicilia crate'));
    const sheet = screen.getByRole('dialog');
    expect(
      within(sheet).getByText('An entry cannot end before the day it starts. Nothing was saved.'),
    ).toBeInTheDocument();
    expect(within(sheet).queryByText(/status code/)).toBeNull();
  });

  it('does not say nothing was saved when the server failed after it may have saved', () => {
    const failure = Object.assign(new Error('Request failed with status code 502'), {
      isAxiosError: true,
      response: { status: 502, data: { message: 'The calendar could not be reached.' } },
    });
    state.current = mkData({
      events: [event({ id: 'e1', title: 'Vega Sicilia crate', date: '2026-09-17' })],
      update: { mutate: vi.fn(), isPending: false, error: failure },
    });
    draw();
    fireEvent.click(onGrid('Vega Sicilia crate'));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByText(/It may have been saved/)).toBeInTheDocument();
    expect(within(sheet).queryByText(/Nothing was saved/)).toBeNull();
  });
});


/* ── the reminder job: server-side, and honest about itself (ADR 0109) ─────── */

describe('CalendarNext — the note question reads the notes table (2026-09-21)', () => {
  const ENDED = event({ id: 'm1', title: 'Tasting with Álvaro', date: '2026-09-10', type: 'tasting' });

  it('asks about an ended meeting that carries no note', () => {
    state.current = mkData({ events: [ENDED] });
    draw();
    expect(screen.getByTestId('cn-note-prompt')).toHaveTextContent('Tasting with Álvaro ended Thu, Sep 10');
  });

  it('does not list a meeting a kept note already answers — after a reload as much as before', () => {
    state.current = mkData({ events: [ENDED] });
    notesRange.current = {
      data: [{ id: 'n1', businessDate: '2026-09-10', eventTitle: 'Tasting with Álvaro', body: 'x' }],
      isError: false,
      error: null,
    };
    draw();
    expect(screen.queryByTestId('cn-note-prompt')).not.toBeInTheDocument();
  });

  it('says the notes could not be read rather than listing the meeting as noteless', () => {
    state.current = mkData({ events: [ENDED] });
    notesRange.current = { data: undefined, isError: true, error: new Error('Network Error') };
    draw();
    expect(screen.getByTestId('cn-note-unread')).toHaveTextContent(
      /could not be read \(Network Error\)/,
    );
    expect(screen.getByRole('region', { name: 'Meetings whose notes could not be read' })).toBeInTheDocument();
    expect(screen.getByTestId('cn-note-prompt')).toBeInTheDocument();
  });

  it('lists nothing while the notes have not answered', () => {
    state.current = mkData({ events: [ENDED] });
    notesRange.current = { data: undefined, isError: false, error: null };
    draw();
    expect(screen.queryByTestId('cn-note-prompt')).not.toBeInTheDocument();
  });
});

describe('CalendarNext — reminders are kept by the house, not by this browser', () => {
  it('no longer claims reminders live in this browser, anywhere on the page', () => {
    draw();
    expect(screen.queryByText(/on this browser/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/there is no server-side reminder job/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(/Reminders are sent by the server — last run 9 minutes ago\./),
    ).toBeInTheDocument();
  });

  it('shows the last run and the next run on the reminder rows', () => {
    draw();
    fireEvent.click(screen.getByRole('button', { name: 'New event' }));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByText('Reminders — kept by the house')).toBeInTheDocument();
    expect(within(sheet).getByText(/Last run/)).toBeInTheDocument();
    expect(within(sheet).getByText(/9 minutes ago/)).toBeInTheDocument();
    expect(within(sheet).getByText(/4 due, 3 sent, 1 held for quiet hours/)).toBeInTheDocument();
    expect(within(sheet).getByText(/Next run/)).toBeInTheDocument();
    expect(within(sheet).getByText(/in 15 minutes/)).toBeInTheDocument();
    expect(within(sheet).getByText(/every 15 minutes, on the server/)).toBeInTheDocument();
    expect(within(sheet).getByText(/2 entries are still waiting/)).toBeInTheDocument();
  });

  it('offers whole-day offsets only, because the column holds days', () => {
    draw();
    fireEvent.click(screen.getByRole('button', { name: 'New event' }));
    const sheet = screen.getByRole('dialog');
    for (const label of ['On the day', '1 day before', '2 days before', '1 week before']) {
      expect(within(sheet).getByRole('button', { name: label })).toBeInTheDocument();
    }
    expect(within(sheet).queryByRole('button', { name: '15 min before' })).not.toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: '1 hour before' })).not.toBeInTheDocument();
    expect(within(sheet).getByText(/Whole days only/)).toBeInTheDocument();
  });

  it('writes the offset onto the row instead of into localStorage', () => {
    const update = mutation();
    state.current = mkData({
      events: [event({ id: 'e1', title: 'Vega Sicilia crate', date: '2026-09-17' })],
      update,
    });
    draw();
    fireEvent.click(onGrid('Vega Sicilia crate'));
    const sheet = screen.getByRole('dialog');
    fireEvent.click(within(sheet).getByRole('button', { name: '2 days before' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save the entry' }));
    expect(update.mutate).toHaveBeenCalled();
    const [{ patch }] = update.mutate.mock.calls[0];
    expect(patch.reminderEnabled).toBe(true);
    expect(patch.reminderDaysBefore).toBe(2);
    expect(localStorage.getItem('wineops_scheduled_reminders')).toBeNull();
  });

  it('says a restaurant the scheduler does not serve gets NO reminder, and promises no next run', () => {
    state.current = mkData({
      reminderJob: {
        status: reminderStatus({
          served: false,
          servedReason:
            "This restaurant is not enumerated by the scheduler, so the reminder job does not run for it. It is opted in with one row in restaurant_feature_flags (flag_name = 'scheduled_communications', enabled = true).",
          nextRunAt: null,
          lastRun: null,
        }),
        isLoading: false,
        isError: false,
        errorMessage: '',
        refetch: vi.fn(),
      },
    });
    draw();
    expect(screen.getByText(/No reminders are sent for this restaurant\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New event' }));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByText(/No reminder will be sent/)).toBeInTheDocument();
    expect(within(sheet).getByText(/scheduled_communications/)).toBeInTheDocument();
    expect(within(sheet).queryByText(/Next run in/)).not.toBeInTheDocument();
  });

  it('separates "never run" from "the ledger could not be read"', () => {
    state.current = mkData({
      reminderJob: {
        status: reminderStatus({ lastRun: null }),
        isLoading: false,
        isError: false,
        errorMessage: '',
        refetch: vi.fn(),
      },
    });
    draw();
    fireEvent.click(screen.getByRole('button', { name: 'New event' }));
    expect(
      within(screen.getByRole('dialog')).getByText(/never run for this restaurant/),
    ).toBeInTheDocument();

    state.current = mkData({
      reminderJob: {
        status: reminderStatus({ ledgerReadable: false, lastRun: null }),
        isLoading: false,
        isError: false,
        errorMessage: '',
        refetch: vi.fn(),
      },
    });
    draw();
    fireEvent.click(screen.getAllByRole('button', { name: 'New event' })[1]);
    expect(
      screen.getByText(/when this job last ran is unknown/),
    ).toBeInTheDocument();
  });

  it('says the job could not be read in words, never by implying it is fine', () => {
    state.current = mkData({
      reminderJob: {
        status: null,
        isLoading: false,
        isError: true,
        errorMessage: 'Request failed with status code 500',
        refetch: vi.fn(),
      },
    });
    draw();
    expect(screen.getByText(/The reminder job could not be read\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New event' }));
    expect(
      within(screen.getByRole('dialog')).getByText(/Whether reminders are being sent for this/),
    ).toBeInTheDocument();
  });

  it('names the reader\'s own quiet window, and what it does to a reminder', () => {
    state.current = mkData({
      reminderJob: {
        status: reminderStatus({
          viewer: {
            remindersEnabled: true,
            quietHours: { enabled: true, start: '22:00', end: '08:00' },
            usingDefaults: false,
          },
        }),
        isLoading: false,
        isError: false,
        errorMessage: '',
        refetch: vi.fn(),
      },
    });
    draw();
    fireEvent.click(screen.getByRole('button', { name: 'New event' }));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByText(/Your quiet hours are 22:00—08:00/)).toBeInTheDocument();
    expect(within(sheet).getByText(/held for you alone until the window closes/)).toBeInTheDocument();
  });

  it('says the job is built but not switched on, rather than implying it is sending', () => {
    state.current = mkData({
      reminderJob: {
        status: reminderStatus({ armed: false, nextRunAt: null }),
        isLoading: false,
        isError: false,
        errorMessage: '',
        refetch: vi.fn(),
      },
    });
    draw();
    expect(screen.getByText(/The reminder job is built but not switched on\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New event' }));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByText(/CALENDAR_REMINDERS_ENABLED/)).toBeInTheDocument();
    expect(within(sheet).queryByText(/Next run/)).not.toBeInTheDocument();
  });

  it('reports a claim that was never confirmed rather than counting it as sent', () => {
    state.current = mkData({
      reminderJob: {
        status: reminderStatus({ unconfirmed: 2 }),
        isLoading: false,
        isError: false,
        errorMessage: '',
        refetch: vi.fn(),
      },
    });
    draw();
    fireEvent.click(screen.getByRole('button', { name: 'New event' }));
    expect(
      within(screen.getByRole('dialog')).getByText(/claimed and never confirmed/),
    ).toBeInTheDocument();
  });

  it('says when an entry has already been reminded', () => {
    state.current = mkData({
      events: [
        event({
          id: 'e1',
          title: 'Vega Sicilia crate',
          date: '2026-09-17',
          reminderEnabled: true,
          reminderDaysBefore: 1,
          reminderSent: true,
        }),
      ],
    });
    draw();
    fireEvent.click(onGrid('Vega Sicilia crate'));
    expect(
      within(screen.getByRole('dialog')).getByText(/reminder has already been sent/),
    ).toBeInTheDocument();
  });
});

/* ── the sky, and what it may claim (ADR 0111 slices 2 and 3) ─────────────── */

describe('CalendarNext — the weather overlay', () => {
  it('draws the issuer’s own numbers, in the issuer’s own unit', () => {
    draw();
    // 75/58 F, exactly what NWS published for MTR/91,89. Not converted, not
    // rounded to a different scale — the number in the cell is the
    // meteorologist's.
    expect(screen.getByText('75°F')).toBeInTheDocument();
    expect(screen.getByText('58°F')).toBeInTheDocument();
  });

  it('puts the issuer and the issue time on every mark', () => {
    // The attribution is not decoration: it is the entire distinction between
    // a citable published forecast and the guess DESIGN-FOUNDATION §6 forbids.
    draw();
    const mark = screen.getByText('75°F').closest('.cn-sky');
    expect(mark).toBeTruthy();
    expect(mark?.getAttribute('title')).toContain('NOAA/NWS');
    expect(mark?.getAttribute('title')).toContain('MTR/91,89');
    expect(mark?.getAttribute('title')).toContain('issued');
  });

  it('names the issuer and the horizon in the standing line', () => {
    draw();
    expect(screen.getByText(/Sky by NOAA\/NWS, 7 days ahead/)).toBeInTheDocument();
  });

  it('leaves a cell with no reading blank (founder ruling 2026-09-22)', () => {
    draw();
    const cells = document.querySelectorAll('.cn-cell');
    const marks = document.querySelectorAll('.cn-sky');
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.length).toBeLessThan(cells.length);
    expect(screen.queryByText(/no reading/)).toBeNull();
    marks.forEach((m) => expect(m.getAttribute('data-dark')).toBeNull());
  });

  it('prints the gateway’s refusal when the house has no coordinate', () => {
    // The state all fourteen production rows were in on 2026-09-03.
    state.current = mkData({
      weather: weatherWindow({
        readings: [],
        window: {
          coordinate: null,
          refusal:
            'No location is set for this house, so no forecast can be read. Set the address on Settings and the coordinate is captured with it.',
          refusalReason: 'no-coordinate',
          horizonDays: null,
        },
      }),
    });
    draw();
    expect(screen.getByText(/No location is set for this house/)).toBeInTheDocument();
  });

  it('keeps a stale forecast on screen and says how old it is', () => {
    state.current = mkData({
      weather: weatherWindow({
        window: {
          staleReason: 'The weather service answered 503.',
          ageMinutes: 143,
        },
      }),
    });
    draw();
    expect(screen.getByText(/answered 503/)).toBeInTheDocument();
    expect(screen.getByText(/143 minutes ago/)).toBeInTheDocument();
    // and the readings are still drawn — they are real, just old
    expect(screen.getByText('75°F')).toBeInTheDocument();
  });

  it('says the forecast register went dark rather than drawing a clear sky', () => {
    state.current = mkData({
      weather: { ...weatherWindow(), isError: true, errorMessage: 'Network Error', window: null, byDay: null },
    });
    draw();
    expect(
      screen.getByText(/The forecast register could not be read \(Network Error\)/),
    ).toBeInTheDocument();
  });

  it('refuses to imply there is no advisory when the advisory feed failed', () => {
    state.current = mkData({
      weather: weatherWindow({ window: { advisoriesReadable: false } }),
    });
    draw();
    expect(screen.getByText(/only that it does not know/)).toBeInTheDocument();
  });

  it('renders an advisory the issuer actually has in force', () => {
    state.current = mkData({
      weather: weatherWindow({
        window: {
          advisories: [
            {
              headline: 'Heat Advisory issued September 15',
              event: 'Heat Advisory',
              severity: 'Moderate',
              onset: null,
              ends: null,
            },
          ],
        },
      }),
    });
    draw();
    expect(screen.getByText('Heat Advisory')).toBeInTheDocument();
  });

  it('draws the flat hairline when the issuer published no chance of rain', () => {
    // Visibly different from a published 0%, which draws six empty ticks.
    state.current = mkData({
      weather: weatherWindow({ readings: [reading({ precipitationProbability: null })] }),
    });
    draw();
    expect(document.querySelector('.cn-rain[data-none="true"]')).toBeTruthy();
  });
});

describe('CalendarNext — a passed day holds the record', () => {
  it('shows the covers in the cell, and what was forecast in the opened day', () => {
    draw();
    const cell = screen.getByLabelText(/Tuesday, September 8/);
    expect(within(cell).getByText('41')).toBeInTheDocument();
    expect(cell.querySelector('.cn-record')).toHaveAttribute('title', expect.stringMatching(/^Covers, recorded\./));
    fireEvent.click(cell);
    const day = screen.getByRole('region', { name: 'The day' });
    expect(within(day).getByText('covers · recorded')).toBeInTheDocument();
    expect(within(day).getByText(/forecast said 75°F, 3d ahead/)).toBeInTheDocument();
  });

  it('never claims an accuracy it cannot compute', () => {
    // No covers model exists (slice 9, gated on 90 observed days) and no
    // temperature observation is recorded anywhere, so the line says so and
    // the cell never prints "out by N".
    draw();
    const mark = screen.getByText('41').closest('.cn-record');
    expect(mark?.getAttribute('title')).toContain('no covers model exists yet');
    expect(document.body.textContent).not.toMatch(/out by/);
  });

  it('renders an em dash, never a zero, when covers were not recorded', () => {
    state.current = mkData({
      record: recordWindow({
        days: [
          reconciled({
            recorded: {
              covers: null,
              netSales: 3100,
              netSalesCheckCount: 12,
              checkCount: 12,
              excluded: false,
              exclusionReason: null,
            },
            line: 'Covers were not recorded on this day, so the forecast beside it cannot be scored.',
          }),
        ],
      }),
    });
    draw();
    const cell = screen.getByLabelText(/Tuesday, September 8/);
    expect(within(cell).getByText('—')).toBeInTheDocument();
    expect(cell.querySelector('.cn-record')).toHaveAttribute('title', expect.stringMatching(/^Covers not recorded\./));
    fireEvent.click(cell);
    expect(screen.getByText('covers not recorded')).toBeInTheDocument();
  });

  it('hatches a day the house was shut instead of drawing it as a zero', () => {
    // A closure counted as zero trading is the most damaging input a demand
    // model can be given.
    state.current = mkData({
      record: recordWindow({
        days: [
          reconciled({
            recorded: {
              covers: null,
              netSales: null,
              netSalesCheckCount: 0,
              checkCount: 0,
              excluded: true,
              exclusionReason: 'Labor Day',
            },
            line: 'Closed — Labor Day. Ruled out of the baselines.',
          }),
        ],
      }),
    });
    draw();
    expect(screen.getByText('closed')).toBeInTheDocument();
    expect(screen.getByText('ruled out')).toBeInTheDocument();
    expect(document.querySelector('.cn-cell[data-shut="true"]')).toBeTruthy();
  });

  it('says there is no sales register rather than reporting empty days', () => {
    state.current = mkData({
      record: recordWindow({ days: [], window: { posConnected: false } }),
    });
    draw();
    expect(
      screen.getByText(/No sales register is connected, so a passed day holds no record/),
    ).toBeInTheDocument();
  });

  it('says the ledger went dark when the recorded register refuses', () => {
    state.current = mkData({
      record: recordWindow({
        days: [],
        window: { recordedRefusal: 'The sales register could not be read.' },
      }),
    });
    draw();
    expect(screen.getByText('The sales register could not be read.')).toBeInTheDocument();
  });
});

/* ── a passed day's net takings, in the opened day only (ADR 0287) ─────────── */

describe('CalendarNext — the opened day shows what it took, net', () => {
  // 2026-09-08 is the fixture's passed day: 41 covers, 3,100 net from all 12
  // checks, in a USD house. The fake clock stands on 2026-09-15.
  const SEPT_8 = /Tuesday, September 8/;
  const NET = () => formatMoney(3100, 'USD');

  const openDay = () => {
    fireEvent.click(screen.getByLabelText(SEPT_8));
    const panel = document.querySelector('.cn-ledger') as HTMLElement | null;
    expect(panel).toBeTruthy();
    return panel!;
  };

  const withRecorded = (recorded: Record<string, unknown>, window: Record<string, unknown> = {}) =>
    mkData({
      record: recordWindow({
        days: [
          reconciled({
            recorded: {
              covers: 41,
              netSales: 3100,
              netSalesCheckCount: 12,
              checkCount: 12,
              excluded: false,
              exclusionReason: null,
              ...recorded,
            },
          }),
        ],
        window,
      }),
    });

  it('shows the net takings in the house currency beside the covers', () => {
    draw();
    const panel = openDay();
    const mark = within(panel).getByText(NET()).closest('.cn-record') as HTMLElement;
    expect(mark).toHaveAttribute('data-takings', 'complete');
    expect(within(mark).getByText('net sales · recorded')).toBeInTheDocument();
    expect(mark.getAttribute('title')).toContain('from all 12 checks');
    // and the covers mark is still there beside it
    expect(within(panel).getByText('covers · recorded')).toBeInTheDocument();
  });

  it('keeps the month cell covers-only, before and after the day is opened', () => {
    draw();
    const cell = screen.getByLabelText(SEPT_8);
    const before = cell.textContent ?? '';
    expect(before).toContain('41');
    expect(before).not.toContain(NET());
    expect(before).not.toMatch(/net sales/);

    // the takings are in the opened day...
    expect(within(openDay()).getByText(NET())).toBeInTheDocument();
    // ...and still not in the cell
    const after = screen.getByLabelText(SEPT_8);
    expect(after.textContent).not.toContain(NET());
    expect(after.textContent).not.toMatch(/net sales/);
    // nor on hover: the cell's record mark carries only the gateway's line
    expect(after.querySelector('[data-takings]')).toBeNull();
    expect(after.querySelector('.cn-record')?.getAttribute('title') ?? '').not.toContain(NET());
  });

  it('says a partial figure is partial — from N of M checks', () => {
    state.current = withRecorded({ netSales: 1800, netSalesCheckCount: 3, checkCount: 5 });
    draw();
    const panel = openDay();
    const mark = within(panel).getByText(formatMoney(1800, 'USD')).closest('.cn-record') as HTMLElement;
    expect(mark).toHaveAttribute('data-takings', 'partial');
    expect(within(mark).getByText('net sales · from 3 of 5 checks')).toBeInTheDocument();
    expect(mark.getAttribute('title')).toContain('the day took more than this');
  });

  it('prints an em dash, never a zero, when no check carried a net figure', () => {
    state.current = withRecorded({ netSales: null, netSalesCheckCount: 0, checkCount: 12 });
    draw();
    const panel = openDay();
    const mark = panel.querySelector('[data-takings]') as HTMLElement;
    expect(mark).toHaveAttribute('data-takings', 'none');
    expect(within(mark).getByText('—')).toBeInTheDocument();
    expect(within(mark).getByText('net sales not recorded')).toBeInTheDocument();
    expect(mark.textContent).not.toMatch(/\$\s?0|0\.00/);
  });

  it('names a house with no recorded currency instead of printing dollars', () => {
    state.current = withRecorded({}, { currency: { code: null, readable: true } });
    draw();
    const mark = openDay().querySelector('[data-takings]') as HTMLElement;
    expect(mark.textContent).toContain('(currency not recorded)');
    expect(mark.textContent).not.toContain('$');
  });

  it('keeps a currency that could not be read apart from one never recorded', () => {
    state.current = withRecorded({}, { currency: { code: null, readable: false } });
    draw();
    const mark = openDay().querySelector('[data-takings]') as HTMLElement;
    expect(mark.textContent).toContain('(currency could not be read)');
    expect(mark.textContent).not.toContain('not recorded');
    expect(mark.textContent).not.toContain('$');
  });

  it('shows the same takings in the Day view', () => {
    draw();
    fireEvent.click(screen.getByLabelText(SEPT_8));
    fireEvent.click(screen.getByRole('button', { name: 'Day' }));
    expect(screen.getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
    const mark = screen.getByText(NET()).closest('.cn-record') as HTMLElement;
    expect(within(mark).getByText('net sales · recorded')).toBeInTheDocument();
  });

  it('draws no takings for a payload that carries no net figure at all', () => {
    // A gateway from before ADR 0287 sent the gross `sales` and no `netSales`.
    // Saying "net sales not recorded" there would answer a question nobody
    // asked, and printing `sales` would print gross as net.
    state.current = mkData({
      record: recordWindow({
        days: [
          reconciled({
            recorded: {
              covers: 41,
              netSales: undefined,
              netSalesCheckCount: undefined,
              sales: 3400,
              checkCount: 12,
              excluded: false,
              exclusionReason: null,
            },
          }),
        ],
      }),
    });
    draw();
    const panel = openDay();
    expect(panel.querySelector('[data-takings]')).toBeNull();
    expect(panel.textContent).not.toMatch(/net sales/);
    expect(panel.textContent).not.toContain('3,400');
  });

  it('draws no takings on a day no check landed on', () => {
    state.current = withRecorded({
      covers: null,
      netSales: null,
      netSalesCheckCount: 0,
      checkCount: 0,
      excluded: true,
      exclusionReason: 'Labor Day',
    });
    draw();
    expect(openDay().querySelector('[data-takings]')).toBeNull();
  });

  it('still shows what a ruled-out day took when checks landed on it (ADR 0287 Decision 3)', () => {
    // A ruling-out takes the day out of the baselines; it does not unmake its
    // checks. The money that was taken is drawn beside "closed · ruled out",
    // never hidden behind it.
    state.current = withRecorded({ excluded: true, exclusionReason: 'Private event' });
    draw();
    const panel = openDay();
    expect(within(panel).getByText('ruled out')).toBeInTheDocument();
    const mark = panel.querySelector('[data-takings]') as HTMLElement;
    expect(mark).toHaveAttribute('data-takings', 'complete');
    expect(within(mark).getByText(NET())).toBeInTheDocument();
  });

  // ADR 0287 F1, option (b), which follows the founder's money rule (ADR 0253
  // rounds 10-11): owners and managers see the house's takings; every other role gets the days with `netSales`,
  // `netSalesCheckCount` and `currency` LEFT OUT, and `takingsWithheld: true`.
  it('draws no takings for a viewer the house money is withheld from, and keeps the covers', () => {
    const data = mkData({
      record: recordWindow({
        days: [
          reconciled({
            recorded: { covers: 41, checkCount: 12, excluded: false, exclusionReason: null },
          }),
        ],
        window: { takingsWithheld: true },
      }),
    });
    delete (data.record.window as unknown as Record<string, unknown>).currency;
    state.current = data;
    draw();
    const panel = openDay();
    expect(panel.querySelector('[data-takings]')).toBeNull();
    expect(panel.textContent).not.toMatch(/net sales|currency/);
    expect(within(panel).getByText('covers · recorded')).toBeInTheDocument();
  });

  it('draws no takings from a withheld window even if a figure reached it', () => {
    state.current = withRecorded({}, { takingsWithheld: true });
    draw();
    const panel = openDay();
    expect(panel.querySelector('[data-takings]')).toBeNull();
    expect(panel.textContent).not.toContain(NET());
    // and the Day view agrees
    fireEvent.click(screen.getByRole('button', { name: 'Day' }));
    expect(screen.getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText(NET())).toBeNull();
    expect(document.querySelector('[data-takings]')).toBeNull();
  });

  // ADR 0292 on ADR 0287: the sales register is read whole or refused. A
  // refused window carries no recorded day. ADR 0287 F3: the opened day then
  // says its net sales could not be read (an em dash, never a figure), after
  // the founder's "Say 'could not be read'" for refused figures (ADR 0292
  // fork 3).
  it('says net sales could not be read under a sales-register refusal, and draws no figure even if one reached it', () => {
    const refusal =
      'The sales register could not be read whole, so no day is drawn from part of it.';
    state.current = withRecorded({}, { recordedRefusal: refusal });
    draw();
    expect(screen.getByText(refusal)).toBeInTheDocument();
    const panel = openDay();
    const mark = panel.querySelector('[data-takings]') as HTMLElement;
    expect(mark).toHaveAttribute('data-takings', 'unreadable');
    expect(within(mark).getByText('—')).toBeInTheDocument();
    expect(within(mark).getByText('net sales could not be read')).toBeInTheDocument();
    expect(panel.textContent).not.toContain(NET());
    expect(panel.textContent).not.toMatch(/net sales · |net sales not recorded/);
    expect(mark.textContent).not.toMatch(/\$\s?0|0\.00/);
    // The covers beside it are not known either (ADR 0287 F4): the em dash and
    // "covers could not be read", never the 41 that reached the page.
    const covers = panel.querySelector('[data-record="unreadable"]') as HTMLElement;
    expect(covers).toBeTruthy();
    expect(within(covers).getByText('covers could not be read')).toBeInTheDocument();
    expect(within(covers).getByText('—')).toBeInTheDocument();
    expect(panel.textContent).not.toMatch(/covers · recorded|covers not recorded/);
    // and the Day view agrees
    fireEvent.click(screen.getByRole('button', { name: 'Day' }));
    expect(screen.getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText(NET())).toBeNull();
    const dayMark = document.querySelector('[data-takings]') as HTMLElement;
    expect(dayMark).toHaveAttribute('data-takings', 'unreadable');
    expect(within(dayMark).getByText('net sales could not be read')).toBeInTheDocument();
  });

  it('says it on a refused day with no recorded half too, where the gateway sends only the weather', () => {
    // The day as the gateway sends it under a refusal since ADR 0287 F4:
    // weather only, `posConnected: null`, and the refused line.
    const line = "The sales register could not be read, so this day's trading is not known.";
    state.current = mkData({
      record: recordWindow({
        days: [reconciled({ recorded: null, line })],
        window: { recordedRefusal: 'The sales register could not be read.', posConnected: null },
      }),
    });
    draw();
    // The month cell's covers mark already says it, not "covers not recorded".
    const cellMark = document.querySelector('.cn-cell [data-record="unreadable"]') as HTMLElement;
    expect(cellMark).toBeTruthy();
    expect(within(cellMark).getByText('covers could not be read')).toBeInTheDocument();
    const panel = openDay();
    const mark = panel.querySelector('[data-takings]') as HTMLElement;
    expect(mark).toHaveAttribute('data-takings', 'unreadable');
    expect(within(mark).getByText('net sales could not be read')).toBeInTheDocument();
    // Three marks, one fact: the covers, the takings and the line all say the
    // register could not be read, and nothing says there is no register.
    expect(within(panel).getByText('covers could not be read')).toBeInTheDocument();
    expect(within(panel).getByText(line)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/covers not recorded|No sales register is connected/);
  });

  it('draws no takings at all for a withheld viewer under a refusal (F1 before F3)', () => {
    state.current = withRecorded(
      {},
      { takingsWithheld: true, recordedRefusal: 'The sales register could not be read.' },
    );
    draw();
    const panel = openDay();
    expect(panel.querySelector('[data-takings]')).toBeNull();
    expect(panel.textContent).not.toMatch(/net sales/);
    // Covers are not house money: the withheld viewer is told they could not
    // be read, like everyone else (ADR 0287 F4).
    expect(within(panel).getByText('covers could not be read')).toBeInTheDocument();
  });
});

/* ── the day-book hand-over: `?new=` from /recommendations ────────────────── */

describe('CalendarNext — a drafted entry handed over by another page', () => {
  const link = (draft: unknown) => `/calendar?new=${encodeURIComponent(JSON.stringify(draft))}`;
  const withTasting = () =>
    mkData({
      eventTypes: [
        { id: 'default-delivery', name: 'Delivery', color: '#3b82f6', isDefault: true },
        { id: 'default-tasting', name: 'Tasting', color: '#a855f7', isDefault: true },
        { id: 'ct-1', name: 'Cellar audit', color: SEAL_HEX, isDefault: false },
      ],
    });

  it('opens the create sheet on the drafted date, with title, type and note seeded', () => {
    state.current = withTasting();
    draw(
      link({
        title: 'Staff tasting — the two highest-margin slow movers',
        date: '2026-09-24',
        type: 'tasting',
        note: 'From the recommendations book — rule weekly_demand_slide.',
      }),
    );
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByLabelText('Title')).toHaveValue(
      'Staff tasting — the two highest-margin slow movers',
    );
    expect(within(sheet).getByLabelText('Date')).toHaveValue('2026-09-24');
    expect(within(sheet).getByLabelText('Note')).toHaveValue(
      'From the recommendations book — rule weekly_demand_slide.',
    );
    expect(within(sheet).getByRole('button', { name: /Tasting/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('refuses a type the gateway does not have, and keeps the default instead', () => {
    state.current = withTasting();
    draw(link({ title: 'A line', date: '2026-09-24', type: 'wine_o_clock', note: 'n' }));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByRole('button', { name: /Delivery/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(sheet).getByRole('button', { name: /Tasting/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(sheet.textContent).not.toContain('wine_o_clock');
  });

  it('opens the sheet EMPTY with the reason in words when the link cannot be read', () => {
    // Not silence: a person clicked something. Going quiet would report the
    // absence of a draft as if it were health.
    expect(() => draw('/calendar?new=%7Bnot-json')).not.toThrow();
    const sheet = screen.getByRole('dialog');
    expect(sheet).toHaveTextContent(/could not read/);
    expect(sheet).toHaveTextContent(/Nothing is filled in below, and nothing was written/);
    expect(within(sheet).getByLabelText('Title')).toHaveValue('');
    expect(within(sheet).getByLabelText('Note')).toHaveValue('');
  });

  it('says the same when the JSON parses but is not a drafted entry', () => {
    expect(() => draw(link(5))).not.toThrow();
    expect(screen.getByRole('dialog')).toHaveTextContent(/could not read/);
  });

  it('opens on today when the draft carries no usable date', () => {
    draw(link({ title: 'A line', date: '24 September', type: 'custom', note: 'n' }));
    expect(within(screen.getByRole('dialog')).getByLabelText('Date')).toHaveValue('2026-09-15');
  });

  it('strips the param on arrival, so a refresh does not reopen the sheet', () => {
    const seen: string[] = [];
    function Spy() {
      seen.push(useLocation().search);
      return null;
    }
    render(
      <MemoryRouter initialEntries={[link({ title: 'A line', date: '2026-09-24', type: 'custom', note: 'n' })]}>
        <CalendarNext />
        <Spy />
      </MemoryRouter>,
    );
    expect(seen[0]).toContain('new=');
    expect(seen[seen.length - 1]).not.toContain('new=');
  });
});

describe('connect my calendar (ADR 0111, 2026-09-21)', () => {
  const LINK = {
    connected: false,
    createdAt: null,
    issuedAt: null,
    lastFetchedAt: null,
    role: 'manager',
    scope: 'Your link shows the house calendar and every shift.',
    categories: null,
    canPickCategories: false,
    areasModelled: false,
    houseLinkRetired: false,
  };

  afterEach(() => {
    calLink.current = { ...calLink.current, link: null, connect: async () => {} };
  });

  it('offers "Connect my calendar", and the button opens the sheet', async () => {
    calLink.current.link = { ...LINK };
    draw();
    fireEvent.click(screen.getByRole('button', { name: 'Connect my calendar' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(LINK.scope)).toBeInTheDocument();
    // A manager's sheet reads who has connected; let that read land.
    expect(await within(dialog).findByText(/nobody in this house has connected/i)).toBeInTheDocument();
  });

  it('?connect=1 opens the sheet — and opening it makes nothing', async () => {
    const connect = vi.fn(async () => {});
    calLink.current = { ...calLink.current, link: { ...LINK }, connect };
    draw('/calendar?connect=1');
    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByText(/nobody in this house has connected/i)).toBeInTheDocument();
    expect(connect).not.toHaveBeenCalled();
  });

  it('tells an owner or manager the shared link was switched off, until they connect', () => {
    calLink.current.link = { ...LINK, houseLinkRetired: true };
    draw();
    expect(screen.getByText(/shared calendar link for this house was switched off/i)).toBeInTheDocument();
  });

  it('a connected person sees "My calendar link" and no switched-off notice', () => {
    calLink.current.link = { ...LINK, connected: true, houseLinkRetired: true };
    draw();
    expect(screen.getByRole('button', { name: 'My calendar link' })).toBeInTheDocument();
    expect(screen.queryByText(/shared calendar link for this house was switched off/i)).toBeNull();
  });
});

/* ── a drawn occurrence of a repeating entry (audit F1, PR #513) ──────────── */

describe('CalendarNext — saving a drawn occurrence never moves the series', () => {
  // The series row is anchored earlier; 2026-09-17 is a LATER date the
  // expander drew, so its `date`/`endDate` are the occurrence's, not the row's.
  // PATCHing them to the series id would rewrite the row's start_date
  // (calendar.service.ts updateEvent) and drop every earlier date.
  const occurrence = () =>
    event({
      id: 's1__occ_2026-09-17',
      seriesId: 's1',
      isOccurrence: true,
      isRecurring: true,
      title: 'Weekly count',
      date: '2026-09-17',
      endDate: '2026-09-18',
    });

  it('a title fix PATCHes the series without any date, so start_date is untouched', () => {
    const update = mutation();
    state.current = mkData({ events: [occurrence()], update });
    draw();
    fireEvent.click(screen.getAllByText('Weekly count')[0]);
    const sheet = screen.getByRole('dialog');
    fireEvent.change(within(sheet).getByPlaceholderText('What is happening'), {
      target: { value: 'Weekly stock count' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save the entry' }));
    expect(update.mutate).toHaveBeenCalledTimes(1);
    const [{ id, patch }] = update.mutate.mock.calls[0];
    expect(id).toBe('s1');
    expect(patch.title).toBe('Weekly stock count');
    expect(patch).not.toHaveProperty('eventDate');
    expect(patch).not.toHaveProperty('eventDateEnd');
  });

  it('a changed date on an occurrence is refused in the sheet, and nothing is written', () => {
    const update = mutation();
    state.current = mkData({ events: [occurrence()], update });
    draw();
    fireEvent.click(screen.getAllByText('Weekly count')[0]);
    const sheet = screen.getByRole('dialog');
    fireEvent.change(within(sheet).getByLabelText('Date'), { target: { value: '2026-09-19' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save the entry' }));
    expect(update.mutate).not.toHaveBeenCalled();
    expect(within(sheet).getByText(/cannot move one date of a repeating entry/i)).toBeInTheDocument();
  });
});

/* ── the answer first: this week, and what is still owed ──────────────────── */

describe('CalendarNext — this week', () => {
  const orders = (rows: Array<[string, string]>) =>
    new Map(rows.map(([id, status]) => [id, { id, orderNumber: null, status }]));

  it('answers in the status line and lists what is late, today and next', () => {
    state.current = mkData({
      events: [
        event({ id: 'l1', title: 'Fish crate', date: '2026-09-14' }),
        event({ id: 't1', title: 'Milk', date: '2026-09-15', status: 'completed' }),
        event({ id: 't2', title: 'Urla wines', date: '2026-09-15', orderId: 'o-2' }),
        event({ id: 'w1', title: 'Engagement party', date: '2026-09-16', type: 'custom-event' }),
        event({ id: 'n1', title: 'Next month tasting', date: '2026-09-28', type: 'tasting' }),
      ],
      isRuledOff: (e: CalEvent) => e.status === 'completed',
      ordersById: orders([['o-2', 'PENDING_APPROVAL']]),
    });
    draw();
    expect(screen.getByText('1 delivery still due today, 1 from earlier not marked arrived')).toBeInTheDocument();
    const week = screen.getByRole('region', { name: 'This week' });
    expect(within(week).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Not marked arrived',
      'Today',
      'Tomorrow',
    ]);
    expect(within(week).getByText('waiting for approval')).toHaveAttribute('data-act', 'true');
    expect(within(week).queryByText('Milk')).not.toBeInTheDocument();
    expect(week).toHaveTextContent('1 arrived today');
    expect(within(week).queryByText('Next month tasting')).not.toBeInTheDocument();
  });

  it('folds the rest of a long week behind one button', () => {
    state.current = mkData({
      events: Array.from({ length: 9 }, (_, i) => event({ id: `e${i}`, title: `Line ${i}`, date: '2026-09-16' })),
    });
    draw();
    const week = screen.getByRole('region', { name: 'This week' });
    expect(within(week).queryByRole('button', { name: /Line 8/ })).not.toBeInTheDocument();
    fireEvent.click(within(week).getByRole('button', { name: '4 more' }));
    expect(within(week).getByRole('button', { name: /Line 8/ })).toBeInTheDocument();
  });

  it('tells a new house the one next thing, and that button starts a delivery', () => {
    state.current = mkData({ events: [] });
    draw();
    fireEvent.click(screen.getByRole('button', { name: 'Add a delivery' }));
    expect(within(screen.getByRole('dialog')).getByLabelText('Date')).toHaveValue('2026-09-15');
  });

  it('claims nothing about the week while the book is unread', () => {
    state.current = mkData({ hasEvents: false, isError: true, events: [] });
    draw();
    const week = screen.getByRole('region', { name: 'This week' });
    expect(week).toHaveTextContent('Unknown until the calendar can be read.');
    expect(screen.queryByRole('button', { name: 'Add a delivery' })).not.toBeInTheDocument();
  });

  describe('a dragged entry', () => {
    const events = [
      event({ id: 'e1', title: 'Vega Sicilia crate', date: '2026-09-17' }),
      event({ id: 'e2', title: 'Milk', date: '2026-09-22' }),
    ];
    const drop = (title = 'Vega Sicilia crate') => {
      fireEvent.dragStart(onGrid(title));
      const target = screen.getByLabelText(/Friday, September 18/);
      fireEvent.dragOver(target);
      fireEvent.drop(target);
    };
    const settle = () => act(async () => undefined);
    const refusal = new Error('The entry changed');

    it('is said to be moving, then where it went', async () => {
      state.current = mkData({ events });
      draw();
      drop();
      expect(screen.getByText('Moving Vega Sicilia crate…')).toHaveAttribute('role', 'status');
      await settle();
      expect(screen.getByText('Vega Sicilia crate is now on Friday, September 18.')).toHaveAttribute('role', 'status');
    });

    /** The sheet saves through `update`; that answer must not become the move's. */
    const saveAnother = async (rerender: () => void, answer: Record<string, unknown>) => {
      fireEvent.click(onGrid('Milk'));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save the entry' }));
      Object.assign((state.current as { update: object }).update, answer);
      rerender();
      await settle();
    };

    it('stays refused when another entry is then saved', async () => {
      const data = mkData({ events });
      data.move.mutateAsync.mockRejectedValue(refusal);
      state.current = data;
      const { rerender } = draw();
      drop();
      await settle();
      expect(screen.getByRole('alert')).toHaveTextContent('Vega Sicilia crate was not moved: The entry changed');
      await saveAnother(() => rerender(page()), { isSuccess: true, isError: false, error: null });
      expect(data.update.mutate).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Vega Sicilia crate was not moved/)).toBeInTheDocument();
      expect(screen.queryByText(/Vega Sicilia crate is now on/)).not.toBeInTheDocument();
    });

    it('stays moved when another entry then fails to save', async () => {
      state.current = mkData({ events });
      const { rerender } = draw();
      drop();
      await settle();
      await saveAnother(() => rerender(page()), { isError: true, error: refusal });
      expect(screen.getByText(/Vega Sicilia crate is now on Friday/)).toBeInTheDocument();
      expect(screen.queryByText(/was not moved/)).not.toBeInTheDocument();
    });

    it('reports a refusal that arrives after a later move succeeded', async () => {
      const data = mkData({ events });
      let refuse: (e: Error) => void = () => undefined;
      data.move.mutateAsync.mockReturnValueOnce(new Promise((_, no) => (refuse = no)));
      state.current = data;
      draw();
      drop();
      drop('Milk');
      await settle();
      expect(screen.getByText('Milk is now on Friday, September 18.')).toBeInTheDocument();
      refuse(refusal);
      await settle();
      expect(screen.getByRole('alert')).toHaveTextContent('Vega Sicilia crate was not moved');
    });
  });
});

/* ── `?date=`: how the assistant opens a day ──────────────────────────────── */

describe('CalendarNext — a link that names a day', () => {
  function Nav() {
    const navigate = useNavigate();
    return (
      <>
        <output data-testid="search">{useLocation().search}</output>
        {['?date=2026-11-03', '?date=2026-02-31', '?date=2026-09-17&openModal=true', '?event=e1', '?event=gone'].map((to) => (
          <button key={to} type="button" onClick={() => navigate(`/calendar${to}`)}>
            {`go ${to}`}
          </button>
        ))}
      </>
    );
  }
  const drawAt = (path: string) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <CalendarNext />
        <Nav />
      </MemoryRouter>,
    );
  const go = (to: string) => fireEvent.click(screen.getByRole('button', { name: `go ${to}` }));

  it('moves to and selects the day on arrival, with no sheet, and strips the param', () => {
    drawAt('/calendar?date=2026-12-26');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('December 2026');
    expect(screen.getByRole('gridcell', { name: /Saturday, December 26/ })).toHaveAttribute('data-selected', 'true');
    expect(within(screen.getByRole('region', { name: 'The day' })).getByRole('heading', { level: 2 })).toHaveTextContent(
      'Saturday, December 26',
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('search')).toBeEmptyDOMElement();
  });

  it('does the same when the param changes while the page is up, and again for the same day', () => {
    drawAt('/calendar');
    fireEvent.click(screen.getByRole('button', { name: 'Agenda' }));
    for (let i = 0; i < 2; i += 1) {
      go('?date=2026-11-03');
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('November 2026');
      expect(screen.getByRole('gridcell', { name: /Tuesday, November 3/ })).toHaveAttribute('data-selected', 'true');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Next period' }));
    }
  });

  it('stays on the day view, moved to that day', () => {
    drawAt('/calendar');
    fireEvent.click(screen.getByRole('button', { name: 'Day' }));
    go('?date=2026-11-03');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Tuesday, November 3');
  });

  it('ignores a day that does not exist rather than landing on another one', () => {
    drawAt('/calendar');
    go('?date=2026-02-31');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('September 2026');
  });

  it('still opens the sheet when the link asks for one', () => {
    drawAt('/calendar');
    go('?date=2026-09-17&openModal=true');
    expect(within(screen.getByRole('dialog')).getByLabelText('Date')).toHaveValue('2026-09-17');
  });

  it('opens the entry a link names when it is in the period on screen', () => {
    state.current = mkData({ events: [event({ id: 'e1', title: 'Vega Sicilia crate', date: '2026-09-17' })] });
    drawAt('/calendar');
    go('?event=e1');
    expect(within(screen.getByRole('dialog')).getByLabelText('Title')).toHaveValue('Vega Sicilia crate');
    expect((state.current as ReturnType<typeof mkData>).readEvent).not.toHaveBeenCalled();
  });

  it('goes to the entry a link names when it is in another month', async () => {
    const readEvent = vi.fn().mockResolvedValue(event({ id: 'far', title: 'Harvest dinner', date: '2026-11-03' }));
    state.current = mkData({ readEvent });
    drawAt('/calendar?event=far__occ_2026-11-03');
    await act(async () => undefined);
    expect(readEvent).toHaveBeenCalledWith('far');
    expect(within(screen.getByRole('dialog')).getByLabelText('Title')).toHaveValue('Harvest dinner');
    expect(screen.getByText('November 2026')).toBeInTheDocument();
  });

  it.each([
    ['the next period', () => screen.getByRole('button', { name: 'Next period' })],
    ['another view', () => screen.getByRole('button', { name: 'Agenda' })],
    ['a day', () => screen.getByRole('gridcell', { name: /Thursday, September 17/ })],
  ])('drops a linked entry still waiting for its period once the person moves to %s', async (_, pressed) => {
    const readEvent = vi.fn().mockResolvedValue(event({ id: 'far', title: 'Harvest dinner', date: '2026-11-03' }));
    state.current = mkData({ readEvent, hasEvents: false, isLoading: true });
    const { rerender } = drawAt('/calendar?event=far');
    fireEvent.click(pressed());
    state.current = mkData({ readEvent });
    rerender(
      <MemoryRouter initialEntries={['/calendar']}>
        <CalendarNext />
        <Nav />
      </MemoryRouter>,
    );
    await act(async () => undefined);
    expect(readEvent).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('says whether a linked entry is missing or could not be read', async () => {
    const readEvent = vi.fn().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('Network Error'));
    state.current = mkData({ readEvent });
    drawAt('/calendar');
    go('?event=gone');
    await act(async () => undefined);
    expect(screen.getByRole('alert')).toHaveTextContent('is not in this calendar');
    go('?event=gone');
    await act(async () => undefined);
    expect(screen.getByRole('alert')).toHaveTextContent('The entry you opened could not be read');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
