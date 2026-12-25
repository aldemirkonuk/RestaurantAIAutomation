/**
 * The goals desk — the one cutting on this sheet that writes.
 *
 *   "the Goals section that owners/managers decide, and it can be edited (will
 *    be using AI to create the analytics and their wanted feature if not
 *    already created), and then they will have access to edit change as they
 *    like. Will be available to visible."
 *                                        — the founder, /reports, 2026-09-03
 *
 * Four things, in the order the founder named them:
 *
 *  1. **Owners and managers decide.** A goal is a measure the gateway already
 *     computes (`GoalsService.SUPPORTED_METRICS`), a target and a deadline. The
 *     measure list comes from the server, so this page cannot offer a goal the
 *     engine cannot score.
 *  2. **It can be edited.** `PATCH /analytics/goals/:rid/:goalId`, built this
 *     pass. Everything but the measure: a goal's baseline was taken against its
 *     measure when it was set, and swapping the measure underneath would leave
 *     "where we started" reading a different quantity. The form says so.
 *  3. **AI creates the analytics if not already created** — read exactly, and
 *     built as the only version of it that does not fabricate: "Ask the book"
 *     sends the goal to `POST …/cutting-spec`, where a model picks WHICH of the
 *     analyses this page already computes answers it, how to draw it and over
 *     what window. The gateway validates all three against a closed catalogue
 *     and this page validates them again. The model never writes a number, a
 *     sentence on a chart, or a new analysis — the engine remains the only
 *     thing that measures anything (ADR 0020/0051).
 *  4. **Available to visible.** `goals` is on the default sheet, and a stored
 *     sheet written before it existed gains it (`IDS_ADDED_IN_V3`).
 *
 * Progress comes from `GET /analytics/goals/:rid/progress`, which recomputes
 * each goal rather than reading the stored `current_value` column — that column
 * is only refreshed when someone opens one goal, so a bar drawn off the list
 * would read "nothing done yet" for a goal that is half met.
 */

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, MessageSquarePlus, Pencil, Plus, Sparkles, Target, X } from 'lucide-react';
import { ActButton, useAct } from '@/components/mudavym';
import { Act, mustHold } from './rp-act';
import { EM, countOf, figure, inParens, money, num, ratioPct, shortLabels, type MoneyIn } from './rp-format';
import { analysis, arr, obj, str } from './rp-spec';
import type { GoalScenario, GoalScenarios } from '@/hooks/useGoalScenarios';
import type { GoalsDesk, ScenarioRequest } from './useGoalsDesk';
import type { ViewCtx } from './rp-spec';

/**
 * A goal's deadline as the app writes a date: "31 Dec 2026" (r28 gap 21),
 * never the stored "2026-12-31". The column is a calendar date, read as a
 * local date so no time zone moves it a day; anything else is shown as sent.
 */
export function deadlineWords(deadline: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(deadline);
  if (!m) return deadline;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime()) || d.getDate() !== Number(m[3])) return deadline;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/* ─────────────────────────────────────────────────────── the payload ───── */

export interface GoalRow {
  id: string;
  name: string;
  metricKey: string;
  metricLabel: string;
  unit: string;
  direction: string;
  deadline: string | null;
  period: string;
  /** null = the goal could not be read; never 0 standing in for it. */
  current: number | null;
  target: number | null;
  progressPct: number | null;
  expectedByNow: number | null;
  onTrack: boolean | null;
  daysLeft: number | null;
  /**
   * Why a goal WITH a deadline has no pace, in the gateway's words (ADR 0296:
   * a house with no time zone), or null. A null `onTrack` means "no deadline"
   * only when `deadline` is null too.
   */
  paceUnread: string | null;
  projected: number | null;
  projectionHitsTarget: boolean | null;
  baseline: number | null;
  unreadable: string | null;
  /**
   * True when the goal could not be scored because the house has no time zone
   * (the gateway's `zoneUnset` on an unreadable entry, ADR 0296 §5). Only then
   * does the card draw the time-zone Settings link beside the reason.
   */
  zoneUnset: boolean;
  /**
   * True when the gateway withheld this goal's reading from the reader's role
   * (ADR 0348 item 3: `withheldForRole` on the entry). The goal's own setting
   * (name, measure, target, date) is still sent; the reading and everything
   * scored from it are not. It is not a goal that "could not be scored".
   */
  withheld: boolean;
}

/** What a goal whose reading is withheld says in place of the reading. */
export const GOAL_READING_WITHHELD =
  'How far along it is is written for owners and managers: it is read from the house’s money or its till. Nothing below it is claimed.';

export interface GoalsRegister {
  goals: GoalRow[];
  total: number;
  truncated: boolean;
  metrics: Array<{ key: string; label: string; unit: string }>;
  basis: Array<string | null | undefined>;
  /**
   * Goals the gateway kept back whole from this reader's role (#2204 stubs:
   * `withheldForRole: true`, no name and no target). Counted under the card,
   * never drawn as a goal. Distinct from a row's `withheld`, where the goal's
   * own setting is sent and only its reading is kept.
   */
  withheld: number;
}

/**
 * A figure in its own unit — a percent is not a count is not money. Money is
 * the house's (`currency`), bare when the house has none recorded, and the
 * dash while the house's currency is still being read. An average check keeps
 * its cents: 24.6 against a target of 25 is short, and "$25 of $25" hides why.
 */
