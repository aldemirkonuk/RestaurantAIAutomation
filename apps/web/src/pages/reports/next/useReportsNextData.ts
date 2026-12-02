/**
 * ReportsNext data layer — every figure on the sheet, and nothing else.
 *
 * Pass one hard-wired seven queries. This one reads the SHEET: whatever
 * analyses the reader has laid on the paper are the analyses that are fetched,
 * through `useQueries`, one query each so a single failure never blanks the
 * rest. Taking a cutting off stops its request; putting one on starts it. The
 * catalogue (`rp-catalogue.tsx`) owns the path and the decoder for each id, so
 * this file knows about HTTP and tenancy and nothing about analytics.
 *
 * The insight feed is fetched whether or not "The reading" is on the sheet,
 * because the ⌘K palette searches it. That is the one query the reader cannot
 * turn off, and it is stated here rather than hidden in the palette.
 *
 * Every catalogue path is behind the class-level `JwtAuthGuard`
 * (`apps/api-gateway/src/analytics/analytics.controller.ts:85`), so they go
 * through the shared `apiClient` — a raw `fetch` sends no bearer token and
 * 401s into a silently empty panel, which is exactly the failure ADR 0020
 * exists to stop. `src/__tests__/no-raw-gateway-fetch.test.ts` enforces it.
 *
 * Tenant-keying: every query key carries `activeRestaurantId`, so switching
 * restaurant refetches rather than re-labelling the previous tenant's rows.
 *
 * The honesty contract, in one line: this file NEVER substitutes a zero for a
 * missing value. The engine returns `null` for "unknown" in a dozen places
 * (`financial.inventoryValue`, `financial.cogs`, `forecast.totalForecastDemand`,
 * `menuEngineering.items[].marginPerBottle`); the catalogue's decoders preserve
 * those nulls, and the cuttings render them as em dashes.
 */

import { useCallback, useMemo, useRef } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { apiClient } from '@/services/api/client';
import { settingsApi } from '@/services/api/settings';
import { useUserPreferences } from '@/hooks/useUserPreferences';
import { useAuthStore } from '@/stores/authStore';
import { failureOf, heldBackFailure, isWithheldAnswer, num, RegisterWithheld, type Failure } from './rp-format';
import { compareOffered } from './rp-registers-trade';
import { CATALOGUE, defaultGraph, graphOrDefault, type ReadingFeed } from './rp-catalogue';
import { readsRegister } from './rp-spec';
import type { ComboPick } from './rp-combo';
import { useGoalsDesk, type GoalsDesk } from './useGoalsDesk';
import { useReportExports, type ExportDesk } from './useReportExports';
import { warmRead, warmWrite, type WarmOwner } from './rp-warm';
import {
  ANALYSIS_IDS,
  DEFAULT_ON,
  DEFAULT_SLOTS,
  IDS_ADDED_IN_V3,
  isAnalysisId,
  isGraphType,
  SHEET_MIN_H,
  SHEET_MIN_W,
  type AnalysisId,
  type Cutting,
  type GraphType,
  type SheetState,
} from './rp-sheet';

export type { ReadingFeed, ReadingRow } from './rp-catalogue';

/* ────────────────────────────────────────────── one register's state ───── */

/**
 * A register is exactly one of four things, and the sheet renders four
 * different surfaces for them: in flight, refused, answered-and-empty,
 * answered. `loading` and `failure` are never both true.
 */
export interface Register<T> {
  data: T | undefined;
  loading: boolean;
  failure: Failure | null;
  refetch: () => void;
}

/** Exported so a write elsewhere (`useGoalsDesk`) can invalidate this read. */
export const ROOT = 'reports-next';

/* ────────────────────────────────────────────────── the sheet itself ───── */

/**
 * The arrangement is a USER preference, not tenant data — the same reader
 * keeps their sheet across restaurants — so it rides the existing per-user
 * preferences API (`PATCH /users/:id/preferences`, deep-merged server-side by
 * `user-preferences.service.ts`) under its own key. A NEW key on purpose:
 * writing to the legacy page's `dashboardBlocks` would rewrite a layout in a
 * block vocabulary the legacy canvas cannot read.
 *
 * v2 adds `g` (the drawing) and `on` (whether the cutting is on the sheet at
 * all) to each block. A v1 blob — position only, with `hidden` — still decodes:
 * the ids did not change, so an arrangement saved by the first pass survives
 * into this one with every cutting drawn its default way.
 */
