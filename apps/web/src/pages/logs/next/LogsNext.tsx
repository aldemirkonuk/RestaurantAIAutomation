/**
 * LogsNext — the Mudavym redesign of `/logs` (ADR 0133, the new-pages wave).
 * Live in code for every house since ADR 0149 row 36 (2026-09-17) —
 * `mudavym_design_logs` is no longer read.
 *
 * The founder's verdict, verbatim (MAKEOVER-VERDICTS.md): KEEP — *"That's
 * fine, the new version. I like it."*
 *
 * WHAT IT ANSWERS (ADR 0443). What happened here, newest first. One heading
 * with one live line, the six registers as counts that also filter, then the
 * rows. Looking for one entry is folded behind "Find an entry"; how to read
 * the page and the key map are behind Why at the foot; a row's way out to its
 * own page is in the entry's sheet.
 *
 * WHAT IT KEEPS FROM ADR 0086, every clause: a register that could not be
 * read is NAMED and shows an em dash, never a count; a register that was not
 * read for this view says so; an undated row prints "not recorded", never
 * "Invalid Date"; a whole-request failure is a failure, not a quiet house;
 * and a gateway that sends neither field makes the page claim nothing.
 *
 * THE WINDOW IS MARKED. Every register count carries `≥` while rows remain
 * beyond the window, and the cap is declared in `LOGS_SERVER_WINDOWS` under
 * `scripts/check_windowed_figures.py`.
 *
 * Overlays: one, the entry sheet (`EventSheet.tsx`, Sheet 440). The thread
 * is not an overlay; it is the page, turned.
 *
 * Motions: `MOTIONS.md` in this directory, mirrored in 06-pages/logs.md §1b.
 */

import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import { localToday } from '@/components/mudavym';
import { Collapse } from '@/components/mudavym/Collapse';
import { PageHead } from '@/components/mudavym/PageHead';
import { Why } from '@/components/mudavym/Why';
import { useAuth } from '@/contexts/AuthContext';
import { animate, ink, settle, springs, tally, turn, useReducedMotion } from '@/lib/mudavym/motion';
import { useMudavymDesign } from '@/lib/mudavym/useMudavymDesign';
import { noteCloseReportLine, useNoteCloseReport } from '@/pages/dashboard/next/note-close-experiment';
import { EventSheet } from './EventSheet';
import {
  EM,
  GE,
  MONO,
  SANS,
  describeOf,
  displaySources,
  fmtDay,
  fmtStamp,
  fmtTime,
  groupByDay,
  labelOf,
  listSources,
  nameOf,
  orderForThread,
  parseDay,
  plainOf,
  threadSpan,
  word,
  type LinkContext,
  type TimelineEvent,
} from './lg-format';
import { LOGS_SERVER_WINDOWS, useLogsNextData, type LogsNextData } from './useLogsNextData';

/* ── figures arrive on the tally spring; an unknown never counts ────────── */

function tallyAt(t: number): number {
  const s = springs.tally.samples;
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const pos = t * (s.length - 1);
  const i = Math.floor(pos);
  return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (pos - i);
}

