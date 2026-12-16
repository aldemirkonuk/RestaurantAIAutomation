/**
 * The contract every catalogue entry signs.
 *
 * Split out of `rp-catalogue.tsx` so the eleven analyses can live in two files
 * without importing each other: the registers import this, the catalogue
 * imports the registers, and nothing points back up.
 */

import type { AuthContextType } from '@/contexts/AuthContext';
import type { DayNotesRead } from './rp-day-notes';
import type { Grain } from './rp-grain';
import type { GraphType } from './rp-sheet';
import type { MoneyIn } from './rp-format';
import type { AnalysisView } from './rp-view';
import type { GoalsDesk } from './useGoalsDesk';

/** A role at the active house, as `useAuth().activeRole` names it (null aside). */
export type HouseRole = NonNullable<AuthContextType['activeRole']>;

/**
 * What the till is laid beside (r114 g4): the window just before (`prior`) or
 * the same weeks last year (`year`). `true` is the window before, as every
 * caller wrote it before `year` existed; `false`/absent is no compare.
 */
export type Compare = boolean | 'prior' | 'year';
export const compareMode = (c: Compare | undefined): 'prior' | 'year' | null =>
  c === true || c === 'prior' ? 'prior' : c === 'year' ? 'year' : null;

export interface ViewCtx {
  /** The till window the reader picked. Only `till` takes one. */
  days: number;
  /** What the reader asked to lay the window beside (`?compare=prior|year`, see `Compare`). Only `till` takes it. */
  compare?: Compare;
  /** Day, week or month bars for the till (`?grain=week`, r109 g3); page state, never written to the sheet. Only `till` takes it. */
  grain?: Grain;
  /** "Only these weekdays" (`?wd=fri,sat`, r115 g1): 0 = Monday, sorted; page state. Only `till` takes it, by day at 30+ days. */
  weekdays?: number[] | null;
  /** The house's day notes over the shown window (r115 g4), owners and managers only. Only `till` takes it. */
  dayNotes?: DayNotesRead;
  /**
   * The house's ISO 4217 code from `GET /settings/currency`; null or absent
   * when it was never stated or could not be read (money then prints bare,
   * never in `$`); `READING` while the read has not answered (every money
   * figure is the dash). See `money`, rp-format.ts.
   */
  currency?: MoneyIn;
  /**
   * The one register on this sheet that WRITES.
   *
   * Every other analysis is a pure function of a payload, which is what makes
   * "Show instead" and "Draw as" safe: swapping a cutting cannot swap a side
   * effect with it. Goals is the exception the founder asked for — *"they will
   * have access to edit change as they like"* — so its handlers ride the
   * context rather than the payload, and the exception is declared here in one
   * place instead of being smuggled into a view builder. Absent (on a
   * rendering that has no desk wired) the goals cutting is read-only and says so.
   */
  goals?: GoalsDesk;
}

export interface AnalysisSpec {
  title: string;
  /** The noun a failure line uses: "the seasonality register could not be read". */
  register: string;
  /** What this analysis answers, in the reader's words. Shown while arranging. */
  answers: string;
  /** The window it is computed over. Shown under the title, always. */
  window: (ctx: ViewCtx) => string;
  /** `null` for an analysis with no endpoint of its own — the writing desk, or one read from `sources`. */
  path: ((rid: string, ctx: ViewCtx) => string) | null;
  /**
   * A register composed from other registers' endpoints, read instead of
   * `path`. `select` receives `{ [key]: payload | null }`, null where that
   * read failed. Each payload is cached under its URL, so a source another
   * cutting on the sheet already reads is fetched once.
   */
  sources?: Record<string, (rid: string, ctx: ViewCtx) => string>;
  /** Truthful drawings, best first. `graphs[0]` is the default. */
  graphs: GraphType[];
  /** One line on what is NOT offered here, and why. */
  graphNote: string;
  /** True for the one register whose endpoint takes a `days` parameter. */
  takesWindow?: boolean;
  /**
   * Read over the till's window without a picker of its own (r114 g1, "When
   * the till rings"): its read is keyed by the window's days, never by compare.
   */
  followsWindow?: boolean;
  /**
   * The house roles the endpoint admits, when it names any (its `@Roles`).
   * Absent means every member of the house may read it. A reader whose role is
   * not listed, or not known yet, is never sent the request: the register is
   * held back and says so (ADR 0348), rather than drawing the gateway's 403 as
   * a refusal the page walked into.
   */
  readers?: readonly HouseRole[];
  /**
   * A second, smaller read taken alongside `path` (the till's compare reads 2N days and
   * also the N the card shows): its url, or null when there is none. Read under the same
   * key as the plain view's read, so it is cached when the reader came from there.
   */
  shownPath?: (rid: string, ctx: ViewCtx) => string | null;
  /** Folds the `shownPath` read (null when it failed) into the main one. */
  withShown?: (data: unknown, shown: unknown | null) => unknown;
  select: (raw: unknown) => unknown;
  view: (data: unknown, ctx: ViewCtx) => AnalysisView;
}

/** Ties `select` and `view` to one payload type, then erases it for the map. */
export function analysis<T>(spec: {
  title: string;
  register: string;
  answers: string;
  window: (ctx: ViewCtx) => string;
  path: ((rid: string, ctx: ViewCtx) => string) | null;
  sources?: Record<string, (rid: string, ctx: ViewCtx) => string>;
  graphs: GraphType[];
  graphNote: string;
  takesWindow?: boolean;
  followsWindow?: boolean;
  readers?: readonly HouseRole[];
  shownPath?: (rid: string, ctx: ViewCtx) => string | null;
  withShown?: (data: T, shown: T | null) => T;
  select: (raw: unknown) => T;
  view: (data: T, ctx: ViewCtx) => AnalysisView;
}): AnalysisSpec {
  return {
    ...spec,
    withShown: spec.withShown as ((data: unknown, shown: unknown | null) => unknown) | undefined,
    select: spec.select as (raw: unknown) => unknown,
    view: spec.view as (data: unknown, ctx: ViewCtx) => AnalysisView,
  };
}

/** True when the analysis reads a register (its own endpoint or `sources`). */
export function readsRegister(spec: Pick<AnalysisSpec, 'path' | 'sources'>): boolean {
  return spec.path !== null || !!spec.sources;
}

/* ────────────────────────────────────────── defensive payload readers ────
   A payload is data that came off the wire. These three read it without ever
   inventing a value: a missing object is `{}`, a missing list is `[]`, a
   missing string is `''` — and every NUMBER goes through `num()` in
   `rp-format.ts`, which answers `null` rather than 0. */

export const obj = (raw: unknown): Record<string, unknown> =>
  (raw ?? {}) as Record<string, unknown>;
export const arr = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? (v as Record<string, unknown>[]) : [];
export const str = (v: unknown): string => (typeof v === 'string' ? v : '');
