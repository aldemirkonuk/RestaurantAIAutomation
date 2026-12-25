/**
 * One recommendation. Closed, it is one line: what to do and the figure the
 * rule states. Open, it is the evidence, the facts, and every other control.
 * Under Details: why it follows, the rule, the assignment, the feedback and
 * the sealed "rule off".
 *
 * Standing is the first time the rule was SHOWN (`recommendation_impressions`),
 * and the row says which clock it read. A dismissal is a standing instruction,
 * so it asks a reason and a scope first, and only ever sends the gateway's keys.
 */

import { ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ActButton, HoldToApprove } from '@/components/mudavym';
import { RcAct } from './RcAct';
import { Collapse } from '@/components/mudavym/Collapse';
import { Why } from '@/components/mudavym/Why';
import AccountSheet from './AccountSheet';
import {
  DISMISS_CHOICES,
  EM,
  SCOPE_ORDER,
  SNOOZE_CHOICES,
  STAKE_LABEL,
  STANDING_BASIS,
  dateOfGrain,
  dismissalSentence,
  NOT_NOW_DAYS,
  NOT_YOUR_ACT_SAID,
  firingOf,
  fmtDay,
  fmtWakes,
  heldBy,
  readKey,
  receiptFor,
  scopeLabel,
  scopePromise,
  stakeFilingOf,
  stakeInSentence,
  standingOf,
  urgencyLabel,
  type DismissChoiceId,
  type SuppressionScope,
} from './rec-format';
import {
  CUTTING_BASIS_WORDS,
  METRICS,
  PERIOD_LABEL,
  UNIT_SUFFIX,
  cuttingFor,
  deadlineFor,
  goalOfferFor,
  landingWords,
  toStored,
  type GoalPeriod,
  type GoalPlan,
  type MetricKey,
  type MetricUnit,
} from './rec-forward';
import type { GoalScenario, GoalScenarioBook } from '@/hooks/useGoalScenarios';
import type { ShellRole } from '@/lib/mudavym/rooms';
import {
  DAYBOOK_LANDING,
  daybookHref,
  type DayBookDraft,
  type GoalSlip,
} from './rec-daybook';
import { ACT_LABEL, ACT_SAY, actOf } from './rec-docket';
import { glanceFor, readFromStamp } from './rec-glance';
import { WhoTakesThisPopover } from './WhoTakesThisPopover';
import type {
  DismissChoice,
  EntryVM,
  ExclusionsVM,
  GoalRow,
  GoalWrite,
  GoalsVM,
  Leaf,
  TeamOption,
} from './useRecommendationsNextData';

/**
 * The dismiss list (ADR 0191 round 3): four choices, and two of them are not
 * dismissals — "Already handled" is recorded as done and "Not right now"
 * hides it from this person alone (`DISMISS_CHOICES`).
 */
const CHOICES = DISMISS_CHOICES;

/** The snooze vocabulary — shared with the catalogue (`rec-format.ts`). */
const SNOOZES = SNOOZE_CHOICES;

export interface EntryProps {
  entry: EntryVM;
  leaf: Leaf;
  focused: boolean;
  selected: boolean;
  /** Whether the row is open: the evidence and the other controls show. */
  open: boolean;
  onToggleOpen: () => void;
  /** The first thing to do: its finding and its main action show while closed. */
  lead?: boolean;
  /** Whether the details inside the open row show. */
  expanded: boolean;
  team: TeamOption[] | null | undefined;
  /** The day-exclusion store, so the sheet can offer — or refuse — that choice. */
  exclusions: ExclusionsVM | undefined;
  /**
   * Whether this person may rule a day out of the analysis — owners and
   * managers (OPS-04, 2026-10-07). Anyone else is not offered "Also exclude
   * this day"; the sheet says whose it is instead.
   */
  canRuleOutDays: boolean;
  /** The `d` key asked for this entry's dismissal sheet. */
  openDismiss: boolean;
  onDismissOpened: () => void;
  onToggleExpand: () => void;
  onToggleSelect: () => void;
  /**
   * The hand-off: open the page where the work is done. Records NOTHING here
   * (sketch 122 Q2, the founder 2026-09-25, round 5: "A hand-off that only
   * opens another page records nothing").
   */
  onAct: () => void;
  /**
   * *Brief the floor* only — the self-contained act: the tap IS the act, so
   * it is recorded at once, stays standing, and is undone from the note line
   * (ADR 0112 F10 amended, sketch 122 Q2). `true` stamps, `false` takes back.
   */
  onBrief?: (on: boolean) => void;
  /** The masthead's suggestion asked for this entry's goal sheet. */
  openGoal?: boolean;
  onGoalOpened?: () => void;
  onDismiss: (choice: DismissChoice) => void;
  /**
   * Snooze for `days`. `forWhom: 'me'` hides it from this person alone;
   * `'house'` from everyone — owners and managers only (founder, round 3:
   * a staff snooze is "Only them").
   */
  onSnooze: (days: number, label: string, forWhom: 'me' | 'house') => void;
  /** End this person's own snooze on the entry (Snoozed leaf, personal rows). */
  onWake?: () => Promise<boolean | void> | void;
  onPin: () => void;
  onRate: (value: 'helpful' | 'not_helpful') => void;
  onDone: () => void;
  onRestore: () => Promise<boolean | void> | void;
  onAssign: (member: TeamOption | null) => void;
  onWantTeam: () => void;
  /** The tenant's live goals — undefined not asked, null unreadable, [] none. */
  goals: GoalsVM;
  /**
   * The book of goal scenarios (ADR 0120) — undefined not read yet, null
   * unreadable. It carries no tenant data, so a failure here costs the manager
   * a browsing aid and nothing else; the sheet says so in one line.
   */
  scenarios: GoalScenarioBook | null | undefined;
  onWantGoals: () => void;
  onMakeGoal: (input: {
    name: string;
    metricKey: string;
    targetValue: number;
    direction: 'at_least' | 'at_most';
    period: string;
    deadline: string;
    sourceRuleKey?: string;
  }) => Promise<GoalWrite>;
  onSeeInReports: (href: string) => void;
  /**
   * *Schedule it* only — the day-book draft for this entry, or null.
   *
   * Built by the page (`rec-daybook.ts`) because the date it opens on is the
   * ribbon's selection, which the entry cannot see. Null on every entry that
   * is not a calendar act; the control does not exist rather than being drawn
   * dark, because "you could put this on a day" is true of nothing in the
   * other sections.
   */
  daybook?: { draft: DayBookDraft; basis: string | null } | null;
  onDayBook?: (href: string) => void;
  /**
   * *Goals slipping* only — where the goal is read, and the levers the rule
   * names. `levers: null` means the goal list could not be read, which is not
   * the same as "no levers" and is said in `words`.
   */
  goalSlip?: { slip: GoalSlip; levers: EntryVM[] | null; words: string } | null;
  /**
   * The whole loaded book, so a subject's account sheet (sketch 120 item 4)
   * can count sibling entries on the same subject without a second fetch.
   * Only read when `entry.subject` is set — today that is two rules.
   */
  siblings: EntryVM[];
  /**
   * Whether this person may dismiss or return a WHOLE rule (founder,
   * 2026-09-21: owner/manager only, audited everywhere). Staff keep this
   * finding and this subject; the whole rule is not offered to them.
   */
  canActRuleWide: boolean;
  /**
   * Whether this person may snooze for EVERYONE — owners and managers (ADR
   * 0191 round 3). Anyone else's snooze hides the entry from them alone.
   */
  canSnoozeForEveryone: boolean;
  /**
   * This person's role in this house, as the shell reads it (`normalRole`).
   * Founder item 87 (OD-176): a hand into a room the role cannot open — today
   * Promotions, for staff — reads "A manager’s, in Promotions" and draws no
   * Act control. Null fails closed, as staff.
   */
  role: ShellRole;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rc-fact">
      <div className="rc-micro">{label}</div>
      <div>{children}</div>
    </div>
  );
}