export function inUnit(v: number | null, unit: string, currency: MoneyIn, metricKey: string): string {
  if (v === null) return EM;
  if (unit === 'percent') return ratioPct(v);
  if (unit === 'currency') return money(v, metricKey === 'avg_check' ? 'table' : 'compact', currency);
  if (unit === 'days') return `${figure(v, 'compact')} ${v === 1 ? 'day' : 'days'}`;
  return figure(v, 'compact');
}

/**
 * A goal's pace and projection, in the sentence under its bar. A missing pace
 * is "no deadline" only when the goal has none. With a deadline, the gateway
 * did not judge the pace, and the sentence is its reason (`paceUnread`, ADR
 * 0296), never "no deadline" and never "not enough history".
 *
 * A ceiling ("keep at most") is read in a ceiling's words (r34 walk w3, R-F6).
 * The gateway's `projectionHitsTarget` is false for a ceiling when the trend
 * runs OVER it (`projected > target`), and the caption said " — short." for
 * that: a goal heading over its limit read as one falling short of a target.
 * A ceiling's pace is the schedule the limit allows, and its projection is
 * within or over the limit.
 *
 * The pace and the projection are two readings (the pace against the straight
 * schedule from the baseline, the projection from the recent trend), and they
 * can disagree. When they do, the projection says it reads the recent trend
 * apart from the schedule, so the two sentences do not read as a contradiction.
 */
export function paceCaption(g: GoalRow, currency?: MoneyIn): string {
  const ceiling = g.direction === 'at_most';
  const left = g.daysLeft !== null ? `, ${countOf(g.daysLeft, 'day', 'days')} left` : '';
  const pace =
    g.onTrack === null
      ? !g.deadline
        ? 'No deadline, so there is no schedule to be ahead or behind of.'
        : (g.paceUnread ?? 'The pace against this deadline was not computed.')
      : ceiling
        ? g.onTrack
          ? `Within the schedule this limit allows${left}.`
          : `Over the schedule this limit allows${left}.`
        : g.onTrack
          ? `On the pace this goal needs${left}.`
          : `Behind the pace this goal needs${left}.`;
  if (g.projected !== null) {
    const verdict =
      g.projectionHitsTarget === null
        ? '.'
        : ceiling
          ? g.projectionHitsTarget
            ? ' — within the limit.'
            : ' — over the limit.'
          : g.projectionHitsTarget
            ? ' — enough.'
            : ' — short.';
    const disagree =
      g.onTrack !== null && g.projectionHitsTarget !== null && g.onTrack !== g.projectionHitsTarget;
    const trend = disagree ? 'The recent trend, read apart from the schedule, projects' : 'The trend projects';
    return `${pace} ${trend} ${inUnit(g.projected, g.unit, currency, g.metricKey)} by the deadline${verdict}`;
  }
  return g.deadline && g.onTrack !== null
    ? `${pace} There is not enough history to project the deadline, so none is drawn.`
    : pace;
}

/**
 * True when the pace in `paceCaption` is the gateway's `paceUnread` reason.
 * The gateway sets that field only for a goal with a deadline in a house with
 * no time zone (`goals.service.ts`), so the goal card draws the till's
 * time-zone Settings link beside it (ADR 0296 §5). The "not computed" and
 * "No deadline" captions get no link.
 */
function paceAwaitsZone(g: GoalRow): boolean {
  return g.onTrack === null && Boolean(g.deadline) && g.paceUnread !== null;
}

/* ─────────────────────────────────────────── bullet bars (r110 g3) ───── */

/** A goal the bars can score: read, its share stated, and a target above zero (the server's 0 for a 0 target is not a share). */
export function scoredGoal(g: GoalRow): boolean {
  return !g.unreadable && g.progressPct !== null && g.target !== null && g.target > 0;
}

/** A goal that answered with a target of zero or less: not scored, counted under "Could not be scored". */
function unscorableTarget(g: GoalRow): boolean {
  return !g.unreadable && g.target !== null && g.target <= 0;
}

/**
 * Metrics that are a reading taken at an instant, not a running total
 * (goals.service.ts): a straight-line schedule of target × elapsed/total says
 * nothing about them, so no tick is drawn and no schedule figure is spoken.
 */
const LEVEL_METRICS = new Set(['avg_check', 'wine_attach_rate', 'days_of_inventory']);

/**
 * Where the schedule says the bar should be by now, as a per cent of the
 * goal's own target: `expectedByNow / target × 100`. None without a target
 * above zero, without a schedule (no deadline, or the pace not read), or on a
 * reading kept from this account (`current` withheld).
 */
export function scheduleMark(g: GoalRow): number | null {
  if (!scoredGoal(g) || g.current === null || g.expectedByNow === null) return null;
  if (LEVEL_METRICS.has(g.metricKey)) return null;
  return Math.round(((g.expectedByNow / (g.target as number)) * 100) * 10) / 10;
}

/**
 * The bullet bar's tooltip sentence: the figures behind it, where the
 * schedule says it should be, and the pace and projection (`paceCaption`).
 * A ceiling (at_most) goal says "used" and "allows", and says in words when
 * it is over what the schedule allows; never by colour alone.
 */