function Tally({ value, floor, pending }: { value: number | null; floor: boolean; pending?: boolean }) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState<number | null>(value);
  const from = useRef<number | null>(null);
  const raf = useRef(0);

  useEffect(() => {
    cancelAnimationFrame(raf.current);
    if (value === null) {
      from.current = null;
      setShown(null);
      return;
    }
    const start = from.current ?? 0;
    from.current = value;
    if (reduced || start === value) {
      setShown(value);
      return;
    }
    const t0 = performance.now();
    const step = (now: number) => {
      const p = tallyAt((now - t0) / tally.ms);
      setShown(start + (value - start) * p);
      if (p < 1) raf.current = requestAnimationFrame(step);
      else setShown(value);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [value, reduced]);

  // A REGISTER STILL BEING ASKED IS NOT A REGISTER THAT ANSWERED NOTHING, and
  // this page's own MOTIONS.md says so in as many words: "A skeleton means 'the
  // first page is in flight'; a dash means 'asked, and there is no answer'.
  // They are never the same element." Every cell used to print the dash while
  // the first page was in flight, which made the two the same element for the
  // whole of the load. The bar is static — a pulse would assert progress the
  // page cannot measure.
  if (pending) return <span className="lg-figure lg-figure--wait" aria-hidden />;
  if (shown === null) return <span className="lg-figure">{EM}</span>;
  return (
    <span className="lg-figure">
      {floor ? <span className="lg-figure__floor">{GE} </span> : null}
      {String(Math.round(shown))}
    </span>
  );
}

/** A value from the address, bounded before it is printed back. */
function clip(raw: string, max = 40): string {
  return raw.length > max ? `${raw.slice(0, max)}…` : raw;
}

/**
 * The page's only stylesheet. Durations and easings come from the motion
 * tokens. Secondary text is `--ink-4`: `--ink-3` is 4.37:1 on this ground,
 * under the 4.5:1 floor. Body sizes are 12, 14 and 16; space is 4, 8, 12, 16,
 * 24, 32, 48.
 */
const PAGE_CSS = `
.mudavym .lg-root { min-height: 100vh; background: var(--paper-0); color: var(--ink-1); font-family: ${SANS}; font-size: 14px; line-height: 1.45; }
.mudavym .lg-wrap { max-width: 960px; margin: 0 auto; padding: 24px 16px 72px; }
.mudavym .lg-wrap .mdv-head { margin-bottom: 24px; }
.mudavym .lg-ink, .mudavym .lg-ink * { transition: border-color ${ink.ms}ms ${ink.easing}, background-color ${ink.ms}ms ${ink.easing}, color ${ink.ms}ms ${ink.easing}, opacity ${ink.ms}ms ${ink.easing}, transform ${ink.ms}ms ${ink.easing}; }

.mudavym .lg-strip { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; }
@media (min-width: 768px) { .mudavym .lg-strip { grid-template-columns: repeat(6, minmax(0, 1fr)); } }
.mudavym .lg-cell { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-height: 44px; padding: 8px 12px; border: 1px solid transparent; border-radius: 10px; background: var(--paper-1); color: var(--ink-1); cursor: pointer; font: inherit; text-align: left; }
.mudavym .lg-cell:hover { background: var(--paper-2); }
.mudavym .lg-cell:active { transform: scale(0.98); }
.mudavym .lg-cell[aria-pressed="true"] { border-color: var(--seal); background: var(--seal-tint); }
.mudavym .lg-cell[aria-disabled="true"] { cursor: default; background: none; border-color: var(--paper-2); color: var(--ink-4); }
.mudavym .lg-cell[aria-disabled="true"]:active { transform: none; }
/* A register that failed is outlined in full ink: it is a fault to stop at, not a quiet count. */
.mudavym .lg-cell[data-struck="true"] { border: 1px solid var(--ink-1); color: var(--ink-1); }
.mudavym .lg-eyebrow { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mudavym .lg-figure { flex: none; font-weight: 600; font-variant-numeric: tabular-nums; }
.mudavym .lg-figure__floor { font-weight: 400; color: var(--ink-4); }
.mudavym .lg-figure--wait { width: 20px; height: 12px; border-radius: 4px; background: var(--paper-2); }

.mudavym .lg-find { padding: 16px 0 0; display: grid; gap: 16px; }
@media (min-width: 768px) { .mudavym .lg-find { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 24px; } }
.mudavym .lg-find form { display: grid; gap: 8px; align-content: start; }
.mudavym .lg-find label { font-size: 14px; font-weight: 600; }
.mudavym .lg-field { display: flex; gap: 8px; }
.mudavym .lg-input { flex: 1 1 auto; min-width: 0; height: 44px; padding: 0 12px; border: 1px solid var(--paper-2); border-radius: 10px; background: var(--paper-1); color: var(--ink-1); font: inherit; font-size: 16px; }
.mudavym .lg-input::placeholder { color: var(--ink-4); }
.mudavym .lg-input:hover { border-color: var(--seal-ring); }
.mudavym .lg-btn { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 16px; border: 1px solid var(--paper-2); border-radius: 10px; background: var(--paper-1); color: var(--ink-1); font: inherit; font-weight: 600; cursor: pointer; white-space: nowrap; text-decoration: none; }
.mudavym .lg-btn:hover { border-color: var(--seal-ring); background: var(--paper-2); }
.mudavym .lg-btn:active { transform: scale(0.98); }
.mudavym .lg-btn--seal { background: var(--seal); border-color: var(--seal); color: var(--paper-0); }
.mudavym .lg-btn--seal:hover { background: var(--seal-deep); border-color: var(--seal-deep); }
.mudavym .lg-btn[disabled] { opacity: 0.6; cursor: default; transform: none; }
.mudavym .lg-btn[aria-expanded="true"] { background: var(--paper-2); }
.mudavym .lg-findgap { height: 24px; }
.mudavym .lg-leave { margin: 16px 0 0; }
.mudavym .lg-hint { font-size: 12px; color: var(--ink-4); margin: 8px 0 0; }

.mudavym .lg-band { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 16px; border: 1px solid var(--paper-2); border-radius: 12px; padding: 12px 16px; margin: 0 0 16px; }
.mudavym .lg-band > div { flex: 1 1 260px; min-width: 0; }
.mudavym .lg-band--quiet { color: var(--ink-2); }
.mudavym .lg-band--struck { border-color: var(--ink-1); background: var(--paper-1); }
.mudavym .lg-band p { margin: 0; max-width: 65ch; }
.mudavym .lg-band p + p { margin-top: 4px; }
.mudavym .lg-band strong { font-weight: 600; color: var(--ink-1); }
.mudavym .lg-band__raw { word-break: break-word; }
.mudavym .lg-skel { height: 12px; border-radius: 4px; background: var(--paper-2); margin: 32px 0; }

.mudavym .lg-ledger { display: block; margin-top: 24px; }
/* The day stays on screen while its rows are: a time below it needs its date. */
.mudavym .lg-day { position: sticky; top: 0; z-index: 2; margin: 0; padding: 12px 12px 8px; background: var(--paper-0); border-bottom: 1px solid var(--paper-2); font-size: 14px; font-weight: 600; color: var(--ink-1); }
.mudavym .lg-ledger section + section { margin-top: 32px; }
.mudavym .lg-list { list-style: none; margin: 0; padding: 0; }
.mudavym .lg-row { position: relative; display: grid; grid-template-columns: 64px minmax(0, 1fr) auto auto; gap: 0 12px; align-items: center; min-height: 52px; padding: 0 12px; border-bottom: 1px solid var(--paper-2); scroll-margin-top: 48px; }
.mudavym .lg-row:hover { background: var(--paper-1); }
/* Where the keyboard reader stands is ink, never the seal: the seal is the colour of a control. */
.mudavym .lg-row[data-cursor="true"] { background: var(--paper-1); box-shadow: inset 3px 0 0 var(--ink-1); }
.mudavym .lg-row[data-thread="true"] { grid-template-columns: 24px minmax(0, 1fr) auto; }
.mudavym .lg-clock, .mudavym .lg-index, .mudavym .lg-mark, .mudavym .lg-note { font-size: 12px; color: var(--ink-4); }
.mudavym .lg-clock, .mudavym .lg-index { font-variant-numeric: tabular-nums; white-space: nowrap; }
.mudavym .lg-clock--none { white-space: normal; }
.mudavym .lg-mark { grid-column: -2; min-width: 36px; text-align: right; }
/* The entry's button covers its whole row, so anywhere on it opens the entry. */
.mudavym .lg-open { display: flex; flex-direction: column; justify-content: center; width: 100%; min-height: 51px; padding: 8px 0; border: 0; background: none; color: var(--ink-1); font: inherit; text-align: left; cursor: pointer; }
.mudavym .lg-open::after { content: ''; position: absolute; inset: 0; }
.mudavym .lg-row:active .lg-open { transform: translateY(1px); }
.mudavym .lg-open > span { display: block; max-width: 100%; }
.mudavym .lg-title { overflow-wrap: anywhere; }
.mudavym .lg-note { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mudavym .lg-row[data-thread="true"] .lg-note { white-space: normal; }
.mudavym .lg-follow { position: relative; z-index: 1; min-height: 44px; min-width: 44px; padding: 0 8px; border: 0; border-radius: 8px; background: none; font: inherit; font-size: 12px; font-weight: 600; color: var(--seal-deep); cursor: pointer; }
.mudavym .lg-follow:hover { background: var(--seal-tint); }
.mudavym .lg-follow:active { transform: scale(0.97); }
.mudavym .lg-out { color: var(--seal-deep); font-weight: 600; text-decoration: none; }
.mudavym .lg-out:hover { text-decoration: underline; }
.mudavym .lg-cell:focus-visible, .mudavym .lg-follow:focus-visible, .mudavym .lg-out:focus-visible, .mudavym .lg-btn:focus-visible, .mudavym .lg-input:focus-visible { outline: 2px solid var(--seal); outline-offset: 2px; }
.mudavym .lg-open:focus-visible { outline: none; }
.mudavym .lg-open:focus-visible::after { outline: 2px solid var(--seal); outline-offset: -2px; border-radius: 8px; }

.mudavym .lg-thread__head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 16px; margin: 0 0 12px; }
.mudavym .lg-thread__head > div { flex: 1 1 260px; min-width: 0; }
.mudavym .lg-thread__id { font-family: ${MONO}; font-size: 14px; font-weight: 600; word-break: break-all; margin: 0; }
.mudavym .lg-thread p { margin: 4px 0 0; color: var(--ink-2); }
.mudavym .lg-thread .lg-ruled { margin-top: 12px; padding-top: 12px; border-top: 3px double var(--ink-4); font-size: 12px; color: var(--ink-4); }

.mudavym .lg-foot { display: flex; flex-wrap: wrap; gap: 12px 16px; align-items: center; justify-content: space-between; margin-top: 24px; color: var(--ink-2); }
.mudavym .lg-foot p { margin: 0; max-width: 65ch; }
.mudavym .lg-foot p + p { margin-top: 4px; }
.mudavym .lg-page-foot { margin-top: 48px; padding-top: 8px; border-top: 1px solid var(--paper-2); }
.mudavym .lg-page-foot p { margin: 0 0 12px; }
.mudavym .lg-page-foot h2 { margin: 16px 0 8px; font: inherit; font-weight: 600; color: var(--ink-1); }
.mudavym .lg-keys { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px 16px; margin: 0 0 12px; }
.mudavym .lg-keys dt { font-weight: 600; color: var(--ink-1); }
.mudavym .lg-keys dd { margin: 0; }

.mudavym .lg-sheet { padding: 8px 16px 24px; font-size: 14px; }
.mudavym .lg-step { display: inline-flex; gap: 8px; }
.mudavym .lg-step__btn { min-height: 44px; padding: 0 12px; font: inherit; font-size: 14px; font-weight: 600; color: var(--seal-deep); background: none; border: 1px solid var(--paper-2); border-radius: 10px; cursor: pointer; white-space: nowrap; }
.mudavym .lg-step__btn:hover { border-color: var(--seal-ring); background: var(--paper-1); }
.mudavym .lg-step__btn:active { transform: scale(0.98); }
.mudavym .lg-step__btn:focus-visible { outline: 2px solid var(--seal); outline-offset: 2px; }
.mudavym .lg-place { margin: 0 0 16px; font-size: 12px; color: var(--ink-4); }
.mudavym .lg-place:focus { outline: none; }
.mudavym .lg-place:focus-visible { outline: 2px solid var(--seal); outline-offset: 4px; border-radius: 4px; }
.mudavym .lg-facts { display: grid; grid-template-columns: 80px minmax(0, 1fr); gap: 12px; margin: 0; }
.mudavym .lg-facts dt { color: var(--ink-4); }
.mudavym .lg-facts dd { margin: 0; min-width: 0; word-break: break-word; }
.mudavym .lg-facts__note { color: var(--ink-4); }
.mudavym .lg-facts .lg-follow { display: block; margin: 4px 0 0 -8px; font-size: 14px; }
.mudavym .lg-sheet h3 { margin: 32px 0 12px; font: inherit; font-weight: 600; }
.mudavym .lg-payload { margin: 0; font-size: 14px; background: var(--paper-1); border-radius: 12px; padding: 4px 16px; }
.mudavym .lg-payload__line { display: grid; grid-template-columns: minmax(80px, 34%) minmax(0, 1fr); gap: 12px; padding: 12px 0; border-top: 1px solid var(--paper-2); }
.mudavym .lg-payload__line:first-child { border-top: 0; }
.mudavym .lg-payload dt { color: var(--ink-4); word-break: break-word; }
.mudavym .lg-payload dd { margin: 0; white-space: pre-wrap; word-break: break-word; }
@media (max-width: 767px) {
  .mudavym .lg-payload__line { grid-template-columns: minmax(0, 1fr); gap: 4px; }
}
@media (prefers-reduced-motion: reduce) {
  .mudavym .lg-ink, .mudavym .lg-ink * { transition: none !important; }
  .mudavym .lg-row:active .lg-open, .mudavym .lg-btn:active, .mudavym .lg-cell:active, .mudavym .lg-follow:active, .mudavym .lg-step__btn:active { transform: none; }
}
`;

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

/* ── state bands ──────────────────────────────────────────────────────────── */

function Loading({ threadOn }: { threadOn: boolean }) {
  return (
    <div role="status">
      <span className="sr-only">{threadOn ? 'Reading every register for this thread.' : 'Reading six registers.'}</span>
      <div aria-hidden>
        {[62, 48, 71, 55, 66, 44].map((w) => (
          <div key={w} className="lg-skel" style={{ width: `${w}%` }} />
        ))}
      </div>
    </div>
  );
}

function Unreadable({ data }: { data: LogsNextData }) {
  const f = data.failure;
  if (f?.forbidden) {
    return (
      <div className="lg-band lg-band--struck" role="alert">
        <div>
          <p>
            <strong>This house’s timeline was refused to your account.</strong>
          </p>
          <p>Ask an owner for access, or switch to a house you belong to from the header.</p>
          <p className="lg-hint">
            The gateway answered {f.status ?? EM}: {f.message}
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="lg-band lg-band--struck" role="alert">
      <div>
        <p>
          <strong>The timeline could not be read.</strong> This is a failure, not a quiet house.
        </p>
        <p className="lg-hint lg-band__raw">
          The gateway said: {f?.message ?? 'no message'}
          {f?.status ? ` (${f.status})` : ''}
        </p>
      </div>
      <button type="button" className="lg-btn lg-btn--seal lg-ink" onClick={data.refetch}>
        Try again
      </button>
    </div>
  );
}

/* ── the register strip ───────────────────────────────────────────────────── */

interface StripProps {
  data: LogsNextData;
  active: string | null;
  onToggle: (source: string) => void;
  threadOn: boolean;
  /** The feed was read back from a day: everything after it is unread. */
  jumped: boolean;
}

function RegisterStrip({ data, active, onToggle, threadOn, jumped }: StripProps) {
  const sources = useMemo(() => displaySources(data.sourcesQueried), [data.sourcesQueried]);
  const requestFailed = data.state === 'unreadable';
  const loaded = data.events?.length ?? 0;
  // A floor while rows remain beyond the window, or while the gateway did not
  // say and the window is full. Exact only when the gateway said "no more" —
  // and never when the feed was read back from a day, because then "no more"
  // is about the entries BEFORE it: every entry after the day is unread, so
  // the page cannot know whether a count here is all the register holds. It
  // can be (a day named after the newest entry reads everything), but the
  // page has no way to tell that case apart, so the count is a floor.
  const floor =
    jumped ||
    data.hasMore === true ||
    (data.hasMore === null && loaded >= LOGS_SERVER_WINDOWS.TIMELINE);
  const loading = data.state === 'loading';
  const failedList: string[] = data.failedSources ?? [];
  const readCount =
    data.sourcesQueried === null ? null : data.sourcesQueried.length - failedList.length;
  // `sources` is the display list (string[] — it also names a register the
  // gateway sent that this page's SOURCE_ORDER union does not know, on
  // purpose), so membership against the narrower TimelineSource[] is checked
  // with `===`, not `.includes`, to avoid a false narrowing of `s`.
  const skipped = data.sourcesQueried === null ? [] : sources.filter((s) => !data.sourcesQueried!.some((q) => q === s));

  return (
    <div>
      <ul className="lg-strip" aria-label="Registers">
        {sources.map((s) => {
          const failed = data.failedSources?.includes(s as never) ?? false;
          const wasSkipped = !failed && skipped.includes(s);
          const unknown = failed || wasSkipped || requestFailed || loading;
          const count = data.counts ? (data.counts[s] ?? 0) : null;
          const stateWord = failed
            ? 'could not be read'
            : wasSkipped
              ? threadOn
                ? 'not read for this view'
                : 'read only along a thread'
              : requestFailed
                ? 'not reached'
                : loading
                  ? 'reading'
                  : data.counts && data.sourcesQueried === null
                    ? 'rows on this page'
                    : count === 0
                      ? 'nothing on this page'
                      : floor
                        ? 'on this page, at least'
                        : 'on this page';
          const pressed = active === s;
          return (
            <li key={s}>
              <button
                type="button"
                className="lg-cell lg-ink"
                aria-pressed={pressed}
                aria-disabled={unknown ? 'true' : undefined}
                data-struck={failed ? 'true' : undefined}
                title={failed ? `${describeOf(s)} — this register could not be read` : describeOf(s)}
                onClick={() => {
                  if (!unknown) onToggle(s);
                }}
              >
                <span className="lg-eyebrow">{labelOf(s)}</span>
                <Tally value={unknown ? null : count} floor={!unknown && floor && (count ?? 0) > 0} pending={loading} />
                <span className="sr-only">{stateWord}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {/* Presence is stated, not assumed: only when the gateway reported which
          registers it read. A FAILED register is in `sourcesQueried` — it WAS
          asked — so it never appeared in `skipped`, and this line used to fall
          from "Read 6 of 6" to "Read 4 of 6" while naming nobody: the count
          dropped silently and only the banner said who. The two absences get
          different words here because they are different facts. */}
      {!requestFailed && readCount !== null ? (
        <p className="lg-hint">
          Read {readCount} of {sources.length} registers
          {failedList.length > 0 ? ` · could not be read: ${listSources(failedList)}` : ''}
          {skipped.length > 0 ? ` · not read: ${listSources(skipped)}` : ''}
          {active ? ` · showing ${nameOf(active)} only` : ''}
        </p>
      ) : (
        <p className="lg-hint">{active ? `Showing ${nameOf(active)} only` : ' '}</p>
      )}
    </div>
  );
}

/* ── a row ────────────────────────────────────────────────────────────────── */

interface RowProps {
  e: TimelineEvent;
  index?: number;
  onOpen: (e: TimelineEvent) => void;
  onFollow: (id: string) => void;
  /** Where the keyboard reader is standing. Not a selection; nothing acts on it. */
  cursor?: boolean;
  rowRef?: (el: HTMLLIElement | null) => void;
}

function Row({ e, index, onOpen, onFollow, cursor, rowRef }: RowProps) {
  const undated = !e.occurredAt;
  const { title, note } = plainOf(e);
  const threaded = index !== undefined;
  const under = threaded ? [fmtStamp(e.occurredAt), note].filter(Boolean).join(' · ') : note;
  const id = useId();
  return (
    <li ref={rowRef} className="lg-row lg-ink" data-thread={threaded ? 'true' : undefined} data-cursor={cursor ? 'true' : undefined}>
      {threaded ? (
        <span className="lg-index">{String(index).padStart(2, '0')}</span>
      ) : (
        <span className={`lg-clock${undated ? ' lg-clock--none' : ''}`} title={undated ? 'This row records no timestamp' : undefined}>
          {fmtTime(e.occurredAt)}
        </span>
      )}
      <button
        type="button"
        className="lg-open"
        aria-labelledby={`${id}-t`}
        aria-describedby={under ? `${id}-n` : undefined}
        onClick={() => onOpen(e)}
      >
        <span id={`${id}-t`} className="lg-title">
          {title}
        </span>
        {under ? (
          <span id={`${id}-n`} className="lg-note">
            {under}
          </span>
        ) : null}
      </button>
      {!threaded && e.correlationId ? (
        <button
          type="button"
          className="lg-follow lg-ink"
          aria-label={`Follow thread ${e.correlationId}`}
          title={`Follow thread ${e.correlationId}`}
          onClick={() => onFollow(e.correlationId as string)}
        >
          Thread
        </button>
      ) : null}
      <span className="lg-mark">{labelOf(e.source)}</span>
    </li>
  );
}

/* ── the window, at the foot of the list ──────────────────────────────────── */

interface FootProps {
  data: LogsNextData;
  shown: number;
  threadOn: boolean;
  /** The heading of the day the feed was read back from; null for the newest. */
  from: string | null;
}

function WindowFoot({ data, shown, threadOn, from }: FootProps) {
  const loaded = data.events?.length ?? 0;
  const failed = (data.failedSources?.length ?? 0) > 0;
  const what = threadOn ? 'this thread holds' : failed ? 'the registers that answered hold' : 'the registers hold';
  // Read back from a day, "the first N" and "all N the registers hold" are
  // both false: the page starts at the END OF THAT DAY, and nothing after it
  // was asked for. Every sentence names where the reading starts instead.
  const head = from ? `Showing ${loaded} entries back from the end of ${from}` : `Showing the first ${loaded} entries`;
  let sentence: string;
  if (data.stalled) {
    sentence = `Older entries exist, but the last page holds no dated entry to page from — the feed cannot walk past this point. ${loaded} entries are on the page.`;
  } else if (data.hasMore === true) {
    sentence = `${head} · older entries exist${
      data.window !== null ? ` — the gateway reads ${data.window} at a time` : ''
    }.`;
  } else if (data.hasMore === false) {
    sentence = from
      ? `All ${loaded} entries up to the end of ${from} are on the page; entries after it are not read here.`
      : `All ${loaded} entries ${what} are on the page.`;
  } else {
    sentence = `${head} · whether older entries exist was not reported by this gateway.`;
  }
  return (
    <div className="lg-foot" aria-live="polite">
      <div>
        <p>{sentence}</p>
        {shown !== loaded ? <p>{shown} of them match the register you chose.</p> : null}
      </div>
      {data.hasMore === true && !data.stalled ? (
        <button type="button" className="lg-btn lg-ink" aria-busy={data.readingMore} onClick={data.readMore} disabled={data.readingMore}>
          {data.readingMore ? 'Reading older entries…' : 'Read older entries'}
        </button>
      ) : null}
    </div>
  );
}

/* ── the page ─────────────────────────────────────────────────────────────── */

export interface LogsNextProps {
  /**
   * Force the Warm Charcoal ground regardless of app theme (ADR 0042).
   *
   * `'charcoal'` only, matching every other rebuilt page (`DashboardNext.tsx`,
   * `CellarNext.tsx`, `TeamNext.tsx`, …). The two-value form this used to have
   * offered a `'paper'` that does not do what it says: `.dark .mudavym` still
   * matches and still wins (`styles/mudavym.css:48-49`), so passing it would
   * only suppress the pre-hydration media query — a prop that reads as "force
   * paper" and cannot. `App.tsx:386` passes neither; the ground is a DOM fact
   * (ADR 0112:99-101), not a prop.
   */
  ground?: 'charcoal';
}

export default function LogsNext({ ground }: LogsNextProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const correlationId = searchParams.get('correlationId')?.trim() || null;
  // A day to read back from, by the name /calendar already uses. Not trimmed:
  // `parseDay` is strict, and a value it cannot read is SAID below rather than
  // quietly read from the top.
  const dateParam = searchParams.get('date') || null;
  const day = useMemo(() => parseDay(dateParam), [dateParam]);
  const dayUnreadable = dateParam !== null && day === null;
  // A thread always reads whole: a date never cuts one short, so "Ruled off"
  // stays true. The date stays in the address for the way back.
  const jump = correlationId ? null : day;
  /** The reading on screen — what `lg-turn` turns between. */
  const reading = correlationId ? `thread:${correlationId}` : `feed:${jump?.key ?? ''}`;
  const [draft, setDraft] = useState(correlationId ?? '');
  const [dayDraft, setDayDraft] = useState(day?.key ?? '');
  const [activeSource, setActiveSource] = useState<string | null>(null);
  const [open, setOpen] = useState<TimelineEvent | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const { activeRestaurantId } = useAuth();
  const documentPageOn = useMudavymDesign('document');
  const data = useLogsNextData(correlationId, jump?.end ?? null);
  const noteReport = useNoteCloseReport(activeRestaurantId);
  const noteReportLine = noteCloseReportLine(noteReport);
  const [finding, setFinding] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
  const ledgerRef = useRef<HTMLElement | null>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  /** The reading `lg-turn` last landed on. See the effect below. */
  const turned = useRef<string>(reading);

  // lg-arrive — the opening, once.
  useEffect(() => {
    if (!headRef.current) return;
    animate(headRef.current, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], settle);
  }, []);

  // lg-turn — the page turns when a thread is entered or left. "Show the
  // working" is exactly what following a thread is.
  //
  // IT FIRES ON THE FRAME THE NEW READING LANDS, not on the frame the URL
  // changed. Entering a thread changes the query key, so for the length of one
  // round trip `<main>` holds the loading band — and this effect used to
  // depend on `correlationId` alone, which meant the page's one signature
  // motion played on three skeleton bars while the thread it was written for
  // appeared with no motion at all. The ref starts on the reading the page
  // mounted with, so the first landing is the arrival (`lg-arrive`) and not a
  // turn; every later change of reading is a turn, in both directions. A
  // reading is a thread, or the feed read from the newest or back from a day,
  // so reading back from a day turns the page and so does coming back.
  useEffect(() => {
    if (data.state !== 'ready') return;
    if (turned.current === reading) return;
    turned.current = reading;
    if (!ledgerRef.current) return;
    animate(ledgerRef.current, [{ opacity: 0, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], turn);
  }, [reading, data.state]);

  // The URL is the one source of truth for the thread and the day; the inputs
  // mirror it.
  useEffect(() => {
    setDraft(correlationId ?? '');
  }, [correlationId]);
  useEffect(() => {
    setDayDraft(day?.key ?? '');
  }, [day?.key]);

  const follow = useCallback(
    (id: string) => {
      const next = new URLSearchParams(searchParams);
      const trimmed = id.trim();
      if (trimmed) next.set('correlationId', trimmed);
      else next.delete('correlationId');
      setSearchParams(next);
      setFinding(false);
      setOpen(null);
      setActiveSource(null);
    },
    [searchParams, setSearchParams],
  );

  const leave = useCallback(() => follow(''), [follow]);

  /**
   * Read back from a day, or (with '') from the newest. Like `follow`, it is a
   * change of address — the back button undoes it — and a change of reading,
   * so the open sheet and the register sieve go with the reading they were
   * about.
   */
  const readFrom = useCallback(
    (key: string) => {
      const next = new URLSearchParams(searchParams);
      if (key) next.set('date', key);
      else next.delete('date');
      if (next.toString() === searchParams.toString()) return;
      setSearchParams(next);
      setFinding(false);
      setOpen(null);
      setActiveSource(null);
    },
    [searchParams, setSearchParams],
  );

  const link: LinkContext = useMemo(
    () => ({
      documentPageOn,
      posLogAvailable: !import.meta.env.PROD,
      restaurantId: activeRestaurantId,
    }),
    [documentPageOn, activeRestaurantId],
  );

  const events = data.events;
  const visible = useMemo(
    () => (events ? (activeSource ? events.filter((e) => e.source === activeSource) : events) : null),
    [events, activeSource],
  );
  const days = useMemo(() => (visible ? groupByDay(visible) : []), [visible]);
  const thread = useMemo(() => (visible && correlationId ? orderForThread(visible) : null), [visible, correlationId]);
  const span = useMemo(() => (thread ? threadSpan(thread) : null), [thread]);
  const someFailed = (data.failedSources?.length ?? 0) > 0;

  /**
   * THE ROWS AS THEY ARE DRAWN, in one flat list. The feed draws `days`, the
   * thread draws `thread`, and the keyboard has to walk whichever is on screen
   * — deriving the walk from the same arrays the JSX maps is the only way the
   * two cannot disagree about what "the next row" means.
   */
  const walk = useMemo<TimelineEvent[]>(
    () => (thread ? thread : days.flatMap((d) => d.events)),
    [thread, days],
  );
  const keyOf = useCallback((e: TimelineEvent) => `${e.source}:${e.id}`, []);

  /**
   * j / k / Enter / f — the four keys a log is expected to have.
   *
   * The vocabulary is the house's, set by the notifications book
   * (`NotificationsNext.tsx:267-356`) and by Linear before it: `j`/`k` move,
   * `Enter` opens. Two house rules apply on top, and one of them is free here:
   *
   *   • a key never does something irreversible. On this page NOTHING is: it
   *     writes nothing, and its one act — following a thread — is a URL change
   *     the back button undoes. So `f` is bound where an inbox could not bind
   *     archive.
   *   • a key never fires while the reader is typing. The thread box is an
   *     input, and a log that started pivoting because someone typed a `j`
   *     into a correlation id is the classic version of that bug.
   *
   * The cursor is where the reader is STANDING, not a selection: nothing acts
   * on it but the reader, and it is drawn in --ink-1 rather than the seal for
   * exactly that reason.
   */
  const move = useCallback(
    (delta: number) => {
      if (walk.length === 0) return;
      const at = cursor === null ? -1 : walk.findIndex((e) => keyOf(e) === cursor);
      const to =
        at === -1 ? (delta < 0 ? walk.length - 1 : 0) : Math.min(walk.length - 1, Math.max(0, at + delta));
      const id = walk[to] ? keyOf(walk[to]) : null;
      setCursor(id);
      // `scrollIntoView` is not universally implemented (jsdom has no layout,
      // and neither do some embedded webviews). Keeping the cursor is the
      // behaviour; scrolling to it is a courtesy that must not throw.
      const el = id ? rowRefs.current.get(id) : null;
      if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
    },
    [walk, cursor, keyOf],
  );

  /**
   * STEPPING INSIDE THE SHEET. The two lists run in opposite directions — the
   * feed is newest-first, a thread is oldest-first (`lg-format.ts:219-224`) —
   * so "earlier" is `+1` in one and `-1` in the other. The sheet is labelled by
   * TIME because that is what an audit reader thinks in; `j`/`k` stay labelled
   * by the LIST, so they mean the same thing inside the sheet as they do on the
   * page behind it. Both are true in their own frame, and the position line
   * under the title says which page they are true about.
   */
  const stepDir = thread ? -1 : 1; // walk index delta for "earlier"
  const openAt = open ? walk.findIndex((e) => keyOf(e) === keyOf(open)) : -1;
  const stepBy = useCallback(
    (delta: number) => {
      if (openAt < 0) return;
      const to = walk[openAt + delta];
      if (!to) return;
      setOpen(to);
      setCursor(keyOf(to));
    },
    [openAt, walk, keyOf],
  );

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const t = ev.target as HTMLElement | null;
      const typing =
        !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (ev.key === '/' && !typing) {
        ev.preventDefault();
        // The panel holds the box: it has to be open, and painted, to take focus.
        flushSync(() => setFinding(true));
        inputRef.current?.focus();
        return;
      }
      if (typing) {
        if (ev.key === 'Escape') (t as HTMLInputElement).blur();
        return;
      }
      // The entry sheet traps its own focus and owns its own Escape
      // (`Sheet.tsx:352-362`). While it is open the page behind it is not the
      // thing being read — but j/k still mean "down and up the list", so they
      // walk the sheet through the same entries rather than moving a cursor
      // nobody can see. Everything else stays down.
      if (open) {
        if (ev.key === 'j') {
          ev.preventDefault();
          stepBy(1);
        } else if (ev.key === 'k') {
          ev.preventDefault();
          stepBy(-1);
        }
        return;
      }
      const row = cursor ? walk.find((e) => keyOf(e) === cursor) ?? null : null;
      switch (ev.key) {
        case 'j':
          ev.preventDefault();
          move(1);
          break;
        case 'k':
          ev.preventDefault();
          move(-1);
          break;
        case 'Enter':
        case 'o':
          if (!row) return;
          ev.preventDefault();
          setOpen(row);
          break;
        case 'f':
          if (!row?.correlationId) return;
          ev.preventDefault();
          follow(row.correlationId);
          break;
        case 'Escape':
          // One step back at a time: put the cursor down first, then leave the
          // thread. An Escape that did both would make the reader's place and
          // the page's reading the same act, and they are not.
          if (cursor) setCursor(null);
          else if (correlationId) leave();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [walk, cursor, move, open, correlationId, follow, leave, keyOf, stepBy]);

  // A cursor standing on a row that has left the page is no cursor at all —
  // the register filter, the thread pivot and a fresh read can all take it.
  useEffect(() => {
    if (cursor && !walk.some((e) => keyOf(e) === cursor)) setCursor(null);
  }, [walk, cursor, keyOf]);

  const bindRow = useCallback(
    (e: TimelineEvent) => (el: HTMLLIElement | null) => {
      const k = keyOf(e);
      if (el) rowRefs.current.set(k, el);
      else rowRefs.current.delete(k);
    },
    [keyOf],
  );

  const steps = useMemo(() => {
    if (openAt < 0) return null;
    const earlier = !!walk[openAt + stepDir];
    const later = !!walk[openAt - stepDir];
    // The end of the LOADED page is not the end of the registers, and the two
    // must not be said with the same sentence. `hasMore === null` is a gateway
    // that never said, which is neither.
    let endNote: string | null = null;
    if (!earlier) {
      endNote =
        data.hasMore === true
          ? 'This is the earliest entry read; older ones exist beyond the window — read them from the foot of the list.'
          : data.hasMore === false
            ? someFailed
              ? 'This is the earliest entry the registers that answered hold.'
              : 'This is the earliest entry the registers hold.'
            : 'This is the earliest entry read; whether older ones exist was not reported by this gateway.';
    } else if (!later) {
      endNote = 'This is the latest entry on the page.';
    }
    return { index: openAt + 1, total: walk.length, earlier, later, endNote };
  }, [openAt, walk, stepDir, data.hasMore]);

  const newest = events?.find((e) => e.occurredAt)?.occurredAt ?? null;
  const status =
    data.state === 'loading'
      ? 'Reading the registers…'
      : data.state === 'unreadable' || !events
        ? null
        : events.length === 0
          ? // An empty page is the house's own only when every register answered for all of it.
            someFailed
            ? 'Not every register could be read'
            : jump || correlationId
              ? 'Nothing for this view'
              : 'Nothing recorded here yet'
          : `${events.length} ${events.length === 1 ? 'entry' : 'entries'}${newest ? `, ${correlationId ? 'from' : 'the latest'} ${fmtDay(newest)} at ${fmtTime(newest)}` : ''}`;

  return (
    <div className="mudavym" data-ground={ground}>
      <style>{PAGE_CSS}</style>
      <div className="lg-root">
        <div className="lg-wrap">
          <div ref={headRef}>
            <PageHead
              title="Logs"
              status={status}
              action={
                <button
                  type="button"
                  className="lg-btn lg-ink"
                  aria-expanded={finding}
                  aria-controls="lg-find"
                  onClick={() => setFinding((v) => !v)}
                >
                  Find an entry
                </button>
              }
            />
          </div>

          {/* What did not answer comes before the dashes it explains. */}
          {data.state === 'ready' && someFailed ? (
            <div className="lg-band lg-band--struck" role="alert">
              <div>
                <p>
                  <strong>
                    {data.failedSources!.length === 1
                      ? 'One register could not be read'
                      : `${cap(word(data.failedSources!.length))} registers could not be read`}
                    :
                  </strong>{' '}
                  {listSources(data.failedSources!)}. Every count is a floor.
                </p>
              </div>
              <button type="button" className="lg-btn lg-ink" onClick={data.refetch}>
                Read again
              </button>
            </div>
          ) : null}

          <div id="lg-find">
            <Collapse open={finding}>
              <div className="lg-find">
                <form
                  role="search"
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    follow(draft);
                  }}
                >
                  <label htmlFor="lg-thread-box">Correlation id</label>
                  <div className="lg-field">
                    <input
                      id="lg-thread-box"
                      ref={inputRef}
                      className="lg-input lg-ink"
                      value={draft}
                      onChange={(ev) => setDraft(ev.target.value)}
                      placeholder="Paste an id"
                      spellCheck={false}
                      autoComplete="off"
                    />
                    <button type="submit" className="lg-btn lg-btn--seal lg-ink">
                      Follow
                    </button>
                  </div>
                </form>
                {/* Submit only, never on change: a date field fires a change for
                    every digit of a year, and each would be a read. */}
                {!correlationId ? (
                  <form
                    onSubmit={(ev) => {
                      ev.preventDefault();
                      readFrom(dayDraft);
                    }}
                  >
                    <label htmlFor="lg-day">Read back from a day</label>
                    <div className="lg-field">
                      <input
                        id="lg-day"
                        type="date"
                        className="lg-input lg-ink"
                        value={dayDraft}
                        max={localToday()}
                        onChange={(ev) => setDayDraft(ev.target.value)}
                      />
                      <button type="submit" className="lg-btn lg-ink">
                        Read back
                      </button>
                    </div>
                  </form>
                ) : null}
              </div>
              <div className="lg-findgap" />
            </Collapse>
          </div>

          {/* Where this reading starts, when it is not the newest. */}
          {!correlationId && dayUnreadable ? (
            <p className="lg-band lg-band--quiet" role="status">
              The address names a day this page cannot read ({clip(dateParam ?? '')}), so the feed starts at the newest
              entry. A day is written YYYY-MM-DD.
            </p>
          ) : null}
          {jump ? (
            <div className="lg-band lg-band--quiet">
              <div>
                <p>
                  <strong>Read back from the end of {jump.heading}.</strong>
                </p>
                <p>Later entries are not read, so every count is a floor.</p>
              </div>
              <button type="button" className="lg-btn lg-ink" onClick={() => readFrom('')}>
                Back to the newest
              </button>
            </div>
          ) : null}

          {/* ── The registers ──────────────────────────────────────────── */}
          <RegisterStrip
            data={data}
            active={activeSource}
            onToggle={(s) => setActiveSource((cur) => (cur === s ? null : s))}
            threadOn={!!correlationId}
            jumped={!!jump}
          />

          {correlationId ? (
            <p className="lg-leave">
              <button type="button" className="lg-btn lg-ink" onClick={leave}>
                Leave the thread
              </button>
            </p>
          ) : null}

          {/* ── The ledger ─────────────────────────────────────────────── */}
          <main className="lg-ledger" ref={ledgerRef} key={correlationId ?? '__feed'} aria-label={correlationId ? 'One thread' : 'The feed'}>
            {data.state === 'loading' ? <Loading threadOn={!!correlationId} /> : null}
            {data.state === 'unreadable' ? <Unreadable data={data} /> : null}

            {data.state === 'ready' && visible && visible.length === 0 ? (
              <div className="lg-band lg-band--quiet" role="status">
                <div>
                  <p>
                    <strong>
                      {correlationId
                        ? 'No entry carries this correlation id.'
                        : activeSource
                          ? `Nothing from ${nameOf(activeSource)} on this page.`
                          : jump
                            ? someFailed
                              ? `No entry read on or before ${jump.heading}.`
                              : `Nothing is recorded on or before ${jump.heading}.`
                            : 'No entries.'}
                    </strong>
                  </p>
                  <p>
                    {someFailed
                      ? 'The registers that could be read hold nothing for this view; the ones that failed are named above.'
                      : correlationId
                        ? 'The registers that were read hold no row with this id. A thread is only as complete as the rows that carry it.'
                        : activeSource
                          ? // NOT "this register was quiet". The choice is a sieve over the
                            // rows already loaded, and the gateway merges every register
                            // before it slices the window — so a busy register can crowd
                            // this one out of the page entirely. Saying "nothing here"
                            // without saying "on this page, from this window" would be the
                            // page reporting a crowding-out as a quiet register.
                            'A busy register can crowd this one off the page you have read. Read older entries, or clear the choice.'
                          : jump
                            ? // NOT "nothing for this house yet": only the entries up
                              // to the end of the day were asked for.
                              'The registers answered for the entries up to the end of that day. Entries after it are not read here — name a later day, or go back to the newest.'
                            : 'The registers answered and hold nothing for this house yet. Every check, delivery and change lands here.'}
                  </p>
                </div>
                {!someFailed && !correlationId && !activeSource && !jump ? (
                  <Link to="/settings?tab=pos" className="lg-btn lg-btn--seal lg-ink">
                    Connect a till
                  </Link>
                ) : null}
              </div>
            ) : null}

            {data.state === 'ready' && thread && span && thread.length > 0 ? (
              <section className="lg-thread" aria-labelledby="lg-thread-heading">
                <div className="lg-thread__head">
                  <div>
                    <h2 id="lg-thread-heading" className="lg-thread__id">
                      {correlationId}
                    </h2>
                    <p>
                      {thread.length === 1 ? 'One entry' : `${thread.length} entries`} across {word(span.registers)}{' '}
                      {span.registers === 1 ? 'register' : 'registers'}
                      {span.first && span.last
                        ? span.first === span.last
                          ? `, at ${fmtStamp(span.first)}`
                          : `, from ${fmtStamp(span.first)} to ${fmtStamp(span.last)}`
                        : ', none of them dated'}
                      .
                    </p>
                  </div>
                </div>
                <ol className="lg-list">
                  {thread.map((e, i) => (
                    <Row
                      key={keyOf(e)}
                      e={e}
                      index={i + 1}
                      onOpen={setOpen}
                      onFollow={follow}
                      cursor={cursor === keyOf(e)}
                      rowRef={bindRow(e)}
                    />
                  ))}
                </ol>
                <p className="lg-ruled">Ruled off · {thread.length === 1 ? 'one entry' : `${thread.length} entries`}</p>
              </section>
            ) : null}

            {data.state === 'ready' && !correlationId && visible && visible.length > 0
              ? days.map((d) => (
                  <section key={d.key ?? '__undated'} aria-label={d.heading}>
                    <p className="lg-day">{d.heading}</p>
                    <ul className="lg-list">
                      {d.events.map((e) => (
                        <Row
                          key={keyOf(e)}
                          e={e}
                          onOpen={setOpen}
                          onFollow={follow}
                          cursor={cursor === keyOf(e)}
                          rowRef={bindRow(e)}
                        />
                      ))}
                    </ul>
                  </section>
                ))
              : null}

            {data.state === 'ready' && events ? (
              <WindowFoot
                data={data}
                shown={visible?.length ?? 0}
                threadOn={!!correlationId}
                from={jump?.heading ?? null}
              />
            ) : null}
          </main>

          <footer className="lg-page-foot">
            <Why label="How to read this page">
              <p>
                Every entry is a row one of the house’s registers wrote: the till, the agents, the stock ledger, the
                paper that arrived, the audit trail and, along a thread, the platform’s event store. A register that could not be read is named.
              </p>
              <p>
                ≥ marks a floor: at least that many, because older entries or a failed register were not counted. A dash
                means the register reported nothing, which is not the same as reporting none.
              </p>
              <p>
                A thread gathers every row that carries one correlation id. Reading back from a day starts at the end of
                that day and walks older. A row can still sit under a later heading: a check opened that day and closed
                after it is dated by its close, and rows with no date recorded come last. This page writes nothing; the
                back button undoes a thread or a day.
              </p>
              {data.state === 'ready' && walk.length > 0 ? (
                <>
                  <h2>Without the mouse</h2>
                  <dl className="lg-keys">
                    {[
                      ['j / k', 'down and up the entries, and through them once one is open'],
                      ['Enter', 'open the entry'],
                      ['f', 'follow its thread'],
                      ['/', 'jump to the correlation id box'],
                      ['Esc', correlationId ? 'put the cursor down, then leave the thread' : 'put the cursor down'],
                    ].map(([k, what]) => (
                      <Fragment key={k}>
                        <dt>{k}</dt>
                        <dd>{what}</dd>
                      </Fragment>
                    ))}
                  </dl>
                </>
              ) : null}
            </Why>
            {/* The note-control experiment's standing count.
                WHY HERE AND NOT ON THE DASHBOARD. The experiment began on
                2026-09-05; this line sat at the foot of `/` from 2026-09-12
                (#289), on the page that holds the control. The founder
                moved it on 2026-10-01 (ADR 0127's amendment, DASH-W5): it is a
                count for the founder, not a line a manager needs before service.
                This is the operator page, so it stands at the foot, under the
                signature — out of the feed's way, and further still from the
                card it counts. /notifications stays ruled out for the reason it
                always was: the day-book is a RECORD, and a tally is not a line
                the house wrote (notifications.md §1b).
                COUNTS, NEVER A VERDICT — the sentence is built in
                `noteCloseReportLine`, which has no comparison in it. An
                unreadable report is named there and never printed as a zero; one
                still being read draws nothing. */}
            {noteReportLine ? (
              <div data-note-report>
                <Why label="Note control count">{noteReportLine}</Why>
              </div>
            ) : null}
          </footer>
        </div>
      </div>

      <EventSheet
        event={open}
        onClose={() => setOpen(null)}
        onFollow={follow}
        link={link}
        steps={steps}
        onStep={(dir) => stepBy(dir === 'earlier' ? stepDir : -stepDir)}
      />
    </div>
  );
}