function Quiet({
  children,
  onClick,
  pressed,
}: {
  children: ReactNode;
  onClick: () => void;
  pressed?: boolean;
}) {
  return (
    <button type="button" className="rc-quiet" onClick={onClick} aria-pressed={pressed}>
      {children}
    </button>
  );
}

/**
 * What this entry can actually be silenced BY.
 *
 * A scope the entry cannot support is not offered. A rule that names no
 * weekday cannot be silenced "for Wednesdays", and a rule that names no period
 * cannot be silenced "for this day" — offering either would be the fake
 * control the house rule forbids, and would quietly store a wider silence than
 * the manager agreed to. The gateway has already resolved this: it sends the
 * three keys, and `keys.insight === keys.rule` is exactly the case where the
 * narrow choice does not exist.
 */
function scopesFor(e: EntryVM): SuppressionScope[] {
  const keys = e.suppression?.keys;
  if (!keys) return ['rule'];
  // Walk WIDEST first. Two scopes that resolve to the same key are the same
  // instruction, and the honest name for it is the wider one: a rule naming no
  // weekday collapses all three keys to the bare rule key, and calling that
  // "this exact finding" would promise a narrow silence while storing a total
  // one. Then restore the reading order (narrowest first) so the default stays
  // the narrowest choice the entry can actually support.
  const seen = new Set<string>();
  const kept = new Set<SuppressionScope>();
  for (const s of [...SCOPE_ORDER].reverse()) {
    if (seen.has(keys[s])) continue;
    seen.add(keys[s]);
    kept.add(s);
  }
  return SCOPE_ORDER.filter((s) => kept.has(s));
}

/**
 * The goal sheet — the second of the page's two "asks before it acts" panels.
 *
 * A goal is a standing target a house is later judged against, so, like the
 * dismissal sheet, it states everything it is about to write BEFORE it writes
 * it: the metric and why that metric, the direction, the period, the deadline,
 * and the fact that the deadline can never be changed afterwards. The one
 * field it will not fill is the target — the rule states a gap, not a number a
 * house should be held to, and inventing one would be exactly the fabricated
 * figure this page exists to refuse.
 */