// The currency is whatever paceCaption takes, so it follows that type (a
// string while read, a READING dash while the till's own read is in flight).
export function bulletWords(g: GoalRow, currency?: Parameters<typeof paceCaption>[1]): string {
  const pace = paceCaption(g, currency);
  if (g.current === null || g.target === null) return pace;
  const now = inUnit(g.current, g.unit, currency, g.metricKey);
  const target = inUnit(g.target, g.unit, currency, g.metricKey);
  if (LEVEL_METRICS.has(g.metricKey)) {
    const ceiling = g.direction === 'at_most';
    const met = ceiling ? g.current <= g.target : g.current >= g.target;
    const verdict = ceiling
      ? met ? 'Inside the limit.' : 'Over the limit.'
      : met ? 'At or above the target.' : 'Short of the target.';
    return `${now} of ${ceiling ? 'a limit' : 'a target'} of ${target}${ceiling ? ' used' : ''}. This is a reading, not a running total, so it is read against its ${ceiling ? 'limit' : 'target'}, not a schedule. ${verdict}`;
  }
  const due = scheduleMark(g) !== null ? inUnit(g.expectedByNow, g.unit, currency, g.metricKey) : null;
  if (g.direction === 'at_most') {
    const over =
      due !== null && g.onTrack === false
        ? ' That is more than the schedule allows by now.'
        : '';
    return `${now} of a limit of ${target} used${due !== null ? `; the schedule allows ${due} by now` : ''}.${over} ${pace}`;
  }
  return `${now} of a target of ${target}${due !== null ? `; the schedule says ${due} by now` : ''}. ${pace}`;
}

/* ──────────────────────────────────────────────────────────── the desk ── */

const PERIODS = ['day', 'week', 'month', 'quarter', 'custom'];

/**
 * A percent goal's target, as a person types it and as the engine keeps it
 * (r31 walk w3, F1). The engine scores a percent measure as a 0-1 share
 * (`ratioPct` draws 0.5 as "50.0%"), and the form sent the typed figure as it
 * stood: "50" for a wine attach rate was kept as 50 and read "5000.0%". A
 * percent target is typed in per cent and sent as a share; an edit shows the
 * stored share back in per cent. Every other unit is sent as typed.
 */
export function targetToSend(typed: number | null, unit: string | undefined): number | null {
  if (typed === null) return null;
  return unit === 'percent' ? Number((typed / 100).toPrecision(12)) : typed;
}

export function targetShown(stored: number | null | undefined, unit: string | undefined): string {
  if (stored == null) return '';
  return String(unit === 'percent' ? Number((stored * 100).toPrecision(12)) : stored);
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="rp-field">
      <span className="rp-eyebrow">{label}</span>
      {children}
    </label>
  );
}

/**
 * What the picker says about one scenario, once it is chosen.
 *
 * Three sentences, in a fixed order, and never fewer: what operators publish
 * (or why nothing is published), what that number is a fact ABOUT, and the
 * standing caveat. The range is printed as WORDS — the source's own sentence —
 * and never parsed into a number, because the moment a figure from a report
 * reaches a numeric field it is indistinguishable from a target this house set.
 */
function ScenarioReading({ scenario, caveat }: { scenario: GoalScenario; caveat: string }) {
  return (
    <div className="rp-scenario-note" data-testid="rp-scenario-note">
      <p className="rp-cap">{scenario.question}</p>
      {scenario.range.kind === 'published' ? (
        <p className="rp-cap">
          What operators publish: {scenario.range.words}{' '}
          <a
            className="rp-focus"
            href={scenario.range.url}
            target="_blank"
            rel="noreferrer noopener"
          >
            {scenario.range.source}
          </a>
          , {scenario.range.published}. {scenario.range.caveat}
        </p>
      ) : (
        <p className="rp-cap">No operator source publishes a range for this. {scenario.range.why}</p>
      )}
      <p className="rp-cap">{caveat}</p>
      {scenario.metricKey === null && scenario.needsMetric && (
        <p className="rp-cap" role="status">
          This house cannot hold a goal on it yet. It would need: {scenario.needsMetric}
        </p>
      )}
    </div>
  );
}

/**
 * "Ask for one" — the answer to the scenario that is not in the book.
 *
 *   *"Not yet; request a scenario instead."*
 *                                        — the founder, 2026-09-05 (ADR 0120 Q4)
 *
 * A house may NOT write a scenario, and the sentence above the control says so
 * rather than leaving it to be discovered: every row in the book carries an
 * operator source a reader can check, and a row a house typed could carry none.
 * So the request is words — who asked, when, and what they want to be held to —
 * and it goes to Mudavym.
 *
 * The confirmation is the GATEWAY's sentence, printed only after the write was
 * accepted. Nothing is claimed on submit (ADR 0020), and a failure says what
 * failed rather than closing the box as though it had worked.
 */