const SHEET_PREF_KEY = 'reportsSheet';

/**
 * v3 adds two analyses — the goals desk and the benchmark — and one rule about
 * what a MISSING id means. `encodeSheet` writes every id, on or off, so an id
 * that is absent from a stored blob cannot mean "the reader took it off": it
 * can only mean the analysis did not exist when that sheet was written. Those
 * are put back on (`IDS_ADDED_IN_V3`), which is why a reader who ruled off a
 * sheet last week still gets the goals desk the founder asked to be visible,
 * without a reader who deliberately took a cutting off having it forced back.
 */
const SHEET_PREF_KEY_VERSIONS = [1, 2, 3, 4];
/** v4: block order is the narrow reading order (`projectCuttings`). */
const SHEET_VERSION = 4;

interface StoredBlock {
  i?: unknown;
  x?: unknown;
  y?: unknown;
  w?: unknown;
  h?: unknown;
  /** v2: the drawing this cutting is set to. */
  g?: unknown;
  /** v2: on the sheet at all. */
  on?: unknown;
  /** The bars-and-line pick, `{ b, l }` (measure keys). Optional in v4. */
  c?: unknown;
  /** v1: taken off the sheet. */
  hidden?: unknown;
}

interface StoredSheet {
  v?: number;
  blocks?: StoredBlock[];
}

export function defaultSheet(): SheetState {
  return {
    cuttings: DEFAULT_ON.map((id) => ({
      id,
      slot: DEFAULT_SLOTS[id],
      graph: defaultGraph(id),
    })),
  };
}

/**
 * Decode defensively: a stored sheet is user input that has been through a
 * JSONB column. An unknown id is dropped, a missing slot falls back to its
 * default, a graph type the analysis no longer supports falls back to that
 * analysis's first truthful drawing — so adding a cutting, or withdrawing a
 * drawing that turned out to be a lie, never orphans a saved sheet, and a
 * corrupt blob degrades to the default rather than to a blank page.
 *
 * A sheet the reader deliberately emptied is NOT the same as a corrupt one:
 * an empty sheet whose blob still named known ids is honoured as empty.
 */
export function decodeSheet(stored: unknown): SheetState {
  const s = stored as StoredSheet | undefined;
  if (!s || !Array.isArray(s.blocks) || !SHEET_PREF_KEY_VERSIONS.includes(Number(s.v)))
    return defaultSheet();
  const cuttings: Cutting[] = [];
  const seen = new Set<AnalysisId>();
  for (const b of s.blocks) {
    const id = b?.i;
    if (!isAnalysisId(id) || seen.has(id)) continue;
    seen.add(id);
    if (b?.on === false || b?.hidden === true) continue;
    const x = num(b?.x);
    const y = num(b?.y);
    const w = num(b?.w);
    const h = num(b?.h);
    const slot =
      x !== null && y !== null && w !== null && h !== null
        ? { x, y, w: Math.max(SHEET_MIN_W, w), h: Math.max(SHEET_MIN_H, h) }
        : DEFAULT_SLOTS[id];
    const graph = isGraphType(b?.g) ? graphOrDefault(id, b.g) : defaultGraph(id);
    const combo = decodeCombo(b?.c);
    cuttings.push(combo ? { id, slot, graph, combo } : { id, slot, graph });
  }
  if (seen.size === 0) return defaultSheet();

  // An analysis introduced after this blob was written was never offered to
  // this reader, so its absence is not a decision. It lands at the foot, where
  // it cannot appear underneath something already being read.
  if (Number(s.v) < 3) {
    let foot = cuttings.reduce((m, c) => Math.max(m, c.slot.y + c.slot.h), 0);
    for (const id of IDS_ADDED_IN_V3) {
      if (seen.has(id)) continue;
      const slot = { ...DEFAULT_SLOTS[id], x: 0, y: foot };
      cuttings.push({ id, slot, graph: defaultGraph(id) });
      foot += slot.h;
    }
  }
  // Before v4 the blocks were written in catalogue order, which says nothing;
  // the reading order then was the wide sheet's, row then column.
  if (Number(s.v) < 4) cuttings.sort((a, b) => a.slot.y - b.slot.y || a.slot.x - b.slot.x);
  return { cuttings };
}