function GoalSheet({
  plan,
  goals,
  scenarios,
  ruleKey,
  watching,
  onCancel,
  onWrite,
}: {
  plan: GoalPlan;
  goals: GoalsVM;
  scenarios: GoalScenarioBook | null | undefined;
  /** The rule this goal will record as its source. */
  ruleKey: string;
  /** Live goals that already name THIS rule as their source. */
  watching: GoalRow[];
  onCancel: () => void;
  onWrite: (input: {
    name: string;
    metricKey: string;
    targetValue: number;
    direction: 'at_least' | 'at_most';
    period: string;
    deadline: string;
    sourceRuleKey?: string;
  }) => Promise<GoalWrite>;
}) {
  const [name, setName] = useState(plan.name);
  const [typed, setTyped] = useState('');
  const [period, setPeriod] = useState<GoalPeriod>(plan.period);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /**
   * A scenario chosen from the book INSTEAD of this rule's own measure
   * (ADR 0120). `null` is the default and the common case: the rule already
   * knows which figure its prescription moves, and the book is here for the
   * manager who wants to be held to something else.
   */
  const [swap, setSwap] = useState<GoalScenario | null>(null);

  /**
   * What this sheet is about to write, after the swap.
   *
   * `held` is deliberately derived rather than stored in state: a scenario and
   * a plan disagree about four fields at once, and two sources of truth for
   * "which metric" is how a sheet ends up writing one figure while promising
   * another.
   *
   * A scenario naming a metric this page does not carry is REFUSED rather than
   * coerced — that is the two catalogues having drifted, and the honest
   * rendering of a drift is a sentence, never a silently different write.
   */
  const held = useMemo(() => {
    if (!swap || swap.metricKey === null) return { plan, drift: null as string | null };
    const key = swap.metricKey as MetricKey;
    const metric = METRICS[key];
    if (!metric)
      return {
        plan,
        drift: `The book named the measure “${swap.metricKey}”, which this page does not carry. Nothing was swapped — the two catalogues have drifted, which is worth reporting.`,
      };
    return {
      plan: {
        ...plan,
        metricKey: key,
        metricLabel: metric.label,
        unit: metric.unit as MetricUnit,
        direction: swap.direction,
        basis: swap.question,
      },
      drift: null,
    };
  }, [swap, plan]);

  const effective = held.plan;
  /**
   * A goal made from an entry records the rule it came from. Swapped onto a
   * different figure, it no longer does: `source_rule_key` is what makes the
   * "this entry is being watched" line trustworthy, and a goal on wine revenue
   * claiming to watch a purchasing rule would make that line a guess. So the
   * provenance is dropped, and the sheet says it is being dropped.
   */
  const keepsProvenance = effective.metricKey === plan.metricKey;

  const deadline = useMemo(() => deadlineFor(period), [period]);
  const value = Number(typed);
  const usable = typed.trim() !== '' && Number.isFinite(value) && value > 0;

  /** Choosing from the book fills three fields and never the target. */
  const chooseScenario = (s: GoalScenario | null) => {
    setSwap(s);
    setRefusal(null);
    if (!s || s.metricKey === null) {
      setName(plan.name);
      setPeriod(plan.period);
      return;
    }
    setName(s.name);
    // The book offers quarters; this sheet offers a week or a month, because
    // `deadlineFor` only mints those two. A quarter scenario keeps the period
    // the manager already has, and the reading below says so.
    if (s.period === 'week' || s.period === 'month') setPeriod(s.period);
  };

  /**
   * Two different warnings, because they are two different facts.
   *
   * `watching` is a goal that names THIS RULE as its source — the exact
   * duplicate, and now sayable: until migration `20260903161000`
   * `analytics_goals` recorded no provenance at all, so the strongest true
   * statement was the weaker one below.
   *
   * `sameMetric` is a live target on the same FIGURE from anywhere — a hand-set
   * goal, or another rule that lands on the same metric. It is still worth
   * saying, and it is still only a match on the figure.
   */
  const sameMetric = Array.isArray(goals)
    ? goals.filter((g) => g.metricKey === effective.metricKey && g.sourceRuleKey !== ruleKey)
    : [];

  return (
    <div className="rc-menu rc-sheet" role="group" aria-label="Make this a goal">
      <p className="rc-sheet-title">Make this a goal</p>

      {/*
        THE BOOK, above the measure. The founder, 2026-09-04: "we're going to
        create possible analytic scenarios a restaurant might set as a goal."
        On this page the measure is already chosen — the rule knows what its own
        prescription moves — so the book is an override, not the starting point,
        and it says what it costs: a goal held on a different figure stops
        recording which entry it came from.
      */}
      <div className="rc-sheet-block">
        <label className="rc-field">
          <span className="rc-micro">Start from a scenario</span>
          {scenarios === undefined ? (
            <p className="rc-why">Reading the book of scenarios{EM}</p>
          ) : scenarios === null ? (
            <p className="rc-why" role="status" data-testid="rc-scenarios-unread">
              The book of scenarios could not be read, so this entry&rsquo;s own measure is the
              only one offered. Nothing about the goal below is affected.
            </p>
          ) : (
            <select
              value={swap?.id ?? ''}
              aria-label="Start from a scenario"
              onChange={(ev) =>
                chooseScenario(
                  scenarios.scenarios.find((sc) => sc.id === ev.target.value) ?? null,
                )
              }
            >
              <option value="">This entry&rsquo;s own measure: {plan.metricLabel}</option>
              <optgroup label="Held on the figures this engine scores">
                {scenarios.scenarios
                  .filter((sc) => sc.servable)
                  .map((sc) => (
                    <option key={sc.id} value={sc.id}>
                      {sc.name}
                    </option>
                  ))}
              </optgroup>
              <optgroup label="Not held yet — the measure does not exist">
                {scenarios.scenarios
                  .filter((sc) => !sc.servable)
                  .map((sc) => (
                    <option key={sc.id} value={sc.id} disabled>
                      {sc.name}
                    </option>
                  ))}
              </optgroup>
            </select>
          )}
        </label>
        {held.drift && (
          <p className="rc-said" role="alert" data-testid="rc-scenario-drift">
            {held.drift}
          </p>
        )}
        {swap && scenarios && (
          <div data-testid="rc-scenario-reading">
            {swap.range.kind === 'published' ? (
              <p className="rc-why">
                What operators publish: {swap.range.words}{' '}
                <a href={swap.range.url} target="_blank" rel="noreferrer noopener">
                  {swap.range.source}
                </a>
                , {swap.range.published}. {swap.range.caveat}
              </p>
            ) : (
              <p className="rc-why">
                No operator source publishes a range for this. {swap.range.why}
              </p>
            )}
            <p className="rc-why">{scenarios.caveat}</p>
            {swap.period === 'quarter' && (
              <p className="rc-why">
                The book reads this one over a quarter. This sheet only mints a week or a
                month, so the period below is the one you choose.
              </p>
            )}
            {!keepsProvenance && (
              <p className="rc-said" data-testid="rc-scenario-drops-source">
                Held on {effective.metricLabel} instead of {plan.metricLabel}, this goal will
                not record which entry it came from {EM} so this entry will not show as
                watched, and the duplicate warnings below are about the new figure.
              </p>
            )}
          </div>
        )}
      </div>

      <div className="rc-sheet-block">
        <span className="rc-micro">Held on</span>
        <p className="rc-plain">
          <span className="rc-num">{effective.metricLabel}</span> ·{' '}
          {effective.direction === 'at_most' ? 'at most' : 'at least'} your target
        </p>
        <p className="rc-why">{effective.basis}</p>
      </div>

      <div className="rc-sheet-block">
        <label className="rc-field">
          <span className="rc-micro">What to call it</span>
          <input
            type="text"
            value={name}
            aria-label="Goal name"
            onChange={(ev) => setName(ev.target.value)}
          />
        </label>
      </div>

      <div className="rc-sheet-block">
        <label className="rc-field">
          <span className="rc-micro">
            The target ({UNIT_SUFFIX[effective.unit]})
          </span>
          <input
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={typed}
            aria-label={`Target in ${UNIT_SUFFIX[effective.unit]}`}
            onChange={(ev) => {
              setTyped(ev.target.value);
              setRefusal(null);
            }}
          />
        </label>
        <p className="rc-why">
          The rule states a gap, not a target {EM} Mudavym will not invent the
          number your house is held to.
          {effective.unit === 'percent' && usable
            ? ` Stored as ${toStored('percent', value)}, because the engine keeps a rate as a fraction.`
            : ''}
        </p>
      </div>

      <div className="rc-sheet-block">
        <span className="rc-micro">Over</span>
        <div className="rc-scopes" role="radiogroup" aria-label="The goal's period">
          {(['week', 'month'] as GoalPeriod[]).map((p) => (
            <label key={p} className="rc-scope">
              <input
                type="radio"
                name={`period-${effective.metricKey}`}
                value={p}
                checked={period === p}
                onChange={() => setPeriod(p)}
              />
              <span>{PERIOD_LABEL[p]}</span>
            </label>
          ))}
        </div>
        <p className="rc-why">
          Due <span className="rc-num">{fmtDay(deadline)}</span>. A deadline cannot be
          changed afterwards {EM} the gateway’s only goal write after creation moves its
          status, nothing else. The period the entry suggested came from its urgency;
          “tonight” is a window for acting, not one a figure can be read over.
        </p>
      </div>

      <div className="rc-sheet-block">
        {goals === undefined ? (
          <p className="rc-why">Reading your goals…</p>
        ) : goals === null ? (
          <p className="rc-why" role="status">
            Your goals could not be read, so this may duplicate one you already have.
            The write below still works.
          </p>
        ) : (
          <>
            {watching.length > 0 && (
              <p className="rc-why" data-testid="rc-goal-watching">
                This entry is already being watched:{' '}
                {watching.map((g) => `“${g.name}”`).join(', ')}
                {watching[0].deadline ? `, due ${fmtDay(watching[0].deadline)}` : ''}. A second
                goal from the same rule would hold your house to the same thing twice.
              </p>
            )}
            {sameMetric.length > 0 ? (
              <p className="rc-why" data-testid="rc-goal-duplicate">
                You also hold {sameMetric.length === 1 ? 'a goal' : `${sameMetric.length} goals`}{' '}
                on {effective.metricLabel}: {sameMetric.map((g) => `“${g.name}”`).join(', ')}. That
                is a match on the figure, not on this entry.
              </p>
            ) : (
              watching.length === 0 && (
                <p className="rc-why">No live goal is held on {effective.metricLabel} today.</p>
              )
            )}
          </>
        )}
      </div>

      {refusal && (
        <p className="rc-said" role="alert" data-testid="rc-goal-refusal">
          {refusal}
        </p>
      )}

      <div className="rc-row">
        <ActButton
          tone="none"
          className="rc-act"
          state={busy ? 'busy' : refusal ? 'failed' : 'idle'}
          busyLabel="Setting it"
          failedLabel="Not set"
          disabled={!usable && !busy}
          onClick={async () => {
            if (!usable) return;
            setBusy(true);
            setRefusal(null);
            const res = await onWrite({
              name: name.trim() || effective.name,
              metricKey: effective.metricKey,
              targetValue: toStored(effective.unit, value),
              direction: effective.direction,
              period,
              deadline,
              // The provenance the goal keeps. It is the entry's own rule key,
              // never a suppression key — the gateway refuses anything that is
              // not a rule it evaluates, which is what makes the watched state
              // below trustworthy rather than a hopeful string match.
              //
              // Dropped when the manager swapped the measure from the book: a
              // goal on a different figure is not this rule's goal, and saying
              // it is would make the "being watched" line above a guess. The
              // sheet states the loss before the button is pressed.
              ...(keepsProvenance ? { sourceRuleKey: ruleKey } : {}),
            });
            setBusy(false);
            if (!res.ok) setRefusal(res.message);
          }}
        >
          Set the goal
        </ActButton>
        <Quiet onClick={onCancel}>Not now</Quiet>
        {!usable && (
          <span className="rc-said">
            Type a target above {EM} the gateway refuses anything at or below zero.
          </span>
        )}
      </div>
    </div>
  );
}