function ScenarioAsk({ request }: { request: ScenarioRequest }) {
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState('');
  const ready = words.trim() !== '';

  if (request.note) {
    return (
      <div className="rp-scenario__ask">
        <p className="rp-cap" role="status" data-testid="rp-scenario-request-note">
          {request.note}
        </p>
        <button
          type="button"
          className="rp-mini rp-ink rp-focus"
          onClick={() => {
            request.reset();
            setWords('');
            setOpen(false);
          }}
        >
          Close
        </button>
      </div>
    );
  }

  return (
    <div className="rp-scenario__ask">
      <p className="rp-cap">
        The book is Mudavym’s: every scenario on it carries an operator source you can check, so a
        house cannot add one. Tell us what you want to hold your house to and it reaches us in your
        words.
      </p>
      {open ? (
        <>
          <label className="rp-field">
            <span className="rp-eyebrow">What should we be able to hold you to</span>
            <textarea
              className="rp-input rp-focus"
              rows={3}
              maxLength={2000}
              value={words}
              placeholder="Keep pour cost under a number we set, counted every week"
              aria-label="What should we be able to hold you to"
              onChange={(e) => setWords(e.target.value)}
            />
          </label>
          <div className="rp-row" style={{ gap: 6 }}>
            <ActButton
              tone="none"
              className="rp-mini rp-ink rp-focus"
              data-strong="true"
              state={request.busy ? 'busy' : request.error ? 'failed' : 'idle'}
              disabled={!ready}
              onClick={() => request.send(words)}
            >
              Send it to Mudavym
            </ActButton>
            <button
              type="button"
              className="rp-mini rp-ink rp-focus"
              onClick={() => {
                request.reset();
                setOpen(false);
              }}
            >
              Cancel
            </button>
          </div>
          {request.error && (
            <p className="rp-cap" role="status" data-testid="rp-scenario-request-error">
              {request.error}
            </p>
          )}
        </>
      ) : (
        <button
          type="button"
          className="rp-mini rp-ink rp-focus"
          onClick={() => setOpen(true)}
        >
          <MessageSquarePlus size={12} strokeWidth={1.6} aria-hidden />
          Ask for a scenario
        </button>
      )}
    </div>
  );
}

/**
 * "Start from a scenario" — the book, above the measure list.
 *
 *   *"we're going to create possible analytic scenarios a restaurant might set
 *    as a goal"*                                — the founder, 2026-09-04
 *
 * It fills the name, the measure, the direction and the period. It does NOT
 * fill the target, and that is the whole discipline of the panel: the book
 * knows what operators measure, and it does not know what this room should
 * take. The one field left blank is the one the manager must decide.
 *
 * Scenarios the gateway cannot hold are LISTED and disabled rather than hidden.
 * A picker showing only the servable ones would say this product covers the
 * field; it covers about half of it, and the missing half is the more useful
 * thing to know. The counts come from the payload, never from a number typed
 * here, so funding a gap moves them without a page edit.
 *
 * Below it sits `ScenarioAsk`: what a manager does when the thing they want to
 * be held to is one of the greyed rows, or is on no row at all (ADR 0120 Q4).
 */