/** A stored bars-and-line pick, or nothing: two short, different keys. */
function decodeCombo(c: unknown): ComboPick | undefined {
  const o = c as { b?: unknown; l?: unknown } | null | undefined;
  const key = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 64;
  if (!o || typeof o !== 'object' || !key(o.b) || !key(o.l) || o.b === o.l) return undefined;
  return { bars: o.b as string, line: o.l as string };
}

export function encodeSheet(state: SheetState): StoredSheet {
  const on = new Set(state.cuttings.map((c) => c.id));
  return {
    v: SHEET_VERSION,
    // The cuttings go first and in the sheet's own order: on a narrow ruling
    // two row-mates are clamped to the same column and the grid breaks the tie
    // by list order, so the order is the phone's reading order and must
    // survive a save (`liftCuttings`). Every id is still written, on or off,
    // so "I took that one off" is a stored fact rather than an absence a later
    // release could read as "never seen".
    blocks: [
      ...state.cuttings.map((c) => ({
        i: c.id,
        ...c.slot,
        g: c.graph,
        on: true,
        ...(c.combo ? { c: { b: c.combo.bars, l: c.combo.line } } : {}),
      })),
      ...ANALYSIS_IDS.filter((id) => !on.has(id)).map((id) => ({
        i: id,
        on: false,
      })),
    ],
  };
}

/* ─────────────────────────────────────────────────────── the hook ──────── */

export interface ReportsNextData {
  restaurantId: string | null;
  /**
   * When the oldest kept read on screen was read (rp-warm.ts), while its
   * register reads again; null when every register on screen is this load's.
   */
  warmAt?: number | null;
  /**
   * The goals desk's writes. It lives behind this hook rather than beside it so
   * the page has exactly ONE data seam: everything the page does to the
   * gateway — every read and the four writes — arrives through here, which is
   * what lets the render-contract tests hold the page still by mocking one
   * thing (`ReportsNext.test.tsx`).
   */
  goalsDesk: GoalsDesk;
  /**
   * The export desk (OD-81): a cutting written up by the gateway to a CSV and a
   * print page, with the status the server holds. Behind this seam for the same
   * reason as the goals desk.
   */
  exportDesk: ExportDesk;
  /** One entry per analysis currently being read. Absent = not on the sheet. */
  registers: Partial<Record<AnalysisId, Register<unknown>>>;
  /** Always read, on the sheet or not: the ⌘K palette searches it. */
  reading: Register<ReadingFeed>;
  /** The till window is the ONLY period control on the page — see the note. */
  tillDays: number;
  setTillDays: (days: number) => void;
  /**
   * Reads, ahead of the click, what a till window would show: the same read the click makes, under
   * the same key, so the click paints from the cache. Stable. Nothing is read for the window already
   * showing, for a held staff window, for a register kept from this role, or before the house and
   * role are known; a withheld answer is never kept in the warm store.
   */
  warmTillWindow: (days: number) => void;
  sheet: SheetState;
  /**
   * Writes the sheet to the reader's preferences and settles when the gateway
   * has answered — rejecting if it refused, and rejecting WITHOUT writing while
   * the sheet is not known, so the house sheet can never be saved over the
   * reader's own. The page stamps "Ruled off." only after this resolves.
   */
  saveSheet: (next: SheetState) => Promise<void>;
  /**
   * True once the account's preferences have answered, so `sheet` is the
   * reader's own. Read from `isPlaceholderData`, not `isLoading`: the
   * preferences query has `placeholderData: {}`, so `isLoading` is false before
   * the gateway has said anything (`useUserPreferences.ts`, its own note).
   */
  sheetKnown: boolean;
  /**
   * The house's money, three states (`HouseCurrency`, services/api/settings.ts):
   * `stated` with a code; `unstated` (nobody recorded one); `unread` (the read
   * failed, or has not answered yet). Only `stated` prints a currency mark.
   */
  currency: HouseMoney;
  /**
   * Why the reader's own sheet cannot be known, when it cannot: the read
   * failed, or no one is signed in so there is nothing to read. `sheet` is
   * then the house sheet, and the page says so and keeps arranging shut. Null
   * while the read is simply in flight, and once it has answered.
   */
  sheetUnread: string | null;
  /**
   * Set when a refetch failed AFTER a good load: the last good sheet stays on
   * screen under its own label and Arrange stays open, and this says the
   * refresh failed (ADR 0020). Never set on a cold-load failure — that is
   * `sheetUnread`.
   */
  sheetStale: string | null;
  refetchAll: () => void;
}

