/**
 * CalendarNext data — the book for one window of days, read straight from the
 * gateway through the authenticated `apiClient`.
 *
 * Why this page does not reuse `hooks/queries/useCalendarQueries`: those hooks
 * are deliberately forgiving in ways a page built under ADR 0020 cannot be.
 * `useCalendarEvents` returns `[]` on any failure in DEV and silently
 * substitutes an IndexedDB copy otherwise (useCalendarQueries.ts:49-63), and
 * the create/update mutations swallow a real 4xx into a fabricated
 * `{ _pending: true }` "saved offline" success (:147-166). Both turn *absence*
 * into *health*: an empty grid that means "the gateway refused" is
 * indistinguishable from a genuinely quiet month. Here a failure is a failure
 * and the page says which register could not be read.
 *
 * It also does not reuse `services/api/calendar.ts`'s `mapApiEvent`, which
 * drops `eventTimeEnd`, `eventDateEnd`, `orderId`, `source`, `reminderEnabled`
 * and `reminderDaysBefore` on the floor (calendar.ts:64-82) — a calendar that
 * cannot read an event's end time cannot draw it, let alone resize it.
 *
 * Every query is keyed by `activeRestaurantId`, so switching restaurant can
 * never leave the previous tenant's events on screen.
 */

import { useCallback, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../../contexts/AuthContext';
import {
  useCalendarEventsSubscription,
  useOrdersSubscription,
} from '../../../contexts/RealtimeContext';
import { apiClient } from '../../../services/api/client';
import { fetchProviders, type Provider } from '../../../services/api/providers';
import { canonicalStatus } from '../../../lib/mudavym/status';
import { daysCovered, expandSeries } from './expand-series';
import { rangeFor, type CalView } from './cal-format';

/* ── The gateway's own shape (calendar.dto.ts CalendarEventResponseDto) ───── */

interface ApiEvent {
  id: string;
  restaurantId: string;
  title: string;
  description?: string;
  eventType: string;
  eventDate: string;
  eventDateEnd?: string;
  allDay: boolean;
  eventTime?: string;
  eventTimeEnd?: string;
  providerId?: string;
  orderId?: string;
  source: string;
  status: EventStatus;
  reminderEnabled: boolean;
  reminderDaysBefore: number;
  /** Written by the reminder cron (ADR 0109); false until it has sent. */
  reminderSent?: boolean;
  color?: string;
  isRecurring: boolean;
  parentEventId?: string;
  occurrenceDate?: string;
  recurrenceRule?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

/**
 * `GET /calendar/reminders/status` — the reminder cron's own account of itself
 * (apps/api-gateway/src/calendar/calendar.controller.ts, route "reminders/status";
 * built in calendar-reminders.service.ts `statusFor`).
 *
 * Four of these fields exist only so the page cannot lie:
 *  - `served` — the cron enumerates opted-in tenants (ADR 0022), so for a house
 *    it does not serve there is no next run to promise. `null` means the opt-in
 *    register itself could not be read.
 *  - `ledgerReadable` — false separates "the run ledger was unreachable" from
 *    "this job has never run", which are the same empty `lastRun` otherwise.
 *  - `unconfirmed` — rows claimed and never confirmed: a crash between claim and
 *    send. Never folded into `sent`.
 *  - `granularity` — the column is INTEGER days, so the sheet must not offer
 *    minutes.
 */
export interface ReminderJobStatus {
  jobName: string;
  cronExpression: string;
  intervalMinutes: number;
  lookaheadDays: number;
  granularity: 'days';
  served: boolean | null;
  servedReason: string | null;
  /**
   * The env switch `CALENDAR_REMINDERS_ENABLED`. OFF by default: the job writes
   * real inbox rows and phone pushes, so it is not gated on the page's design
   * flag. `served: true, armed: false` is a real state — this house would be
   * served and nothing is being sent — and the page must say so.
   */
  armed: boolean;
  armedFlag: string;
  timeZone: string | null;
  ledgerReadable: boolean;
  lastRun: {
    startedAt: string;
    finishedAt: string | null;
    considered: number;
    sent: number;
    deferredQuietHours: number;
    expired: number;
    failed: number;
    truncated: boolean;
    error: string | null;
  } | null;
  nextRunAt: string | null;
  unconfirmed: number | null;
  pending: number | null;
  deliveredToMe: number | null;
  viewer: {
    remindersEnabled: boolean;
    quietHours: { enabled: boolean; start: string; end: string };
    usingDefaults: boolean;
  };
}

/**
 * `GET /calendar/weather?from&to` — the published forecast for this house's own
 * coordinate (`apps/api-gateway/src/calendar/calendar.controller.ts` route
 * "weather"; built in `weather/weather.service.ts` `windowFor`).
 *
 * Three fields exist only so the grid cannot lie about the sky:
 *  - `refusal` — the whole overlay is dark and this is the sentence that says
 *    why. An empty `readings` list with a null refusal is a real "the issuer
 *    published nothing for these dates"; with a refusal it is a failure, and
 *    they must never draw the same.
 *  - `staleReason` — the readings below are real but old, because the refresh
 *    failed. The cells still draw; the page says how old.
 *  - `horizonDays` — NWS publishes seven days, not sixteen. A cell past the
 *    horizon says "beyond the forecast" rather than looking broken.
 */
export interface WeatherReading {
  businessDate: string;
  issuer: string;
  issuerDetail: string | null;
  issuedAt: string;
  fetchedAt: string;
  validFrom: string;
  validTo: string;
  temperatureHigh: number | null;
  temperatureLow: number | null;
  /** The ISSUER's own unit, unconverted. NWS publishes F for US locations. */
  temperatureUnit: 'C' | 'F';
  /** Percent, or null where the issuer published none — never 0. */
  precipitationProbability: number | null;
  precipitationAmountMm: number | null;
  windSummary: string | null;
  shortForecast: string | null;
}

export interface WeatherAdvisory {
  headline: string;
  event: string;
  severity: string | null;
  onset: string | null;
  ends: string | null;
}

export interface WeatherWindow {
  from: string;
  to: string;
  coordinate: { latitude: number; longitude: number } | null;
  readings: WeatherReading[];
  forecastInAdvance: WeatherReading[];
  refusal: string | null;
  refusalReason:
    | 'no-coordinate'
    | 'outside-coverage'
    | 'issuer-unreachable'
    | 'issuer-refused'
    | 'issuer-malformed'
    | 'store-unreadable'
    | null;
  staleReason: string | null;
  ageMinutes: number | null;
  issuer: string;
  horizonDays: number | null;
  advisories: WeatherAdvisory[];
  advisoriesReadable: boolean;
}

/**
 * `GET /calendar/day-record?from&to` — what each PASSED day held, and the
 * forecast that stood before it began (ADR 0111 slice 3).
 *
 * `recorded.covers` is `null`, never 0, when no check on the day carried a
 * cover count: a POS that does not send them and a night nobody came are
 * different facts. `line` is the sentence the cell prints, built by the
 * gateway so the page cannot soften it.
 *
 * `recorded.netSales` is the day's NET takings, the sum of `pos_checks.subtotal`
 * before tax and surcharge (ADR 0287), drawn in the day panel and never in the
 * cell. `null` when no check carried a subtotal; `netSalesCheckCount` below
 * `checkCount` means a partial sum. Both keys are optional on purpose: a
 * payload without them (a gateway from before ADR 0287) draws no takings at
 * all, rather than "net sales not recorded" for a figure that was never asked.
 */
export interface ReconciledDay {
  businessDate: string;
  recorded: {
    covers: number | null;
    netSales?: number | null;
    netSalesCheckCount?: number;
    checkCount: number;
    excluded: boolean;
    exclusionReason: string | null;
  } | null;
  forecastInAdvance: {
    issuer: string;
    issuedAt: string;
    leadDays: number;
    temperatureHigh: number | null;
    temperatureLow: number | null;
    temperatureUnit: 'C' | 'F';
    precipitationProbability: number | null;
    shortForecast: string | null;
  } | null;
  /**
   * What the nearest station actually MEASURED on this day (added 2026-09-04).
   * Null when no station reported it.
   */
  observed: {
    stationId: string;
    stationName: string | null;
    observationCount: number;
    temperatureHigh: number | null;
    temperatureLow: number | null;
    temperatureUnit: 'C' | 'F';
    precipitationTotalMm: number | null;
  } | null;
  /**
   * The forecast's error on this day: absolute degrees CELSIUS between the
   * forecast high and the observed high. **Lower is better** — it is an error,
   * not a goodness. Null when either side is missing.
   */
  forecastErrorC: number | null;
  /** Why there is no score, in the gateway's own words. Null when there is one. */
  scoreWithheld: string | null;
  /**
   * The sentence the cell prints. Built by the gateway so the page cannot
   * soften it; it already carries the error when there is one.
   */
  line: string;
}

export interface DayRecordWindow {
  from: string;
  to: string;
  days: ReconciledDay[];
  /**
   * The currency every `netSales` is in (ADR 0117 Q25). `code: null` is a
   * house that never recorded one; `readable: false` is a read that failed.
   */
  currency?: { code: string | null; readable: boolean };
  /**
   * Set when this viewer does not see the house's money (ADR 0287 F1: owners
   * and managers do; every other role does not). The gateway then leaves
   * `netSales`, `netSalesCheckCount` and `currency` out, and the page draws no
   * takings at all, not "not recorded".
   */
  takingsWithheld?: true;
  /**
   * False: this house has never had a POS check land. Null: the sales register
   * refused (`recordedRefusal` is set), so that is not known, and no line may
   * say "no register" (ADR 0287 §Forks F4). A gateway from before F4 sent
   * `false` beside a refusal; the page reads `recordedRefusal` first either way.
   */
  posConnected: boolean | null;
  recordedRefusal: string | null;
  weatherRefusal: string | null;
  pairsWritten: number;
}

export type EventStatus = 'pending' | 'approved' | 'dismissed' | 'completed' | 'cancelled';

export interface EventTypeRow {
  id: string;
  name: string;
  color: string;
  icon?: string;
  /** The gateway's own field name — the eight built-ins are `true` (calendar.service.ts:799-856). */
  isDefault: boolean;
}

export interface CalEvent {
  /** Display id — for a virtual occurrence this is `<seriesId>__occ_<date>`. */
  id: string;
  /** The row the gateway will actually mutate. */
  seriesId: string;
  /** True when this row is a client-expanded occurrence of a recurring series. */
  isOccurrence: boolean;
  title: string;
  description: string | null;
  type: string;
  /** Local `YYYY-MM-DD`. */
  date: string;
  endDate: string | null;
  /**
   * Set only on the copy drawn on a later day of a multi-day entry: the
   * entry's own first day. That copy fills its day (no start time is drawn
   * again) and cannot be dragged; the first day's line moves the entry.
   */
  continuesFrom?: string;
  startTime: string | null;
  endTime: string | null;
  allDay: boolean;
  status: EventStatus;
  providerId: string | null;
  orderId: string | null;
  source: string;
  color: string | null;
  isRecurring: boolean;
  /** The gateway's rule, passed through verbatim for client-side expansion. */
  recurrenceRule?: Record<string, unknown>;
  reminderEnabled: boolean;
  reminderDaysBefore: number | null;
  /**
   * True once the server job has sent this entry's reminder. Until 2026-09-03
   * this column had no writer at all (calendar.service.ts:1118 read it and
   * nothing wrote it); the sheet now shows it so an operator can tell a
   * reminder that went out from one still waiting.
   */
  reminderSent: boolean;
}

/**
 * The largest page the gateway will serve: `GetCalendarEventsQueryDto.limit`
 * carries `@Max(500)` (apps/api-gateway/src/calendar/dto/calendar.dto.ts).
 */
const EVENT_WINDOW_LIMIT = 500;

/**
 * How many pages one window may read: 10 × 500 = 5,000 entries. The densest
 * window the page draws is the 90-day agenda; a house past 55 entries a day
 * for a quarter is told the view is partial rather than left waiting on an
 * unbounded read.
 */
export const EVENT_WINDOW_MAX_PAGES = 10;

/**
 * An order a calendar line links to, as the calendar list carries it
 * (`withOrders=true`, calendar.service.ts `readLinkedOrders`): only this
 * house's orders, only the ones this window links to.
 */
export interface LinkedOrder {
  id: string;
  orderNumber: string | null;
  /** The orders book's own status, unconverted (`PROCUREMENT` SCREAMING_SNAKE). */
  status: string;
}

/** The calendar's spine: the event types that describe goods arriving. */

const DELIVERY_TYPES = new Set(['delivery', 'delivery_eta', 'order']);

/** An order the orders book says has landed. `partially_received` has not. */
const ARRIVED = new Set(['delivered', 'verified', 'completed']);

export function isDelivery(e: CalEvent): boolean {
  return DELIVERY_TYPES.has(e.type);
}

/** An order's state in the words a house uses, never the book's code. */
const ORDER_WORDS: Record<string, string> = {
  draft: 'still a draft',
  negotiating: 'being agreed with the vendor',
  pending: 'not sent yet',
  pending_approval: 'waiting for approval',
  approved: 'approved, not sent yet',
  ordered: 'sent to the vendor',
  in_transit: 'on the way',
  delivered: 'arrived',
  partially_received: 'partly arrived',
  verified: 'arrived and checked',
  completed: 'arrived',
  cancelled: 'cancelled',
  rejected: 'turned down',
};

/**
 * `canonicalStatus` reads anything it does not know as `pending`; a line that
 * printed "not sent yet" for an order in a state this page has never heard of
 * would be a guess, so an unknown state is quoted as the book wrote it.
 */
export function orderStateWords(raw: string): string {
  const known = canonicalStatus(raw);
  const lower = (raw ?? '').trim().toLowerCase().replace(/-/g, '_');
  if (lower === '' || known !== 'pending' || lower === 'pending') return ORDER_WORDS[known];
  return `marked “${lower.replace(/_/g, ' ')}”`;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}

function toCalEvent(raw: ApiEvent): CalEvent {
  return {
    id: raw.id,
    seriesId: raw.id,
    isOccurrence: false,
    title: raw.title,
    description: str(raw.description),
    type: raw.eventType,
    date: String(raw.eventDate).split('T')[0],
    endDate: raw.eventDateEnd ? String(raw.eventDateEnd).split('T')[0] : null,
    startTime: str(raw.eventTime),
    endTime: str(raw.eventTimeEnd),
    allDay: !!raw.allDay,
    status: raw.status ?? 'pending',
    providerId: str(raw.providerId),
    orderId: str(raw.orderId),
    source: raw.source ?? 'manual',
    color: str(raw.color),
    isRecurring: !!raw.isRecurring,
    recurrenceRule: raw.recurrenceRule,
    reminderEnabled: !!raw.reminderEnabled,
    reminderSent: raw.reminderSent === true,
    reminderDaysBefore:
      typeof raw.reminderDaysBefore === 'number' && Number.isFinite(raw.reminderDaysBefore)
        ? raw.reminderDaysBefore
        : null,
  };
}

/** HTTP status of a rejected apiClient call, when there is one. */
function statusOf(err: unknown): number | null {
  const r = (err as { response?: { status?: number } } | null)?.response;
  return typeof r?.status === 'number' ? r.status : null;
}

function messageOf(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return 'unknown error';
}

export interface CalendarPayload {
  title: string;
  eventType: string;
  eventDate: string;
  /** `null` clears a stored end day on update. */
  eventDateEnd?: string | null;
  allDay?: boolean;
  eventTime?: string;
  eventTimeEnd?: string;
  providerId?: string;
  orderId?: string;
  status?: EventStatus;
  description?: string;
  color?: string;
  reminderEnabled?: boolean;
  reminderDaysBefore?: number;
  recurrence?: {
    frequency: string;
    interval: number;
    daysOfWeek?: number[];
    endType: string;
    endAfterCount?: number;
    endOnDate?: string;
  };
}

/**
 * `PATCH /calendar/events/:id` accepts a strict whitelist —
 * UpdateCalendarEventDto (calendar.dto.ts:229-296) has **no** `providerId`,
 * `orderId` or `recurrence`, and the gateway runs `forbidNonWhitelisted`.
 * Sending one 400s the whole edit, so the vendor link and the repeat rule are
 * create-time only; the sheet says so rather than offering a control that
 * throws.
 */
const UPDATABLE = [
  'title',
  'description',
  'eventType',
  'eventDate',
  'eventDateEnd',
  'allDay',
  'eventTime',
  'eventTimeEnd',
  'status',
  'reminderEnabled',
  'reminderDaysBefore',
  'color',
] as const;

export function updatablePart(patch: Partial<CalendarPayload>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of UPDATABLE) {
    const v = (patch as Record<string, unknown>)[key];
    if (v !== undefined) out[key] = v;
  }
  return out;
}

export interface CalendarFilter {
  /** Free text over title, note and vendor name. */
  q?: string;
  /** One `eventType` value, or '' for every type. */
  type?: string;
}

export function useCalendarNextData(view: CalView, cursor: Date, filter: CalendarFilter = {}) {
  const { activeRestaurantId, houseResolved } = useAuth();
  const restaurantId = activeRestaurantId ?? '';
  const qc = useQueryClient();
  const { start, end } = useMemo(() => rangeFor(view, cursor), [view, cursor]);

  /**
   * The whole window, page by page. One page is the gateway's maximum, 500
   * (`@Max(500)`); a busy 90-day agenda can hold more, and drawing only the
   * first page made every count on the page short without saying so. The
   * first answer carries `total`, so the remaining pages are asked for
   * together, and the gateway breaks start-date ties by id so no row repeats
   * or falls between two pages. Past `EVENT_WINDOW_MAX_PAGES` the page says
   * the view is partial instead of reading forever.
   *
   * `withOrders=true`: each page also carries the orders its rows link to,
   * from this house's book. The page used to read the orders book itself and
   * got its newest 50 orders, so a delivery linked to any older order read
   * "order not in the book" and never ruled off.
   */
  const eventsQ = useQuery({
    queryKey: ['mudavym', 'calendar', 'events', restaurantId, start, end],
    enabled: !!restaurantId,
    staleTime: 60_000,
    queryFn: async () => {
      type Page = {
        events: ApiEvent[];
        total?: number;
        hasMore?: boolean;
        linkedOrders?: LinkedOrder[];
        linkedOrdersReadable?: boolean;
      };
      // `includeEarlierSeries`: a series that began before the window still
      // falls inside it (sweep 2026-09-28 row 16).
      const base = `/calendar/events?startDate=${start}&endDate=${end}&limit=${EVENT_WINDOW_LIMIT}&includeEarlierSeries=true`;
      let withOrders = true;
      const read = async (page: number) =>
        (
          await apiClient.get<Page>(
            `${base}&page=${page}${withOrders ? '&withOrders=true' : ''}`,
          )
        ).data ?? { events: [] };

      let first: Page;
      try {
        first = await read(1);
      } catch (err) {
        // A gateway deployed before `withOrders` refuses the unknown field
        // with a 400 (the pipe runs `forbidNonWhitelisted`). The entries are
        // still readable without it; the orders are then unknown, and the
        // page says so rather than going dark while the deploys catch up.
        if (statusOf(err) !== 400) throw err;
        withOrders = false;
        first = await read(1);
      }
      const pages: Page[] = [first];
      const total = typeof first.total === 'number' ? first.total : null;
      if (first.hasMore === true && total !== null) {
        const count = Math.min(Math.ceil(total / EVENT_WINDOW_LIMIT), EVENT_WINDOW_MAX_PAGES);
        const rest = await Promise.all(
          Array.from({ length: count - 1 }, (_, i) => read(i + 2)),
        );
        pages.push(...rest);
      }

      const seen = new Set<string>();
      const rows: CalEvent[] = [];
      const orders = new Map<string, LinkedOrder>();
      // Known only when every page answered it: a page that could not read
      // the orders book leaves its lines' orders unknown, never "not in the
      // book". A gateway that predates `withOrders` sends no flag at all.
      let ordersReadable = withOrders;
      for (const p of pages) {
        for (const raw of p.events ?? []) {
          if (seen.has(raw.id)) continue;
          seen.add(raw.id);
          rows.push(toCalEvent(raw));
        }
        if (p.linkedOrdersReadable !== true) ordersReadable = false;
        for (const o of p.linkedOrders ?? []) orders.set(o.id, o);
      }
      const last = pages[pages.length - 1];
      return {
        rows,
        total,
        hasMore: last.hasMore === true,
        orders: ordersReadable ? orders : null,
      };
    },
  });

  const typesQ = useQuery({
    queryKey: ['mudavym', 'calendar', 'event-types', restaurantId],
    enabled: !!restaurantId,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const res = await apiClient.get<EventTypeRow[]>(`/calendar/event-types/${restaurantId}`);
      return res.data ?? [];
    },
  });

  const providersQ = useQuery({
    queryKey: ['mudavym', 'calendar', 'providers', restaurantId],
    enabled: !!restaurantId,
    staleTime: 5 * 60_000,
    queryFn: () => fetchProviders(restaurantId),
  });

  /**
   * The reminder job's status. Its own query rather than a field on the events
   * read, because it must survive an events failure: a page whose calendar read
   * 500s still has to be able to say whether reminders are being sent.
   * `staleTime` is one interval — asking more often than the job runs tells the
   * reader nothing new.
   */
  const reminderQ = useQuery({
    queryKey: ['mudavym', 'calendar', 'reminder-status', restaurantId],
    enabled: !!restaurantId,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    queryFn: async () => {
      const res = await apiClient.get<ReminderJobStatus>('/calendar/reminders/status');
      return res.data;
    },
  });

  /**
   * The weather overlay (ADR 0111 slice 2).
   *
   * Its own query, keyed on the window, so a calendar read that 500s still
   * leaves the sky readable and vice versa. `staleTime` is 15 minutes against a
   * gateway max age of 60: asking more often than the issuer republishes tells
   * the reader nothing, and the gateway will not call NWS again inside the hour
   * anyway — it answers from the register it kept.
   */
  const weatherQ = useQuery({
    queryKey: ['mudavym', 'calendar', 'weather', restaurantId, start, end],
    enabled: !!restaurantId,
    staleTime: 15 * 60_000,
    queryFn: async () => {
      const res = await apiClient.get<WeatherWindow>(
        `/calendar/weather?from=${start}&to=${end}`,
      );
      return res.data;
    },
  });

  /**
   * What the passed days in this window actually held (ADR 0111 slice 3).
   *
   * Separate from the weather read even though the gateway composes both,
   * because the two registers refuse separately: "no POS is connected" and "no
   * location is set" are different sentences and a cell prints a different one
   * for each.
   */
  const recordQ = useQuery({
    queryKey: ['mudavym', 'calendar', 'day-record', restaurantId, start, end],
    enabled: !!restaurantId,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const res = await apiClient.get<DayRecordWindow>(
        `/calendar/day-record?from=${start}&to=${end}`,
      );
      return res.data;
    },
  });

  /**
   * Anything else in the app moving a calendar row refreshes this window — and
   * so does an order moving, since a linked order arriving rules its line off.
   */
  const refetchEvents = useCallback(() => {
    void eventsQ.refetch();
  }, [eventsQ]);
  useCalendarEventsSubscription(refetchEvents);
  useOrdersSubscription(refetchEvents);

  /* ── The window, with recurring series expanded into their occurrences ──── */

  const series = useMemo(() => {
    const rows = eventsQ.data?.rows;
    if (!rows) return { events: [] as CalEvent[], unexpanded: [] as Array<{ id: string; title: string; reason: string }> };
    // Day-key arithmetic only (expand-series.ts): the browser's zone never
    // moves a house calendar day.
    const out = expandSeries(rows, start, end);
    const titleOf = new Map(rows.map((r) => [r.id, r.title]));
    return {
      events: out.events as CalEvent[],
      unexpanded: out.unexpanded.map((u) => ({ ...u, title: titleOf.get(u.id) ?? '' })),
    };
  }, [eventsQ.data, start, end]);
  const events = series.events;

  const providersById = useMemo(() => {
    const rows = providersQ.data;
    if (!rows) return null;
    return new Map<string, Provider>(rows.map((p) => [p.id, p]));
  }, [providersQ.data]);

  /** null until the window has answered with a readable orders book. */
  const ordersById: Map<string, LinkedOrder> | null = eventsQ.data?.orders ?? null;

  /**
   * Ruled off — the account for this line is settled. Two honest sources, and
   * only two: the calendar's own `completed` status, and (when the orders book
   * has answered) a linked order the book says arrived. While the orders book
   * is unknown, only the first can rule a line off, and the page says so.
   */
  const isRuledOff = useCallback(
    (e: CalEvent): boolean => {
      if (e.status === 'completed') return true;
      if (!e.orderId || !ordersById) return false;
      const order = ordersById.get(e.orderId);
      return !!order && ARRIVED.has(canonicalStatus(order.status));
    },
    [ordersById],
  );

  /**
   * The search box and the type picker narrow what is DRAWN, never what was
   * read — `events` above stays the honest window, so the counts in the
   * standing line and the "N hidden by the filter" note both come from it.
   */
  const q = (filter.q ?? '').trim().toLowerCase();
  const typeFilter = filter.type ?? '';
  const shown = useMemo(() => {
    if (!q && !typeFilter) return events;
    return events.filter((e) => {
      if (typeFilter && e.type !== typeFilter) return false;
      if (!q) return true;
      const vendor = e.providerId ? (providersById?.get(e.providerId)?.name ?? '') : '';
      return `${e.title} ${e.description ?? ''} ${vendor}`.toLowerCase().includes(q);
    });
  }, [events, q, typeFilter, providersById]);

  /**
   * Each entry on every day of the window it covers (QA round 4 B5): a
   * closure from the 28th to the 3rd is on all seven days, and on the 1st to
   * the 3rd when the window is the new month. Only the DRAWING repeats; the
   * counts read `events`, one per entry.
   */
  const byDay = useMemo(() => {
    const m = new Map<string, CalEvent[]>();
    const put = (key: string, e: CalEvent) => {
      const list = m.get(key);
      if (list) list.push(e);
      else m.set(key, [e]);
    };
    for (const e of shown) {
      for (const key of daysCovered(e.date, e.endDate, start, end)) {
        put(key, key === e.date ? e : { ...e, continuesFrom: e.date });
      }
    }
    for (const list of m.values()) {
      list.sort((a, b) => {
        if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
        return (a.startTime ?? '99:99').localeCompare(b.startTime ?? '99:99');
      });
    }
    return m;
  }, [shown, start, end]);

  /**
   * One lookup per cell. Built from the gateway's own arrays rather than
   * re-derived: the newest-per-day rule lives server-side (weather.service.ts
   * `newestPerDay`) so the grid and the register can never disagree about which
   * issuance a day is showing.
   */
  const weatherByDay = useMemo(() => {
    const rows = weatherQ.data?.readings;
    if (!rows) return null;
    return new Map<string, WeatherReading>(rows.map((r) => [r.businessDate, r]));
  }, [weatherQ.data]);

  const recordByDay = useMemo(() => {
    const rows = recordQ.data?.days;
    if (!rows) return null;
    return new Map<string, ReconciledDay>(rows.map((r) => [r.businessDate, r]));
  }, [recordQ.data]);

  /* ── Mutations ─────────────────────────────────────────────────────────── */

  const invalidate = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ['mudavym', 'calendar'] });
  }, [qc]);

  const create = useMutation({
    mutationFn: async (payload: CalendarPayload) => {
      const res = await apiClient.post<ApiEvent>('/calendar/events', payload);
      return toCalEvent(res.data);
    },
    onSuccess: invalidate,
  });

  const update = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Partial<CalendarPayload> }) => {
      const res = await apiClient.patch<ApiEvent>(`/calendar/events/${id}`, updatablePart(patch));
      return toCalEvent(res.data);
    },
    onSuccess: invalidate,
  });

  /** A drag. Apart from `update`, so a refused move and a refused save cannot answer for each other. */
  const move = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Partial<CalendarPayload> }) => {
      const res = await apiClient.patch<ApiEvent>(`/calendar/events/${id}`, updatablePart(patch));
      return toCalEvent(res.data);
    },
    onSuccess: invalidate,
  });

  /** One entry by its id, wherever its date is; null when this house has no such entry. */
  const readEvent = async (id: string): Promise<CalEvent | null> => {
    try {
      const res = await apiClient.get<ApiEvent>(`/calendar/events/${encodeURIComponent(id)}`);
      return toCalEvent(res.data);
    } catch (err) {
      if (statusOf(err) === 404) return null;
      throw err;
    }
  };

  const remove = useMutation({
    mutationFn: async ({ id, scope }: { id: string; scope?: 'this' | 'all' }) => {
      await apiClient.delete(`/calendar/events/${id}${scope === 'all' ? '?scope=all' : ''}`);
    },
    onSuccess: invalidate,
  });

  const createType = useMutation({
    mutationFn: async (row: { name: string; color: string }) => {
      const res = await apiClient.post<EventTypeRow>('/calendar/event-types', {
        restaurantId,
        name: row.name,
        color: row.color,
        icon: 'tag',
      });
      return res.data;
    },
    onSuccess: invalidate,
  });

  const deleteType = useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete(`/calendar/event-types/${id}`);
    },
    onSuccess: invalidate,
  });

  /* ── What the page is allowed to claim ─────────────────────────────────── */

  const eventsError = eventsQ.error;
  const forbidden = statusOf(eventsError) === 403;

  return {
    /** Window bounds actually requested — quoted in the error line. */
    start,
    end,
    events,
    shown,
    /** Rows the filter is holding back — never silently dropped. */
    hiddenByFilter: events.length - shown.length,
    byDay,
    /** undefined until the first answer; the grid draws days either way. */
    hasEvents: eventsQ.data !== undefined,
    /** Past the read cap — say so rather than draw a short period as whole. */
    truncated: eventsQ.data?.hasMore === true,
    /** How many entries were read and drawn, against `windowTotal`. */
    windowRead: eventsQ.data?.rows.length ?? 0,
    windowTotal: eventsQ.data?.total ?? null,
    /** Repeating entries whose dates could not be drawn — the page names them. */
    unexpandedSeries: series.unexpanded,
    isLoading: eventsQ.isLoading,
    isError: eventsQ.isError,
    forbidden,
    errorMessage: messageOf(eventsError),
    // Not a conclusion until the houses have been read (houseResolved).
    noRestaurant: !restaurantId && houseResolved !== false,
    /** Settles with the entries' own read, and rejects when that read fails. */
    refetch: () => {
      void typesQ.refetch();
      void providersQ.refetch();
      void reminderQ.refetch();
      void weatherQ.refetch();
      void recordQ.refetch();
      return eventsQ.refetch({ throwOnError: true });
    },

    /**
     * The server-side reminder job. `status` is null until the gateway answers;
     * `isError` is the branch that must render words, because a reminder page
     * that cannot read the job must not imply the job is fine.
     */
    reminderJob: {
      status: reminderQ.data ?? null,
      isLoading: reminderQ.isLoading,
      isError: reminderQ.isError,
      errorMessage: messageOf(reminderQ.error),
      refetch: () => {
        void reminderQ.refetch();
      },
    },

    /**
     * The sky over this window, and the record of the days that have passed.
     *
     * `byDay` is the newest issuance for each date; `recordByDay` the passed
     * days' reconciliation. Both are Maps so a cell is one lookup, and both are
     * `null`-when-unknown rather than empty-when-unknown: `isError` on either
     * makes the page say which register went dark, never draw a clear sky.
     */
    weather: {
      window: weatherQ.data ?? null,
      byDay: weatherByDay,
      isLoading: weatherQ.isLoading,
      isError: weatherQ.isError,
      errorMessage: messageOf(weatherQ.error),
    },
    record: {
      window: recordQ.data ?? null,
      byDay: recordByDay,
      isLoading: recordQ.isLoading,
      isError: recordQ.isError,
      errorMessage: messageOf(recordQ.error),
    },

    eventTypes: typesQ.data ?? [],
    typesKnown: typesQ.data !== undefined,
    providersById,
    providerList: providersQ.data ?? [],
    providersKnown: providersById !== null,
    ordersById,
    ordersKnown: ordersById !== null,
    isRuledOff,

    create,
    update,
    move,
    readEvent,
    remove,
    createType,
    deleteType,
  };
}

export type CalendarData = ReturnType<typeof useCalendarNextData>;