export default function Entry(props: EntryProps) {
  const { entry: e, leaf, focused, selected, expanded, team, open, lead = false } = props;
  const bodyId = useId();
  const glance = useMemo(() => glanceFor(e), [e]);
  const readFrom = readFromStamp(e.recommendation);
  /** The control the assignment popover hangs off. */
  const assignRef = useRef<HTMLButtonElement | null>(null);
  const [menu, setMenu] = useState<
    'dismiss' | 'snooze' | 'assign' | 'goal' | 'daybook' | 'account' | null
  >(null);
  const rootRef = useRef<HTMLElement | null>(null);

  /* ── the two forward doors, resolved from the rule alone ──────────────── */
  const forward = { ruleKey: e.ruleKey, category: e.category, urgency: e.urgency, subject: e.subject };
  const goalOffer = useMemo(() => goalOfferFor(forward), [e.ruleKey, e.urgency, e.subject]); // eslint-disable-line react-hooks/exhaustive-deps
  const cutting = useMemo(() => cuttingFor(forward), [e.ruleKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Why a follow control cannot run, in short; the full reason is under "What these buttons do". */
  const followRefused = [
    goalOffer.kind === 'refused'
      ? e.ruleKey.startsWith('goal_behind')
        ? 'This is already about a goal.'
        : 'No goal can be held on this.'
      : null,
    cutting.kind === 'refused' ? 'No report draws this.' : null,
  ]
    .filter(Boolean)
    .join(' ');

  /** Where the docket files this entry, and the sentence it was read from. */
  const filing = useMemo(() => actOf(e.ruleKey), [e.ruleKey]);
  /** Where the register files it, and why — the rule's words or its category (ADR 0288). */
  const register = useMemo(() => stakeFilingOf(e.ruleKey, e.category), [e.ruleKey, e.category]);

  /**
   * Live goals that name THIS rule as their source — the watched state.
   *
   * A goal with `source_rule_key = null` was set by hand and watches nothing;
   * matching on the metric instead would call an owner's own typed target a
   * watch on a rule they never saw.
   */
  const watching = useMemo(
    () =>
      Array.isArray(props.goals)
        ? props.goals.filter((g) => g.sourceRuleKey === e.ruleKey)
        : [],
    [props.goals, e.ruleKey],
  );

  const receipt = useMemo(
    () => receiptFor(e, watching.length > 0, filing.act === 'floor'),
    [e, watching.length, filing.act],
  );

  /* ── the dismissal sheet's own state ──────────────────────────────────── */
  // A scope whose key is the rule's own bare key silences the WHOLE rule —
  // an owner/manager act (founder, 2026-09-21). For staff it is not offered;
  // a rule that names no subject and no period then has no scope left, and
  // the sheet says so instead of drawing a control the gateway would refuse.
  const { canActRuleWide } = props;
  const allScopes = useMemo(() => scopesFor(e), [e]);
  const scopes = useMemo(
    () =>
      canActRuleWide
        ? allScopes
        : allScopes.filter(
            (s) => (e.suppression?.keys[s] ?? e.ruleKey) !== (e.suppression?.keys.rule ?? e.ruleKey),
          ),
    [allScopes, canActRuleWide, e],
  );
  const wholeRuleOnly = scopes.length === 0;
  const [reason, setReason] = useState<DismissChoiceId | null>(null);
  /** What the picked choice records — only a real dismissal asks a scope. */
  const records = CHOICES.find((c) => c.id === reason)?.records ?? null;
  const dismissing = records === null || records === 'dismissed';
  const [scope, setScope] = useState<SuppressionScope>(scopes[0] ?? 'insight');
  const [alsoExclude, setAlsoExclude] = useState(false);
  useEffect(() => {
    // Opening the sheet always starts from the founder's default — the exact
    // finding — never from whatever was chosen last time.
    if (menu === 'dismiss') {
      setReason(null);
      setScope(scopes[0] ?? 'insight');
      setAlsoExclude(false);
    }
  }, [menu, scopes]);

  // The keyboard shortcut opens the sheet; it never dismisses. A dismissal
  // now carries a scope, and a keystroke cannot choose one for the manager.
  const { openDismiss, onDismissOpened } = props;
  useEffect(() => {
    if (!openDismiss) return;
    setMenu('dismiss');
    onDismissOpened();
  }, [openDismiss, onDismissOpened]);

  // The masthead's "Set a goal →" (sketch 122 direction B) opens THIS entry's
  // own goal sheet — the same sheet, target blank, never a second form.
  const { openGoal, onGoalOpened, onWantGoals } = props;
  useEffect(() => {
    if (!openGoal) return;
    if (goalOffer.kind === 'plan') {
      onWantGoals();
      setMenu('goal');
    }
    onGoalOpened?.();
  }, [openGoal, onGoalOpened, onWantGoals, goalOffer.kind]);

  /** Sketch 122 Q7, "Keep both verbs": the floor's act is done now, here. */
  const briefs = filing.act === 'floor' && !!props.onBrief;
  /** Whose hand the work is in for this person (founder item 87, OD-176). */
  const held = heldBy(e.hand, props.role);

  const day = dateOfGrain(e.periodKey);
  /** This entry's firing, when its rule names no subject and no period. */
  const firing = firingOf(e.periodKey);
  const exclusions = props.exclusions;
  const canExclude = !!day && exclusions?.readable === true && props.canRuleOutDays;

  useEffect(() => {
    const node = rootRef.current;
    // jsdom (and any engine without the CSSOM view module) has no
    // scrollIntoView — keyboard navigation must still work there.
    if (focused && typeof node?.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' });
  }, [focused]);

  useEffect(() => {
    if (!menu) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setMenu(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu]);

  const stood = standingOf(e);
  const standing = leaf === 'snoozed' ? fmtWakes(e.snoozeUntil) : stood.text;
  const live = leaf === 'standing';
  /** On the dismissed/history leaves the row's own key IS the stored silence. */
  const silenced = leaf === 'dismissed' || leaf === 'history';

  const observation = (
    <p className="rc-obs">{e.observation || 'This entry carries no stored observation.'}</p>
  );

  /** The one main action. Nothing at all when the work is not this person's (OD-176). */
  const mainAction = !live ? null : briefs ? (
    <button
      type="button"
      className="rc-act"
      aria-pressed={e.acted}
      data-testid="rc-brief"
      onClick={() => props.onBrief?.(!e.acted)}
    >
      {e.acted ? 'Briefed' : 'Mark as briefed'}
    </button>
  ) : held.yours ? (
    <button type="button" className="rc-act" onClick={props.onAct}>
      {e.hand.label} →
    </button>
  ) : null;

  const handoffWords = !held.yours
    ? `${briefs ? 'The tap is the briefing: it is recorded at once, stays standing, and can be undone for a few seconds. ' : ''}The work is done in ${e.hand.where}, which only ${held.opens} can open ${EM} this card keeps you informed, and nothing here sends you there.`
    : briefs
      ? `The tap is the briefing: it is recorded at once, stays standing, and can be undone for a few seconds. “${e.hand.label}” opens ${e.hand.where} and records nothing.`
      : (e.hand.href ?? '').includes('draft=1')
        ? `Opens ${e.hand.where} to draft it by hand ${EM} nothing is recorded here, and the order is sealed there with the hold.`
        : `Opens ${e.hand.where} ${EM} nothing is recorded here until the work is done there.`;
  const handoff = (
    <p className="rc-said rc-handoff" data-testid="rc-handoff">
      {handoffWords}
    </p>
  );

  return (
    <article
      ref={rootRef}
      id={`rc-entry-${e.ruleKey}`}
      data-testid="rc-entry"
      data-key={e.ruleKey}
      className="rc-entry"
      data-lead={lead ? 'true' : undefined}
      data-open={open ? 'true' : undefined}
      data-focused={focused ? 'true' : undefined}
      data-selected={selected ? 'true' : undefined}
    >
      <h3 className="rc-row-h">
        <button
          type="button"
          className="rc-toggle"
          data-testid="rc-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={props.onToggleOpen}
        >
          <span className="rc-glance">
            <span className="rc-stamps">
              {lead && <span className="rc-micro rc-micro-seal">Do this first</span>}
              <span className="rc-micro" data-urgency={e.urgency === 'now' ? 'now' : undefined}>
                {urgencyLabel(e.urgency)}
              </span>
              {readFrom && (
                <span className="rc-micro" data-testid="rc-read-from">
                  {readFrom}
                </span>
              )}
              {e.pinned && <span className="rc-micro">Pinned</span>}
              {e.acted && <span className="rc-micro rc-micro-seal">{filing.act === 'floor' ? 'Briefed' : 'Acted'}</span>}
              {watching.length > 0 && (
                <span className="rc-micro" data-testid="rc-watched-stamp">
                  Watched
                </span>
              )}
              {e.assignedName && <span className="rc-micro">{e.assignedName}</span>}
              {selected && <span className="rc-micro">Selected</span>}
            </span>
            <span className="rc-title-line">{glance.title}</span>
          </span>
          {glance.worth && (
            <span className="rc-worth" data-testid="rc-worth">
              <span className="rc-num">{glance.worth.value}</span> <span className="rc-micro">{glance.worth.label}</span>
            </span>
          )}
          <span className="rc-chev" data-open={open} aria-hidden="true" />
        </button>
      </h3>

      {lead && (
        <div className="rc-lead">
          {observation}
          {mainAction && <div className="rc-controls">{mainAction}</div>}
          {live && !mainAction && !open && (
            <p className="rc-said" data-testid="rc-lead-held">
              {held.words}
            </p>
          )}
        </div>
      )}

      <div id={bodyId}>
      <Collapse open={open} unmountWhenClosed>
      <div className="rc-body">
        {!lead && observation}

        {e.recommendation ? (
          <p className="rc-do">{e.recommendation}</p>
        ) : (
          <p className="rc-do-none">
            No action was stored with this entry {EM} it was filed from a snapshot.
          </p>
        )}

        <div className="rc-facts">
          {!glance.worth && <Fact label="What it is worth">The rule gives no figure</Fact>}
          <Fact label="Would change">{STAKE_LABEL[e.stake]}</Fact>
          <Fact label="Whose hand">{held.words}</Fact>
          <Fact label={leaf === 'snoozed' ? 'Wakes' : 'Standing'}>
            <span className="rc-num" title={leaf === 'snoozed' ? undefined : STANDING_BASIS[stood.basis]}>
              {standing}
            </span>
            {leaf !== 'snoozed' && (
              <span className="rc-basis">{STANDING_BASIS[stood.basis]}</span>
            )}
          </Fact>
        </div>

        {/* what a dismissal actually silenced, read back from the stored key */}
        {silenced && e.status === 'dismissed' && (
          <p className="rc-said rc-silenced" data-testid="rc-silenced">
            {dismissalSentence(e.ruleKey)}{' '}
            {readKey(e.ruleKey).subject
              ? 'Put it back below to see it again.'
              : 'Put it back below to hear from this rule again.'}
          </p>
        )}

        {/*
          THE RECEIPT (sketch 120 item 3) — what this entry's stored state
          actually says, under every act: acted, snoozed, ruled off, watched,
          pinned. Read from the entry itself, so it is true after a reload,
          not only in the second after the click. The dismissed/history
          leaves keep their own fuller sentence above rather than this one.
        */}
        {!silenced && receipt.length > 0 && (
          <p className="rc-said rc-receipt" data-testid="rc-receipt">
            {receipt.join(' ')}
          </p>
        )}

        {live ? (
          <>
            <div className="rc-controls" role="group" aria-label="Do it">
              {!lead && mainAction}
              {briefs && held.yours && <Quiet onClick={props.onAct}>{e.hand.label} →</Quiet>}
              {props.daybook && (
                <Quiet
                  onClick={() => setMenu(menu === 'daybook' ? null : 'daybook')}
                  pressed={menu === 'daybook'}
                >
                  Put it on the day-book
                </Quiet>
              )}
              {props.goalSlip && (
                <Quiet onClick={() => props.onSeeInReports(props.goalSlip!.slip.href)}>
                  See where the goal stands
                </Quiet>
              )}
            </div>
            <div className="rc-controls" role="group" aria-label="Set it aside">
              <Quiet onClick={() => setMenu(menu === 'snooze' ? null : 'snooze')} pressed={menu === 'snooze'}>
                Snooze
              </Quiet>
              <Quiet onClick={() => setMenu(menu === 'dismiss' ? null : 'dismiss')} pressed={menu === 'dismiss'}>
                Dismiss
              </Quiet>
              <Quiet onClick={props.onPin}>
                {e.pinned ? 'Unpin' : 'Pin'}
              </Quiet>
              <Quiet onClick={props.onToggleSelect}>
                {selected ? 'Unselect' : 'Select'}
              </Quiet>
            </div>
            <div className="rc-controls rc-follow" role="group" aria-label="Follow it">
              {goalOffer.kind === 'plan' ? (
                <Quiet
                  onClick={() => {
                    props.onWantGoals();
                    setMenu(menu === 'goal' ? null : 'goal');
                  }}
                  pressed={menu === 'goal'}
                >
                  Make this a goal
                </Quiet>
              ) : (
                <button
                  type="button"
                  className="rc-dark"
                  disabled
                  title={goalOffer.why}
                  data-testid="rc-goal-dark"
                >
                  Make this a goal
                </button>
              )}
              {cutting.kind === 'cutting' ? (
                <Quiet onClick={() => props.onSeeInReports(cutting.link.href)}>
                  See it in reports
                </Quiet>
              ) : (
                <button
                  type="button"
                  className="rc-dark"
                  disabled
                  title={cutting.why}
                  data-testid="rc-cutting-dark"
                >
                  See it in reports
                </button>
              )}
              {e.subject && (
                <Quiet onClick={() => setMenu(menu === 'account' ? null : 'account')}>
                  Its account
                </Quiet>
              )}
              {followRefused && (
                <span className="rc-basis" data-testid="rc-follow-refused">
                  {followRefused}
                </span>
              )}
            </div>
          </>
        ) : (
          <div className="rc-controls">
            {e.personal ? (
              <>
                <RcAct run={() => props.onWake?.()} doneLabel="Awake" failedLabel="Still snoozed">
                  Wake it for me
                </RcAct>
                <span className="rc-said" data-testid="rc-snoozed-for-you">
                  Snoozed just for you {EM} everyone else still sees it.
                </span>
              </>
            ) : e.ruleWide && e.status === 'dismissed' && !canActRuleWide ? (
              <>
                <button
                  type="button"
                  className="rc-dark"
                  disabled
                  data-testid="rc-restore-dark"
                >
                  Put it back
                </button>
                <span className="rc-said">
                  This dismissal silences the whole rule {EM} only an owner or manager can
                  return it.
                </span>
              </>
            ) : e.undoableByYou === false ? (
              <>
                {/* ADR 0191 round 4, answer 5: staff undo only their own acts. */}
                <button
                  type="button"
                  className="rc-dark"
                  disabled
                  data-testid="rc-restore-not-yours"
                >
                  Put it back
                </button>
                <span className="rc-said">{NOT_YOUR_ACT_SAID}</span>
              </>
            ) : (
              <RcAct run={props.onRestore} doneLabel="Back" failedLabel="Not put back">
                Put it back
              </RcAct>
            )}
          </div>
        )}

        {/*
          The watched state — the thing `source_rule_key` bought.
          Before migration `20260903161000` a goal recorded nothing about where
          it came from, so an entry that had ALREADY been turned into a goal
          looked exactly like one that had not. That is an absence read as
          "nothing has been done about this", which is the fault ADR 0051 names.
        */}
        {watching.length > 0 && (
          <p className="rc-said rc-watched" data-testid="rc-watched">
            This entry is being watched —{' '}
            {watching
              .map(
                (g) =>
                  `goal “${g.name}”${g.deadline ? `, due ${fmtDay(g.deadline)}` : `, with no deadline ${EM} nothing sets a date on it`}`,
              )
              .join('; ')}
            . Progress is read in Reports, against your own numbers.
          </p>
        )}

        {live && !held.yours && handoff}

        {live && (
          <Why label="What these buttons do">
            {held.yours && handoff}
            <p className="rc-said rc-forward-note">
              {goalOffer.kind === 'plan'
                ? `A goal from this entry is held on ${goalOffer.plan.metricLabel}, ${
                    goalOffer.plan.direction === 'at_most' ? 'at most' : 'at least'
                  }.`
                : goalOffer.why}{' '}
              {cutting.kind === 'cutting'
                ? `Reports draws it as “${cutting.link.title}” — ${
                    CUTTING_BASIS_WORDS[cutting.link.basis]
                  }. ${landingWords(cutting.link)}`
                : cutting.why}
            </p>
          </Why>
        )}

        {/*
          THE GOAL THAT IS SLIPPING — where it is read, and the levers named.
          The rule's own sentence points at "the insight feed for this goal's
          category". That phrase is only meaningful because the gateway's
          `SUPPORTED_METRICS` table joins a goal's metric to insight categories
          (`goals.service.ts`); the levers below are ITS mapping applied to the
          entries actually standing, never a list this page wrote.
        */}
        {props.goalSlip && (
          <div className="rc-slip" data-testid="rc-goal-slip">
            <p className="rc-said">{props.goalSlip.words}</p>
            {props.goalSlip.levers && props.goalSlip.levers.length > 0 && (
              <ul className="rc-levers">
                {props.goalSlip.levers.map((l) => (
                  <li key={l.ruleKey}>
                    <span className="rc-num">{l.ruleKey}</span> {l.recommendation}
                  </li>
                ))}
              </ul>
            )}
            <Why label="Where the goal is read">
              <p className="rc-said">{props.goalSlip.slip.landing}</p>
              <p className="rc-said">
                No goal is made from a goal: this entry fired BECAUSE a goal is behind, and a
                second goal on the same target would double-count it. That refusal is the one
                under “Make this a goal” above.
              </p>
            </Why>
          </div>
        )}

        {/*
          THE DAY-BOOK DRAFT. Printed in full before you leave, even though
          the calendar now reads the link and fills the entry itself (see
          `rec-daybook.ts`): a person crossing from one page to another should
          see what is being carried. Everything here is a field, not prose: a
          title, a date, a type from the gateway's own enum, and a note naming
          the rule.
        */}
        {menu === 'daybook' && props.daybook && (
          <div className="rc-menu rc-sheet" role="group" aria-label="Put it on the day-book">
            <p className="rc-sheet-title">Put it on the day-book</p>
            <dl className="rc-draft">
              <dt className="rc-micro">Title</dt>
              <dd>{props.daybook.draft.title}</dd>
              <dt className="rc-micro">Date</dt>
              <dd className="rc-num">{props.daybook.draft.date}</dd>
              <dt className="rc-micro">Type</dt>
              <dd className="rc-num">{props.daybook.draft.type}</dd>
              <dt className="rc-micro">Note</dt>
              <dd>{props.daybook.draft.note}</dd>
            </dl>
            {props.daybook.basis && <p className="rc-said">{props.daybook.basis}</p>}
            <p className="rc-said rc-sheet-promise">{DAYBOOK_LANDING}</p>
            <p className="rc-said">
              The date is the day the strip has selected, or today when nothing is selected.
              This page does not read a weekday out of the rule’s sentence — a value written
              for a reader is not a field — so move it in the calendar if the rule names a
              different day.
            </p>
            <div className="rc-row">
              <button
                type="button"
                className="rc-act"
                onClick={() => props.onDayBook?.(daybookHref(props.daybook!.draft))}
              >
                Open the calendar →
              </button>
              <Quiet onClick={() => setMenu(null)}>Not now</Quiet>
            </div>
          </div>
        )}

        {menu === 'goal' && goalOffer.kind === 'plan' && (
          <GoalSheet
            plan={goalOffer.plan}
            goals={props.goals}
            scenarios={props.scenarios}
            ruleKey={e.ruleKey}
            watching={watching}
            onCancel={() => setMenu(null)}
            onWrite={async (input) => {
              const res = await props.onMakeGoal(input);
              if (res.ok) setMenu(null);
              return res;
            }}
          />
        )}

        {menu === 'account' && e.subject && (
          <AccountSheet entry={e} siblings={props.siblings} onClose={() => setMenu(null)} />
        )}

        {menu === 'dismiss' && (
          <div className="rc-menu rc-sheet" role="group" aria-label="Dismiss this entry">
            <p className="rc-sheet-title">
              {records === 'done'
                ? 'Record it as done'
                : records === 'snoozed_for_you'
                  ? 'Hide it from you, for now'
                  : 'Dismiss it — and never show it again'}
            </p>

            <div className="rc-sheet-block">
              <span className="rc-micro">Why are you dismissing it?</span>
              <div className="rc-row">
                {CHOICES.map((r) => (
                  <Quiet
                    key={r.id}
                    pressed={reason === r.id}
                    onClick={() => setReason(r.id)}
                  >
                    {r.label}
                  </Quiet>
                ))}
              </div>
              {reason && (
                <p className="rc-why" data-testid="rc-choice-note">
                  {CHOICES.find((c) => c.id === reason)?.note}
                </p>
              )}
            </div>

            {dismissing && (wholeRuleOnly ? (
              <div className="rc-sheet-block" data-testid="rc-dismiss-whole-rule-only">
                <p className="rc-why">
                  This rule names no weekday and no date, so dismissing it would silence the
                  whole rule {EM} and only an owner or manager can do that. Snooze it, or rule
                  it off when the work is done.
                </p>
              </div>
            ) : (
            <div className="rc-sheet-block">
              <span className="rc-micro">Never show me…</span>
              <div className="rc-scopes" role="radiogroup" aria-label="What to silence">
                {scopes.map((s) => (
                  <label key={s} className="rc-scope">
                    <input
                      type="radio"
                      name={`scope-${e.ruleKey}`}
                      value={s}
                      checked={scope === s}
                      onChange={() => setScope(s)}
                    />
                    <span>{scopeLabel(s, e.subject, day, firing)}</span>
                  </label>
                ))}
              </div>
              {scopes.length === 1 && allScopes.length === 1 && (
                <p className="rc-why">
                  This rule names no weekday and no date, so there is no narrower
                  silence to offer {EM} dismissing it silences the whole rule.
                </p>
              )}
              {!canActRuleWide && scopes.length < allScopes.length && (
                <p className="rc-why" data-testid="rc-dismiss-rule-withheld">
                  Silencing the whole rule is for an owner or manager {EM} it is filed in the
                  house log.
                </p>
              )}
            </div>
            ))}

            {dismissing && !props.canRuleOutDays && day && (
              <p className="rc-why" data-testid="rc-exclude-withheld">
                Ruling {fmtDay(day)} out of the analysis is for an owner or manager {EM} it changes
                the usual days every recommendation is measured against.
              </p>
            )}

            {dismissing && props.canRuleOutDays && (
            <div className="rc-sheet-block">
              <label className="rc-scope">
                <input
                  type="checkbox"
                  checked={alsoExclude}
                  disabled={!canExclude}
                  onChange={(ev) => setAlsoExclude(ev.target.checked)}
                />
                <span>
                  Also exclude {day ? fmtDay(day) : 'this day'} from the analysis
                </span>
              </label>
              <p className="rc-why">
                {!day
                  ? `This entry names no single day, so there is nothing to exclude ${EM} dismissing it hides the entry only.`
                  : exclusions === undefined
                    ? 'Reading the exclusion list…'
                    : exclusions.readable
                      ? 'A closure or an outage should not drag the average down. Excluding the day stops its numbers counting toward every baseline, on this page and everywhere else.'
                      : `The exclusion store could not be read (${exclusions.problem ?? 'no reason given'}), so this cannot be offered. Dismissing still works.`}
              </p>
            </div>
            )}

            {dismissing && !wholeRuleOnly && (
              <p className="rc-said rc-sheet-promise">
                After this you will not see{' '}
                {scopePromise(
                  scope,
                  e.subject,
                  scope === 'insight' ? day : null,
                  e.ruleKey,
                  scope === 'insight' ? firing : null,
                )}
                . Undo it from History.
              </p>
            )}

            <div className="rc-row">
              {records === 'done' ? (
                <button
                  type="button"
                  className="rc-act"
                  onClick={() => {
                    setMenu(null);
                    props.onDone();
                  }}
                >
                  Record it done
                </button>
              ) : records === 'snoozed_for_you' ? (
                <button
                  type="button"
                  className="rc-act"
                  onClick={() => {
                    setMenu(null);
                    props.onSnooze(NOT_NOW_DAYS, 'until tomorrow', 'me');
                  }}
                >
                  Hide it from me
                </button>
              ) : (
                <button
                  type="button"
                  className="rc-act"
                  disabled={!reason || wholeRuleOnly}
                  onClick={() => {
                    if (!reason || wholeRuleOnly) return;
                    const key = e.suppression?.keys[scope] ?? e.ruleKey;
                    const promise = scopePromise(
                      scope,
                      e.subject,
                      scope === 'insight' ? day : null,
                      e.ruleKey,
                      scope === 'insight' ? firing : null,
                    );
                    setMenu(null);
                    props.onDismiss({
                      reason,
                      scope,
                      key,
                      excludeDate: alsoExclude && canExclude && day ? day : null,
                      said: `Dismissed. You will not see ${promise}.`,
                    });
                  }}
                >
                  Dismiss it
                </button>
              )}
              <Quiet onClick={() => setMenu(null)}>Keep it standing</Quiet>
              {!reason && (
                <span className="rc-said">Pick a reason first {EM} it is stored with the entry.</span>
              )}
            </div>
          </div>
        )}

        {menu === 'snooze' && (
          <div className="rc-menu" role="group" aria-label="Snooze this entry">
            <span className="rc-micro">Put it back on the shelf until…</span>
            <div className="rc-row" role="group" aria-label="Snooze it for you">
              <span className="rc-micro">Just for you</span>
              {SNOOZES.map((s) => (
                <Quiet
                  key={s.id}
                  onClick={() => {
                    setMenu(null);
                    props.onSnooze(s.value, s.label.toLowerCase(), 'me');
                  }}
                >
                  {s.label}
                </Quiet>
              ))}
            </div>
            {props.canSnoozeForEveryone ? (
              <div className="rc-row" role="group" aria-label="Snooze it for everyone">
                <span className="rc-micro">For everyone</span>
                {SNOOZES.map((s) => (
                  <Quiet
                    key={s.id}
                    onClick={() => {
                      setMenu(null);
                      props.onSnooze(s.value, s.label.toLowerCase(), 'house');
                    }}
                  >
                    {s.label}
                  </Quiet>
                ))}
              </div>
            ) : (
              <p className="rc-why" data-testid="rc-snooze-for-everyone-withheld">
                This hides it from you alone {EM} everyone else still sees it. Only an owner or
                manager can snooze it for everyone.
              </p>
            )}
          </div>
        )}

        <div className="mdv-why">
          <button type="button" aria-expanded={expanded} onClick={props.onToggleExpand}>
            Details
            <span aria-hidden="true" data-open={expanded} />
          </button>
        </div>
        <Collapse open={expanded}>
            <div className="rc-workbox">
              <span className="rc-micro">Why this follows</span>
              <p className="rc-prose">
                {e.rationale ??
                  `No rationale was stored with this entry ${EM} the snapshot in the actions table keeps the observation and the action only.`}
              </p>

              {/*
                The docket's filing, and the sentence it was read from. The act
                is a third axis — it agrees with neither the register nor the
                hand on every rule — so the basis is stated rather than assumed.
              */}
              <div className="rc-workblock">
                <span className="rc-micro">Why it is filed under {ACT_LABEL[filing.act]}</span>
                <p className="rc-prose" data-testid="rc-filing-why">{filing.why}</p>
                <p className="rc-prose">{ACT_SAY[filing.act]}</p>
              </div>

              {/*
                The register's filing, said the same way (ADR 0288): by the
                rule's own sentence where it is filed by name, otherwise by the
                category it fell back on — so "Would change" is checkable.
              */}
              <div className="rc-workblock">
                <span className="rc-micro">
                  {e.stake === 'unfiled' ? 'Why it is unfiled' : `Why it would change ${stakeInSentence(e.stake)}`}
                </span>
                <p className="rc-prose" data-testid="rc-register-why">{register.why}</p>
              </div>

              <div className="rc-workblock">
                <span className="rc-micro">The rule that fired</span>
                <p className="rc-num rc-rulekey">{e.ruleKey}</p>
                <p className="rc-said">
                  A deterministic rule, evaluated against your own numbers. No model wrote this
                  sentence.
                </p>
              </div>

              {/* the house's own hand — honestly dark */}
              <div className="rc-workblock">
                <span className="rc-micro">The house’s hand</span>
                <div className="rc-row">
                  <button type="button" className="rc-dark" disabled>
                    Let Mudavym do it
                  </button>
                  <span className="rc-said">
                    Not built: nothing in the gateway can carry out a recommendation on your
                    behalf, with or without permission.
                  </span>
                </div>
              </div>

              {/* assignment — real */}
              <div className="rc-workblock">
                <span className="rc-micro">Assigned to</span>
                <div className="rc-row">
                  <span className="rc-plain">
                    {e.assignedName ?? `nobody ${EM} this entry has no owner`}
                  </span>
                  <button
                    ref={assignRef}
                    type="button"
                    className="rc-quiet"
                    data-testid="who-takes-open"
                    aria-haspopup="dialog"
                    aria-expanded={menu === 'assign'}
                    onClick={() => {
                      props.onWantTeam();
                      setMenu(menu === 'assign' ? null : 'assign');
                    }}
                  >
                    {e.assignedName ? 'Reassign' : 'Assign'}
                  </button>
                  {e.assignedName && <Quiet onClick={() => props.onAssign(null)}>Clear</Quiet>}
                </div>
                {/* THE PICKER IS A POPOVER (census 102; the founder, 2026-09-06).
                    It was an inline list, and the inline list pushed the rest of
                    this work block down at the moment a person was choosing —
                    the fact they were comparing moved under their eyes. Anchored
                    to the control it belongs to, nothing else moves. */}
                <WhoTakesThisPopover
                  open={menu === 'assign'}
                  onClose={() => setMenu(null)}
                  anchorRef={assignRef}
                  team={team}
                  assignedTo={e.assignedTo ?? null}
                  assignedName={e.assignedName ?? null}
                  onPick={(m) => props.onAssign(m)}
                />
              </div>

              {/* feedback — real */}
              <div className="rc-workblock rc-row">
                <span className="rc-micro">Was it worth reading?</span>
                <Quiet onClick={() => props.onRate('helpful')} pressed={e.feedback === 'helpful'}>
                  Worth it
                </Quiet>
                <Quiet
                  onClick={() => props.onRate('not_helpful')}
                  pressed={e.feedback === 'not_helpful'}
                >
                  Not worth it
                </Quiet>
              </div>

              {e.reason && <p className="rc-said rc-workblock">Filed with the reason “{e.reason}”.</p>}

              {/* the seal — the one ceremony on this page */}
              {live && (
                <div className="rc-seal-block">
                  <span className="rc-micro">Rule it off</span>
                  <p className="rc-said">
                    Hold to close the entry: you are asserting the work was done, and it moves
                    to Done.
                  </p>
                  <HoldToApprove
                    onApprove={props.onDone}
                    label="Hold to rule off"
                    approvedLabel="Ruled off"
                  />
                </div>
              )}
            </div>
        </Collapse>
      </div>
      </Collapse>
      </div>
    </article>
  );
}