export type HouseMoney =
  | { state: 'stated'; code: string }
  | { state: 'unstated'; code: null }
  | { state: 'unread'; code: null; pending: boolean };

/** The till's own answer that its takings are kept from this role (r106). */
function windowWithheld(data: unknown): boolean {
  return (data as { salesWithheld?: unknown } | null | undefined)?.salesWithheld === true;
}

export function useReportsNextData(
  tillDays: number,
  setTillDays: (d: number) => void,
  /**
   * The ids on screen RIGHT NOW, when that is not yet what is saved — the
   * arrangement draft. Without it, swapping a cutting for another analysis
   * while arranging would show a skeleton until the sheet was ruled off,
   * because the fetch would still be following the saved sheet. The reader
   * must be able to see what they are choosing before they commit to it.
   */
  showing: AnalysisId[] | null = null,
  /** Puts a cutting the goals desk proposed onto the page's draft sheet. */
  placeCutting: (cut: { id: AnalysisId; graph: GraphType; days: number | null }) => void = () => {},
  /** Lay the till beside the same-length window just before it (`?compare=prior`). */
  tillCompare = false,
): ReportsNextData {
  const { activeRestaurantId, activeRole } = useAuth();
  const rid = activeRestaurantId;
  const qc = useQueryClient();
  const {
    preferences,
    updatePreferencesAsync,
    isPlaceholderData: prefsPlaceholder,
    error: prefsError,
  } = useUserPreferences();
  // The preferences query is disabled without a user id, and a disabled query
  // keeps its placeholder forever — so the placeholder alone would leave the
  // sheet unknown forever. Read the id the hook itself keys on.
  const userId = useAuthStore((s) => s.user?.userId) ?? null;
  // `error` first: a failed read leaves `{}` behind, which would otherwise look
  // like a perfectly good answer of "no sheet saved" (GroundChoiceSync.tsx
  // reads the same three in the same order).
  const answeredCleanly = userId !== null && !prefsError && !prefsPlaceholder;
  // A good answer, once had, stays the reader's sheet: a later background
  // refetch that fails keeps the last good data (React Query retains it) and
  // sets `error`, but the sheet on screen is still theirs (or the house's, if
  // that is what they saved) and is safe to arrange. Only a failure BEFORE any
  // good answer leaves the house sheet standing in for theirs.
  const hadGoodAnswerFor = useRef<string | null>(null);
  if (answeredCleanly) hadGoodAnswerFor.current = userId;
  const hadGoodAnswer = userId !== null && hadGoodAnswerFor.current === userId;
  const sheetKnown = answeredCleanly || (hadGoodAnswer && !prefsPlaceholder);
  const sheetStale = hadGoodAnswer && prefsError
    ? 'The sheet could not be refreshed just now; what is shown is the last one that loaded.'
    : null;
  const sheetUnread =
    userId === null
      ? 'No one is signed in, so there is no arrangement of yours to read: the house sheet is shown, and arranging is off.'
      : prefsError && !hadGoodAnswer
        ? `Your own arrangement of this sheet could not be read (${
            failureOf(prefsError)?.message ?? 'the request failed'
          }), so the house sheet is shown. Arranging is off until it can be read.`
        : null;

  const sheet = useMemo(() => decodeSheet(preferences?.[SHEET_PREF_KEY]), [preferences]);

  /** What is actually fetched: the sheet's readable cuttings, plus the feed
   *  the palette needs. The writing desk has no path and is never fetched. */
  const active = useMemo<AnalysisId[]>(() => {
    const ids = (showing ?? sheet.cuttings.map((c) => c.id)).filter(
      (id) => readsRegister(CATALOGUE[id]),
    );
    return ids.includes('reading') ? ids : ['reading', ...ids];
  }, [sheet, showing]);

  /**
   * The registers this reader is not sent (ADR 0348). A spec that names its
   * readers (`readers`, the endpoint's `@Roles`) is asked for only when the
   * house role is known and listed. Staff keep the page and every register
   * open to them; a held-back one says who it is written for and fires no
   * request, so the gateway's 403 is never walked into and nothing is retried.
   * The role read is `activeRole` alone, the role RolesGuard checks, never the
   * account-wide `user.role`, as `useReportExports` and `useGoalsDesk` do.
   */
  const heldBack = useMemo(() => {
    const out = new Set<AnalysisId>();
    for (const id of active) {
      const readers = CATALOGUE[id].readers;
      if (readers && (activeRole === null || !readers.includes(activeRole))) out.add(id);
    }
    return out;
  }, [active, activeRole]);

  /**
   * One raw payload per URL, shared by every register that reads it, so the
   * bench and spend pacing (both on /analytics/cashflow) cost one request
   * (audit G9). Same freshness as the registers.
   */
  const readRaw = (url: string) =>
    qc.fetchQuery({
      queryKey: [ROOT, 'raw', url],
      queryFn: async () => (await apiClient.get<unknown>(url)).data,
      staleTime: 60_000,
    });

  /**
   * A till the gateway kept from this reader (staff, `salesWithheld`) is kept
   * whatever the window: the role decides it, not the days. Once a read has
   * said so for this house and role, a window click keeps that read's key, so
   * it fires no request and draws no "Reading the last N days" stand-in on a
   * card holding one sentence (r109, the walk's 425-1520 ms staff switch). It
   * is asked again when the house or the role moves, or that read stops
   * saying withheld.
   */
  const heldWindow = useRef<{ rid: string; role: string | null; days: number; compare: boolean } | null>(null);
  const windowKey = (id: AnalysisId, days: number, compare: boolean) => [ROOT, id, rid, days, compare ? 'prior' : null];
  const hw = heldWindow.current;
  const win =
    hw &&
    hw.rid === rid &&
    hw.role === activeRole &&
    active.some((id) => CATALOGUE[id].takesWindow && windowWithheld(qc.getQueryData(windowKey(id, hw.days, hw.compare))))
      ? { days: hw.days, compare: hw.compare }
      : { days: tillDays, compare: tillCompare };

  /* Warm start (r108 g8, rp-warm.ts): a whole successful read is kept in this
     tab's sessionStorage for 15 minutes under (user, house, role), and a reload
     or a new tab paints it as PLACEHOLDER data while the register reads again.
     Placeholder, not initialData: it is never written into the cache as a read,
     so the read always goes out, a failed read again drops it rather than
     showing kept money as current, and a role that is learnt after mount still
     finds it. No role yet, no warm read. */
  const owner = useMemo<WarmOwner | null>(
    () => (userId && rid && activeRole ? { userId, restaurantId: rid, role: activeRole } : null),
    [userId, rid, activeRole],
  );
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  /** When each kept read on screen was read, by its warm key. */
  const warmSeen = useRef(new Map<string, number>());
  const warmFor = (key: string) => {
    const e = warmRead(owner, key);
    if (e) warmSeen.current.set(key, e.at);
    return e?.data;
  };

  /** The warm store's key for one cutting read at one window; a hover warm and the cutting itself file under the same one. */
  const warmKeyOf = (id: AnalysisId, days: number, compare: boolean) => {
    const spec = CATALOGUE[id];
    return JSON.stringify([id, spec.takesWindow ? days : null, spec.takesWindow && compare ? 'prior' : null]);
  };
  // Keyed by the window actually read (`win`), so a held staff window is never filed under the one clicked.
  const warmKeys = active.map((id) => warmKeyOf(id, win.days, win.compare));

  /**
   * One cutting's read at one window. The cutting itself and the hover warm run this same read, so a
   * warmed window is the very read the click would have made: the doubled 2N read split on the day
   * the compare needs, the shown N read beside it, and a withheld answer thrown as withheld. A read
   * is kept in the warm store only when it is whole, and only for the owner it was started for: one
   * landing after a house or role switch is never filed under the new one (#2353).
   */
  const makeRead = (id: AnalysisId, ctx: { days: number; compare: boolean }) => {
    const spec = CATALOGUE[id];
    const warmKey = warmKeyOf(id, ctx.days, ctx.compare);
    const startedFor = ownerRef.current;
    /** Keep the read only when it is whole: every source it reads answered. */
    const keep = <T,>(out: T, whole: boolean): T => {
      const now = ownerRef.current;
      const same =
        startedFor !== null &&
        now !== null &&
        startedFor.userId === now.userId &&
        startedFor.restaurantId === now.restaurantId &&
        startedFor.role === now.role;
      // A till the gateway answered "withheld" is a sentence, not a reading: it is never kept warm (r111-5).
      if (whole && same && !windowWithheld(out)) warmWrite(startedFor, warmKey, out);
      return out;
    };
    return async () => {
      if (spec.sources) {
        // A composed register (the bench): each source read once per
        // minute however many cuttings share it; a failed source is null,
        // which the register says, never a zero.
        const keys = Object.keys(spec.sources);
        const settled = await Promise.allSettled(
          keys.map((k) => readRaw(spec.sources![k](rid as string, ctx))),
        );
        // One half kept from this role holds the whole composed register:
        // half a comparison is not drawn as though the rest were empty.
        if (settled.some((r) => r.status === 'fulfilled' && isWithheldAnswer(r.value)))
          throw new RegisterWithheld();
        return keep(
          spec.select(
            Object.fromEntries(
              keys.map((k, i) => {
                const r = settled[i];
                return [k, r.status === 'fulfilled' ? r.value : null];
              }),
            ),
          ),
          settled.every((r) => r.status === 'fulfilled'),
        );
      }
      const shownUrl = spec.shownPath?.(rid as string, ctx) ?? null;
      if (shownUrl && spec.withShown) {
        // The window the card shows, beside the doubled read it is split from:
        // only the doubled read failing fails the register; a failed shown read
        // is null, which the register says as a dash, never a guess.
        const [whole, shown] = await Promise.allSettled([
          readRaw(spec.path!(rid as string, ctx)),
          readRaw(shownUrl),
        ]);
        if (whole.status === 'rejected') throw whole.reason;
        // The gateway answered that this role may not read the register
        // (r108): that is a held-back register, not an empty one.
        if (isWithheldAnswer(whole.value)) throw new RegisterWithheld();
        // A withheld shown read is a dash too, never a figure, and the read is not whole.
        const shownRead = shown.status === 'fulfilled' && !isWithheldAnswer(shown.value) ? { raw: shown.value } : null;
        return keep(spec.withShown(spec.select(whole.value), shownRead ? spec.select(shownRead.raw) : null), shownRead != null);
      }
      const raw = await readRaw(spec.path!(rid as string, ctx));
      // The gateway answered that this role may not read the register
      // (r108): that is a held-back register, not an empty one.
      if (isWithheldAnswer(raw)) throw new RegisterWithheld();
      return keep(spec.select(raw), true);
    };
  };

  const results = useQueries({
    queries: active.map((id, at) => {
      const spec = CATALOGUE[id];
      const warmKey = warmKeys[at];
      return {
        queryKey: spec.takesWindow ? windowKey(id, win.days, win.compare) : [ROOT, id, rid, null, null],
        enabled: !!rid && !heldBack.has(id),
        staleTime: 60_000,
        retry: (n: number, e: unknown) => !(e instanceof RegisterWithheld) && n < 1,
        placeholderData: () => (heldBack.has(id) ? undefined : warmFor(warmKey)),
        queryFn: makeRead(id, { days: win.days, compare: win.compare }),
      };
    }),
  });

  /* What the stable warm callback reads: the latest render's view of the page. */
  const live = useRef({ active, heldBack, win, tillCompare, rid, makeRead, windowKey });
  live.current = { active, heldBack, win, tillCompare, rid, makeRead, windowKey };
  const warmTillWindow = useCallback(
    (days: number) => {
      const v = live.current;
      if (!v.rid) return;
      // A till the gateway answered "withheld" for is kept from this role whatever the days (#2358): no read fires.
      if (
        v.active.some(
          (id) => CATALOGUE[id].takesWindow && windowWithheld(qc.getQueryData(v.windowKey(id, v.win.days, v.win.compare))),
        )
      )
        return;
      // A window with no window before it (a year) reads the plain one, as the click would.
      const compare = v.tillCompare && compareOffered(days);
      if (days === v.win.days && compare === v.win.compare) return;
      for (const id of v.active) {
        if (!CATALOGUE[id].takesWindow || v.heldBack.has(id)) continue;
        void qc.prefetchQuery({
          queryKey: v.windowKey(id, days, compare),
          staleTime: 60_000,
          retry: (n: number, e: unknown) => !(e instanceof RegisterWithheld) && n < 1,
          queryFn: v.makeRead(id, { days, compare }),
        });
      }
    },
    [qc],
  );

  active.forEach((id, i) => {
    const d = results[i]?.data;
    if (!CATALOGUE[id].takesWindow || d === undefined || !rid) return;
    heldWindow.current = windowWithheld(d) ? { rid, role: activeRole, ...win } : null;
  });

  /**
   * The register handed out last time, per id, with what it was made from. A
   * register whose read has not changed is the SAME object again, so a cutting
   * memoised on it does not redraw for another cutting's read (perf-p4-5,
   * r108): a till-window click changes the till's register and no other.
   */
  const kept = useRef<
    Partial<Record<AnalysisId, { reg: Register<unknown>; from: readonly unknown[] }>>
  >({});
  const registers = useMemo(() => {
    const map: Partial<Record<AnalysisId, Register<unknown>>> = {};
    const same = (id: AnalysisId, from: readonly unknown[], make: () => Register<unknown>) => {
      const prev = kept.current[id];
      if (prev && prev.from.length === from.length && prev.from.every((v, k) => v === from[k])) {
        map[id] = prev.reg;
        return;
      }
      const reg = make();
      kept.current[id] = { reg, from };
      map[id] = reg;
    };
    active.forEach((id, i) => {
      const q = results[i];
      if (!q) return;
      const readers = CATALOGUE[id].readers;
      if (readers && heldBack.has(id)) {
        // Not in flight, not refused by the gateway, not empty: withheld.
        same(id, ['held', activeRole], () => ({
          data: undefined,
          loading: false,
          failure: heldBackFailure(readers, activeRole),
          refetch: () => {},
        }));
        return;
      }
      same(id, ['read', q.data, q.isPending, q.error, q.refetch], () => ({
        data: q.data,
        loading: q.isPending,
        failure: q.isError ? failureOf(q.error) : null,
        refetch: () => void q.refetch(),
      }));
    });
    return map;
    // `results` is a fresh array each render; the ids and their states are what
    // actually matter, and recomputing a map of eight entries is free.
  }, [active, results, heldBack, activeRole]);

  /** The oldest kept read still on screen, while its register reads again; null with none. */
  const warmAt = active.reduce<number | null>((oldest, _id, i) => {
    if (!results[i]?.isPlaceholderData) return oldest;
    const at = warmSeen.current.get(warmKeys[i]);
    return at == null ? oldest : oldest == null ? at : Math.min(oldest, at);
  }, null);

  // One small read, cached with the registers, so every money figure on the
  // sheet prints in the house's own currency rather than `$` (audit G5).
  const currencyQuery = useQuery({
    queryKey: [ROOT, 'currency', rid],
    enabled: !!rid,
    staleTime: 5 * 60_000,
    retry: 1,
    // The house's money is kept with its reads, so a warm sheet is not all dashes.
    placeholderData: () => warmFor('currency') as Awaited<ReturnType<typeof settingsApi.houseCurrency>> | undefined,
    queryFn: async () => {
      const c = await settingsApi.houseCurrency();
      if (c?.readable) warmWrite(ownerRef.current, 'currency', c);
      return c;
    },
  });
  const currency = useMemo<HouseMoney>(() => {
    const c = currencyQuery.data;
    if (c && c.readable && typeof c.code === 'string' && /^[A-Z]{3}$/.test(c.code))
      return { state: 'stated', code: c.code };
    if (c && c.readable && c.code === null) return { state: 'unstated', code: null };
    return { state: 'unread', code: null, pending: currencyQuery.isPending };
  }, [currencyQuery.data, currencyQuery.isPending]);

  const reading = (registers.reading ?? {
    data: undefined,
    loading: true,
    failure: null,
    refetch: () => {},
  }) as Register<ReadingFeed>;

  const saveSheet = useCallback(
    async (next: SheetState): Promise<void> => {
      if (!sheetKnown)
        throw new Error('The sheet is not known yet, so it was not saved over the one you keep.');
      await updatePreferencesAsync({ [SHEET_PREF_KEY]: encodeSheet(next) });
    },
    [sheetKnown, updatePreferencesAsync],
  );

  const refetchAll = useCallback(() => {
    void qc.invalidateQueries({ queryKey: [ROOT] });
  }, [qc]);

  const goalsDesk = useGoalsDesk({ place: placeCutting, queryRoot: ROOT });
  const exportDesk = useReportExports({ queryRoot: ROOT });

  return {
    restaurantId: rid,
    goalsDesk,
    exportDesk,
    registers,
    reading,
    tillDays,
    setTillDays,
    warmTillWindow,
    sheet,
    saveSheet,
    sheetKnown,
    sheetUnread,
    sheetStale,
    currency,
    refetchAll,
    warmAt,
  };
}

export type { AnalysisId, Cutting, GraphType, SheetState };