function ScenarioPicker({
  scenarios,
  chosenId,
  onChoose,
  request,
}: {
  scenarios: GoalScenarios;
  chosenId: string;
  onChoose: (scenario: GoalScenario | null) => void;
  request: ScenarioRequest;
}) {
  if (scenarios.failure) {
    return (
      <div className="rp-scenario">
        <p className="rp-cap" role="status">
          {scenarios.failure}
        </p>
        {/* Still offered: a manager whose book failed to load is exactly the
            one who may want to say what is missing from it. */}
        <ScenarioAsk request={request} />
      </div>
    );
  }
  if (scenarios.loading || !scenarios.book) {
    return (
      <div className="rp-scenario">
        <p className="rp-cap">Reading the book of scenarios{EM}</p>
      </div>
    );
  }

  const book = scenarios.book;
  const held = book.scenarios.filter((s) => s.servable);
  const unheld = book.scenarios.filter((s) => !s.servable);
  const chosen = book.scenarios.find((s) => s.id === chosenId) ?? null;

  return (
    /* One full-width block. The form is an auto-fit grid, so a bare fragment
       would drop the label in one column and its reading in the next — the
       picker has to own the whole row for the two to read as one thing. */
    <div className="rp-scenario">
      <label className="rp-field">
        <span className="rp-eyebrow">Start from a scenario</span>
        <select
          className="rp-select rp-focus"
          value={chosenId}
          aria-label="Start from a scenario"
          onChange={(e) =>
            onChoose(book.scenarios.find((s) => s.id === e.target.value) ?? null)
          }
        >
          <option value="">Choose the measure yourself</option>
          <optgroup label="Held on the figures this engine scores">
            {held.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Not held yet — the measure does not exist">
            {unheld.map((s) => (
              <option key={s.id} value={s.id} disabled>
                {s.name}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      {chosen ? (
        <ScenarioReading scenario={chosen} caveat={book.caveat} />
      ) : (
        <p className="rp-cap">
          <BookOpen size={12} strokeWidth={1.6} aria-hidden />{' '}
          {countOf(book.counts.servable, 'scenario', 'scenarios')} can be held on the figures
          this engine already scores; {book.counts.needsAMetric} more are listed and greyed,
          each naming the measure it would take. None of them carries a target.
        </p>
      )}
      <ScenarioAsk request={request} />
    </div>
  );
}

export function GoalForm({
  metrics,
  scenarios,
  scenarioRequest,
  initial,
  submitLabel,
  busy,
  refusal,
  onSubmit,
  onCancel,
}: {
  metrics: GoalsRegister['metrics'];
  scenarios: GoalScenarios;
  scenarioRequest: ScenarioRequest;
  initial: Partial<GoalRow> | null;
  submitLabel: string;
  busy: boolean;
  /** Why the last try did not go through. The form stays, with what was typed. */
  refusal?: string | null;
  onSubmit: (v: {
    name: string;
    metricKey: string;
    targetValue: number;
    deadline: string | null;
    direction: 'at_least' | 'at_most';
    period: string;
  }) => unknown;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [metricKey, setMetricKey] = useState(initial?.metricKey ?? metrics[0]?.key ?? '');
  const [target, setTarget] = useState(targetShown(initial?.target, initial?.unit));
  const [deadline, setDeadline] = useState(initial?.deadline ?? '');
  const [direction, setDirection] = useState<'at_least' | 'at_most'>(
    initial?.direction === 'at_most' ? 'at_most' : 'at_least',
  );
  const [period, setPeriod] = useState(initial?.period ?? 'month');
  const [scenarioId, setScenarioId] = useState('');
  const editing = !!initial?.id;
  const act = useAct(async (v: Parameters<typeof onSubmit>[0]) => mustHold(onSubmit(v)));

  const unit = metrics.find((m) => m.key === metricKey)?.unit;
  const percent = unit === 'percent';
  const typed = num(target);
  const targetValue = targetToSend(typed, unit);
  // A share is at most the whole: no more than 100 per cent of checks can carry a wine.
  const overWhole = percent && typed !== null && typed > 100;
  const ready = name.trim() !== '' && targetValue !== null && targetValue > 0 && !overWhole && metricKey !== '';

  /**
   * Choosing a scenario fills four fields and deliberately leaves the fifth.
   *
   * The name is overwritten rather than merged: the manager can retype it, and
   * a half-replaced sentence ("Lift wine revenue before the holidaysHold
   * purchasing spend") is worse than either version. The TARGET is never
   * touched — not cleared, not filled — because the number the house is held to
   * is the one thing the book has no business writing.
   */
  const chooseScenario = (s: GoalScenario | null) => {
    setScenarioId(s?.id ?? '');
    if (!s || s.metricKey === null) return;
    setName(s.name);
    setMetricKey(s.metricKey);
    setDirection(s.direction);
    setPeriod(s.period);
  };

  return (
    <form
      className="rp-goalform rp-no-drag"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready || targetValue === null) return;
        void act.go({
          name: name.trim(),
          metricKey,
          targetValue,
          deadline: deadline === '' ? null : deadline,
          direction,
          period,
        });
      }}
    >
      {/* The book sits ABOVE the measure list, because it is how a manager who
          does not already know the six metric keys finds the right one. While
          editing it is absent: a scenario fills the measure, and the measure is
          the one field an existing goal cannot change. */}
      {!editing && (
        <ScenarioPicker
          scenarios={scenarios}
          chosenId={scenarioId}
          onChoose={chooseScenario}
          request={scenarioRequest}
        />
      )}
      <Field label="What are we after">
        <input
          className="rp-input rp-focus"
          value={name}
          maxLength={160}
          placeholder="Lift wine revenue before the holidays"
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="Measure">
        <select
          className="rp-select rp-focus"
          value={metricKey}
          disabled={editing}
          onChange={(e) => setMetricKey(e.target.value)}
        >
          {metrics.map((m) => (
            <option key={m.key} value={m.key}>
              {m.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Direction">
        <select
          className="rp-select rp-focus"
          value={direction}
          onChange={(e) => setDirection(e.target.value === 'at_most' ? 'at_most' : 'at_least')}
        >
          <option value="at_least">Reach at least</option>
          <option value="at_most">Keep at most</option>
        </select>
      </Field>
      <Field label={percent ? 'Target (%)' : 'Target'}>
        <input
          className="rp-input rp-focus"
          value={target}
          inputMode="decimal"
          placeholder={percent ? '50' : '9000'}
          onChange={(e) => setTarget(e.target.value)}
        />
      </Field>
      <Field label="By">
        <input
          className="rp-input rp-focus"
          type="date"
          value={deadline ?? ''}
          onChange={(e) => setDeadline(e.target.value)}
        />
      </Field>
      <Field label="Counted over">
        <select
          className="rp-select rp-focus"
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
        >
          {PERIODS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </Field>
      <div className="rp-row" style={{ gap: 6 }}>
        <ActButton
          type="submit"
          tone="none"
          className="rp-mini rp-ink rp-focus"
          data-strong="true"
          state={busy ? 'busy' : act.state === 'done' ? 'idle' : act.state}
          disabled={!ready}
        >
          {submitLabel}
        </ActButton>
        <button type="button" className="rp-mini rp-ink rp-focus" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {act.state === 'failed' && refusal && (
        <p className="rp-cap rp-goals__error" role="alert">
          {refusal}
        </p>
      )}
      {editing && (
        <p className="rp-cap">
          The measure cannot change: this goal’s baseline was taken against it when it was set, and
          every figure above is counted from that baseline. Archive it and set a new one instead.
        </p>
      )}
      {overWhole ? (
        <p className="rp-cap">A share is at most 100%: type the target in per cent, like 50 for half.</p>
      ) : (
        !ready && <p className="rp-cap">A goal needs a name and a target above zero before it can be set.</p>
      )}
    </form>
  );
}

function ProposalCard({ desk }: { desk: GoalsDesk }) {
  const p = desk.proposal;
  if (!p) return null;
  return (
    <div className="rp-proposal rp-no-drag" role="status">
      <p className="rp-eyebrow">
        <Sparkles size={12} strokeWidth={1.6} aria-hidden /> The book, on “{p.goalName}”
      </p>
      {p.cutting ? (
        <>
          {/* The assistant's own words, labelled as the assistant's. They are
              never printed as a chart caption, an axis or a figure. */}
          {p.why && <p className="rp-cap">“{p.why}” — the assistant’s words, not a measurement.</p>}
          <div className="rp-row" style={{ gap: 6 }}>
            <button
              type="button"
              className="rp-mini rp-ink rp-focus"
              data-strong="true"
              disabled={desk.placeBlocked}
              onClick={() => {
                desk.place(p.cutting!);
                desk.dismiss();
              }}
            >
              Put it on the sheet
            </button>
            <button type="button" className="rp-mini rp-ink rp-focus" onClick={desk.dismiss}>
              No thanks
            </button>
            {desk.placeBlocked && <span className="rp-cap">Ruling off…</span>}
          </div>
        </>
      ) : (
        <>
          <p className="rp-cap">{p.refusal}</p>
          <button type="button" className="rp-mini rp-ink rp-focus" onClick={desk.dismiss}>
            Close
          </button>
        </>
      )}
    </div>
  );
}

/** The key of a goal being set, which has no id yet. */
const NEW_GOAL = 'new';

function Desk({
  reg,
  desk,
  currency,
}: {
  reg: GoalsRegister;
  desk: GoalsDesk;
  currency?: MoneyIn;
}) {
  // An opened form is its own object: an answer that lands late closes, or is
  // said in, the form that was sent, never one opened since (the same goal's too).
  const [adding, setAdding] = useState<object | null>(null);
  const [editing, setEditing] = useState<{ id: string } | null>(null);
  const [refusedForm, setRefusedForm] = useState<object | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    if (saved === null) return;
    const t = setTimeout(() => setSaved(null), 1600);
    return () => clearTimeout(t);
  }, [saved]);

  const saidInForm = [
    editing && refusedForm === editing ? `edit:${editing.id}` : null,
    adding && refusedForm === adding ? NEW_GOAL : null,
  ];
  /** Why an act was refused, where it was pressed: at its goal, or by "Set a goal". */
  const refused = (goalId: string | null) =>
    Object.entries(desk.refusals)
      .filter(([key]) => !saidInForm.includes(key))
      .filter(([key]) => (reg.goals.find((g) => key.endsWith(`:${g.id}`))?.id ?? null) === goalId)
      .map(([key, said]) => (
        <p key={key} className="rp-cap rp-goals__error" role="status">
          {said}{' '}
          <button type="button" className="rp-mini rp-ink rp-focus rp-no-drag" onClick={() => desk.dismissRefusal(key)}>
            Dismiss
          </button>
        </p>
      ));

  return (
    <div className="rp-goals">
      {desk.readOnlyReason && (
        <p className="rp-cap" role="status">
          {desk.readOnlyReason}
        </p>
      )}

      {reg.goals.length === 0 && !adding && (
        <p className="rp-note">
          No goal is running. A goal is a measure the engine already scores, a target and a date —
          set one and every figure below is counted from the day you set it.
        </p>
      )}

      <ul className="rp-goals__list">
        {reg.goals.map((g) => (
          <li key={g.id} className="rp-goal">
            {editing?.id === g.id ? (
              <>
                {refused(g.id)}
                <GoalForm
                  metrics={reg.metrics}
                  scenarios={desk.scenarios}
                  scenarioRequest={desk.scenarioRequest}
                  initial={g}
                  submitLabel="Save the change"
                  busy={desk.busy === g.id}
                  onCancel={() => setEditing(null)}
                  refusal={desk.refusals[`edit:${g.id}`]}
                  onSubmit={async (v) => {
                    const went = await desk.update(g.id, {
                      name: v.name,
                      targetValue: v.targetValue,
                      deadline: v.deadline,
                      direction: v.direction,
                      period: v.period,
                    });
                    if (went === false) {
                      setRefusedForm(editing);
                      return false;
                    }
                    setEditing((cur) => (cur === editing ? null : cur));
                    setSaved(g.id);
                  }}
                />
              </>
            ) : (
              <>
                <div className="rp-goal__head">
                  <h3 className="rp-goal__name">{g.name}</h3>
                  {desk.canWrite && (
                    <div className="rp-row" style={{ gap: 4 }}>
                      <ActButton
                        tone="none"
                        className="rp-mini rp-ink rp-focus rp-no-drag"
                        aria-label={`Ask the book which analysis shows ${g.name}`}
                        state={desk.asking === g.id ? 'busy' : 'idle'}
                        onClick={() => desk.ask(g.id, g.name)}
                      >
                        <Sparkles size={12} strokeWidth={1.6} aria-hidden />
                        Ask the book
                      </ActButton>
                      <ActButton
                        tone="none"
                        className="rp-mini rp-ink rp-focus rp-no-drag"
                        aria-label={`Edit ${g.name}`}
                        state={saved === g.id ? 'done' : desk.refusals[`edit:${g.id}`] ? 'failed' : 'idle'}
                        doneLabel="Saved"
                        onClick={() => setEditing({ id: g.id })}
                      >
                        <Pencil size={12} strokeWidth={1.6} aria-hidden />
                        Edit
                      </ActButton>
                      <Act
                        className="rp-mini rp-ink rp-focus rp-no-drag"
                        aria-label={`Archive ${g.name}`}
                        run={() => mustHold(desk.archive(g.id))}
                        done="Archived"
                      >
                        <X size={12} strokeWidth={1.6} aria-hidden />
                        Archive
                      </Act>
                    </div>
                  )}
                </div>
                {refused(g.id)}

                {g.withheld ? (
                  <>
                    <p className="rp-goal__line">
                      Target <span className="rp-mono">{inUnit(g.target, g.unit, currency, g.metricKey)}</span> ·{' '}
                      {g.metricLabel} · {g.direction === 'at_most' ? 'keep at most' : 'reach at least'}
                      {g.deadline ? ` · by ${deadlineWords(g.deadline)}` : ' · no deadline'}
                    </p>
                    <p className="rp-cap" role="status" data-testid="rp-goal-withheld">
                      {GOAL_READING_WITHHELD}
                    </p>
                  </>
                ) : g.unreadable ? (
                  <p className="rp-cap" role="status">
                    This goal could not be scored ({inParens(g.unreadable)}). Nothing below it is claimed.
                    {/* The same link as beside the pace reason below. */}
                    {g.zoneUnset && (
                      <>
                        {' '}
                        <Link to="/settings?tab=time-zone" className="rp-link rp-ink rp-focus rp-no-drag">
                          Set the time zone in Settings
                        </Link>
                      </>
                    )}
                  </p>
                ) : (
                  <>
                    <p className="rp-goal__line">
                      <span className="rp-mono">{inUnit(g.current, g.unit, currency, g.metricKey)}</span> of{' '}
                      <span className="rp-mono">{inUnit(g.target, g.unit, currency, g.metricKey)}</span> ·{' '}
                      {g.metricLabel} · {g.direction === 'at_most' ? 'keep at most' : 'reach at least'}
                      {g.deadline ? ` · by ${deadlineWords(g.deadline)}` : ' · no deadline'}
                    </p>
                    {/* The bar is the SERVER's progressPct. An unknown one draws
                        no bar at all rather than an empty track that reads
                        "nothing has happened". */}
                    {g.progressPct === null ? (
                      <p className="rp-cap">
                        Progress is unknown — the engine returned no figure for this measure, and an
                        empty bar would claim it returned zero.
                      </p>
                    ) : (
                      <div
                        className="rp-bar"
                        role="img"
                        aria-label={`${ratioPct(Math.min(1, g.progressPct))} of the ${g.direction === 'at_most' ? 'ceiling' : 'target'}`}
                      >
                        <span style={{ width: `${Math.min(100, Math.max(0, g.progressPct * 100))}%` }} />
                      </div>
                    )}
                    <p className="rp-cap">
                      {paceCaption(g, currency)}
                      {/* Same target and markup as the till's no-zone notice
                          (rp-registers-trade.tsx). */}
                      {paceAwaitsZone(g) && (
                        <>
                          {' '}
                          <Link to="/settings?tab=time-zone" className="rp-link rp-ink rp-focus rp-no-drag">
                            Set the time zone in Settings
                          </Link>
                        </>
                      )}
                    </p>
                  </>
                )}
              </>
            )}
          </li>
        ))}
      </ul>

      <ProposalCard desk={desk} />

      {refused(null)}
      {desk.canWrite &&
        (adding ? (
          <GoalForm
            metrics={reg.metrics}
            scenarios={desk.scenarios}
            scenarioRequest={desk.scenarioRequest}
            initial={null}
            submitLabel="Set the goal"
            busy={desk.busy === NEW_GOAL}
            onCancel={() => setAdding(null)}
            refusal={desk.refusals[NEW_GOAL]}
            onSubmit={async (v) => {
              if ((await desk.create(v)) === false) {
                setRefusedForm(adding);
                return false;
              }
              setAdding((cur) => (cur === adding ? null : cur));
              setSaved(NEW_GOAL);
            }}
          />
        ) : (
          <ActButton
            tone="none"
            className="rp-mini rp-ink rp-focus rp-no-drag"
            state={saved === NEW_GOAL ? 'done' : 'idle'}
            doneLabel="Goal set"
            onClick={() => setAdding({})}
          >
            <Plus size={12} strokeWidth={1.6} aria-hidden />
            Set a goal
          </ActButton>
        ))}

      {reg.truncated && (
        <p className="rp-cap">
          {countOf(reg.total, 'goal is', 'goals are')} running; the first {reg.goals.length} are
          scored here. Scoring every one is several queries each, so the rest are not read rather
          than read badly.
        </p>
      )}
    </div>
  );
}

/* ────────────────────────────────────────────────────── the catalogue ── */

export const goals = analysis<GoalsRegister>({
  title: 'Goals',
  register: 'goals register',
  answers: 'What this house said it would do, and how far along it is',
  window: () => 'each goal counted from the day it was set',
  path: (rid) => `/analytics/goals/${rid}/progress`,
  graphs: ['table', 'bars', 'figure'],
  graphNote:
    'The desk — where a goal is set, edited and archived — lives on the Table drawing, because it is a list of records with controls, not a picture. Bars draw the one thing every goal shares: how much of its own target it has reached. No line, area, scatter or heat map: goals are not a sequence and share no axis.',
  select: (raw) => {
    const d = obj(raw);
    // A stub the gateway kept whole is not a goal row: it carries no name,
    // measure or target, so drawing it would print "Untitled goal" with dashes.
    const held = arr(d.goals).filter((entry) => entry.withheldForRole === true).length;
    const rows = arr(d.goals)
      .filter((entry) => entry.withheldForRole !== true)
      .map((entry): GoalRow => {
      const g = obj(entry.goal);
      const unreadable = entry.unreadable === true ? str(entry.reason) || 'reason not given' : null;
      const withheld = arr(entry.withheldForRole).length > 0;
      return {
        id: str(g.id),
        name: str(g.name) || 'Untitled goal',
        metricKey: str(g.metric_key),
        metricLabel: str(entry.metricLabel) || str(g.metric_key),
        unit: str(entry.unit) || 'count',
        direction: str(g.direction) || 'at_least',
        deadline: g.deadline == null ? null : str(g.deadline),
        period: str(g.period) || 'custom',
        current: num(entry.current),
        target: num(entry.target),
        progressPct: num(entry.progressPct),
        expectedByNow: num(entry.expectedByNow),
        onTrack: typeof entry.onTrack === 'boolean' ? entry.onTrack : null,
        daysLeft: num(entry.daysLeft),
        paceUnread: str(entry.paceUnread) || null,
        projected: num(entry.projectedAtDeadline),
        projectionHitsTarget:
          typeof entry.projectionHitsTarget === 'boolean' ? entry.projectionHitsTarget : null,
        baseline: num(g.baseline_value),
        unreadable,
        zoneUnset: unreadable !== null && entry.zoneUnset === true,
        withheld,
      };
    });
    const basis = obj(d.basis);
    return {
      goals: rows,
      // The gateway's total counts the held stubs; the card counts what it draws.
      total: Math.max((num(d.total) ?? rows.length + held) - held, rows.length),
      withheld: held,
      truncated: d.truncated === true,
      metrics: arr(d.supportedMetrics).map((m) => ({
        key: str(m.key),
        label: str(m.label) || str(m.key),
        unit: str(m.unit) || 'count',
      })),
      basis: [basis.current, basis.peers] as Array<string | null | undefined>,
    };
  },
  view: (reg, ctx: ViewCtx) => {
    const scored = reg.goals.filter(scoredGoal);
    const goalLabels = shortLabels(
      scored.map((g) => g.name),
      16,
    );
    const onTrack = reg.goals.filter((g) => g.onTrack === true).length;
    const behind = reg.goals.filter((g) => g.onTrack === false).length;
    const withheld = reg.goals.filter((g) => g.withheld).length;

    const figures = [
      { label: 'Goals running', value: figure(reg.total) },
      {
        label: 'On pace',
        value: reg.goals.some((g) => g.onTrack !== null) ? figure(onTrack) : EM,
        // "No deadline" only when no goal carries one: a goal with a deadline
        // and no pace (no time zone, ADR 0296; or not read) says why itself.
        note: reg.goals.some((g) => g.onTrack !== null)
          ? undefined
          : reg.goals.some((g) => g.deadline)
            ? 'no goal’s pace was judged; each goal says why'
            : 'no goal carries a deadline, so none has a pace',
      },
      {
        label: 'Behind',
        value: reg.goals.some((g) => g.onTrack !== null) ? figure(behind) : EM,
      },
      {
        label: 'Could not be scored',
        // A target of zero or less is not a share (goals.service.ts sends 0%): not scored either.
        value: figure(reg.goals.filter((g) => g.unreadable || unscorableTarget(g)).length),
      },
      // Only when some are: a staff reader is told how many readings are not
      // theirs, never that those goals failed.
      ...(withheld > 0
        ? [
            {
              label: 'Written for owners and managers',
              value: figure(withheld),
              note: 'goals whose reading is the house’s money or its till',
            },
          ]
        : []),
    ];

    return {
      // The desk replaces the table rendering: these are records with controls,
      // and a grid of cells cannot carry a form.
      node: ctx.goals ? <Desk reg={reg} desk={ctx.goals} currency={ctx.currency} /> : undefined,
      cats:
        scored.length > 0
          ? {
              data: scored.map((g, k) => ({
                label: goalLabels[k],
                value: Math.round((g.progressPct as number) * 1000) / 10,
                full: g.name,
                mark: scheduleMark(g),
                note: bulletWords(g, ctx.currency),
              })),
              // A bullet bar: the tick per goal, and the goal's own target as the 100% rule.
              markLabel: 'where the schedule says it should be by now',
              refs: [{ y: 100, label: 'the target' }],
              xLabel: 'goal',
              yLabel: '% of target',
              unit: 'per cent of its own target',
              format: (v: number) => `${v.toFixed(1)}%`,
            }
          : undefined,
      table: {
        cols: [
          { key: 'goal', label: 'Goal' },
          { key: 'now', label: 'Now', numeric: true },
          { key: 'target', label: 'Target', numeric: true },
          { key: 'by', label: 'By' },
        ],
        rows: reg.goals.map((g) => ({
          key: g.id,
          cells: [
            g.name,
            g.unreadable ? EM : inUnit(g.current, g.unit, ctx.currency, g.metricKey),
            inUnit(g.target, g.unit, ctx.currency, g.metricKey),
            g.deadline ? deadlineWords(g.deadline) : EM,
          ],
        })),
      },
      figures,
      notes: [
        ctx.goals
          ? null
          : 'The desk is not wired on this rendering, so this cutting is read-only here.',
        withheld > 0
          ? `${countOf(withheld, 'goal’s reading is', 'goals’ readings are')} written for owners and managers, so ${withheld === 1 ? 'it is' : 'they are'} neither drawn nor counted on pace.`
          : null,
        reg.withheld > 0
          ? `${countOf(reg.withheld, 'goal is', 'goals are')} about the till, money or suppliers, kept to owners and managers. Nothing about ${reg.withheld === 1 ? 'it' : 'them'} is claimed here.`
          : null,
        'Every figure is this house against its own baseline. No other restaurant’s books are in it.',
      ].filter((n): n is string => n !== null),
      basis: reg.basis,
    };
  },
});

/** The icon the desk answers to, exported so the page can label its section. */
export const GoalsIcon = Target;
