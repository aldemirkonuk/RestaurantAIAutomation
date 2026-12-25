/**
 * /recommendations: what should I do next, and what is it worth.
 *
 * The first row is the answer, with its finding and its main action. Every
 * other recommendation is one line, grouped by the act it asks for, and opens
 * to its evidence and its other controls. Goals, the days calendar, the letter
 * and the shortcuts open from More; the register and the day narrow the list
 * from Filter. What the engine could not read is always said on the page, and
 * how the list was made is under the last line.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Popover, SkeletonRows, Sheet, monthOf } from '@/components/mudavym';
import { Collapse } from '@/components/mudavym/Collapse';
import { PageHead } from '@/components/mudavym/PageHead';
import { SlidingPill } from '@/components/mudavym/SlidingPill';
import { Why } from '@/components/mudavym/Why';
import { useReflow } from '@/lib/mudavym/pageMotion';
import { RcAct } from './RcAct';
import Entry from './Entry';
import Ribbon from './Ribbon';
import DigestPost from './DigestPost';
import GoalsMargin from './GoalsMargin';
import LetterDelta from './LetterDelta';
import { quietTierWords, suggestGoal, type GoalSuggestion } from './rec-masthead';
import { useDigestSubscription } from './useDigestSubscription';
import {
  ACT_LABEL,
  ACT_ORDER,
  CHANGE_A_RULE,
  MONEY_WITHHELD_WHY,
  actOf,
  type ActId,
} from './rec-docket';
import { buildDays, posDaysFor, touchesDay } from './rec-days';
import {
  daybookBasis,
  daybookDraftFor,
  goalSlipFor,
  leverWords,
  leversFor,
} from './rec-daybook';
import {
  DISMISS_REASONS,
  EM,
  STAKE_BLURB,
  itemKeyOf,
  STAKE_LABEL,
  STAKE_ORDER,
  URGENCY_RANK,
  stakeInSentence,
  failureSentence,
  fmtDay,
  fmtReadAt,
  heldBy,
  ownRow,
  type StakeId,
} from './rec-format';
import {
  useRecommendationsNextData,
  type DismissChoice,
  type EntryVM,
  type Leaf,
  type TeamOption,
} from './useRecommendationsNextData';
import './rec-next.css';

/** The bulk bar asks the same labelled reason every dismissal carries. */
const BULK_REASONS = DISMISS_REASONS;

const LEAVES: Array<{ id: Leaf; label: string }> = [
  { id: 'standing', label: 'To do' },
  { id: 'snoozed', label: 'Snoozed' },
  { id: 'dismissed', label: 'Dismissed' },
  { id: 'done', label: 'Done' },
  { id: 'history', label: 'History' },
];

const REGISTER_NAME: Record<Leaf, string> = {
  standing: 'the list',
  snoozed: 'the snoozed list',
  dismissed: 'the dismissed list',
  done: 'the done list',
  history: 'the history',
};

const KEYS: Array<[string, string]> = [
  ['j, k', 'next and previous'],
  ['e', 'open the details'],
  ['a', 'act'],
  ['d', 'dismiss'],
  ['s', 'snooze'],
  ['p', 'pin'],
  ['x', 'select'],
  ['← →, ↑ ↓', 'a day or a week, on the calendar'],
  ['Enter, Esc', 'select or clear a day'],
];

/** What More can open beside the list. */
type PanelId = 'goals' | 'days' | 'letters' | 'rules' | 'keys';

const withKey = (set: Set<string>, key: string, on: boolean) => {
  const n = new Set(set);
  if (on) n.add(key);
  else n.delete(key);
  return n;
};
const toggle = (set: Set<string>, key: string) => withKey(set, key, !set.has(key));

export interface RecommendationsNextProps {
  /** Force the Warm Charcoal ground regardless of app theme (ADR 0042). */
  ground?: 'charcoal';
}

export default function RecommendationsNext({ ground }: RecommendationsNextProps) {
  const data = useRecommendationsNextData();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const linked = searchParams.get('insight');
  const [stake, setStake] = useState<StakeId | 'all'>('all');
  /** The day the ribbon has selected. Null = the whole book. */
  const [day, setDay] = useState<string | null>(null);
  /**
   * The calendar month the ribbon shows, `YYYY-MM`.
   *
   * Today's, on arrival. Keyed by the gateway's UTC business date rather than
   * the reader's local one, because every date this page files by — a first
   * impression, a goal deadline, an excluded day — is written in UTC by the
   * gateway. Using the browser's month would put a 1st-of-the-month entry in
   * the wrong month for every reader west of Greenwich after 19:00.
   */
  const utcToday = new Date().toISOString().substring(0, 10);
  const [month, setMonth] = useState<string>(() => monthOf(utcToday));
  /** Rows showing their evidence, and rows showing the details inside it. */
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [filterOpen, setFilterOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [panel, setPanel] = useState<PanelId | null>(null);
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkReasonOpen, setBulkReasonOpen] = useState(false);
  const [focusedIdx, setFocusedIdx] = useState(-1);
  /** The entry whose dismissal sheet the `d` key asked to open. */
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  /** The entry whose goal sheet the masthead's suggestion asked to open. */
  const [goalFor, setGoalFor] = useState<string | null>(null);
  const { leaf, setLeaf } = data;
  /**
   * This reader's own copy of the post — read on the standing leaf for the
   * delta cutting (sketch 122 Q9, per reader) and the house's send count
   * (Q8, count not who). The "Your copy" sheet keeps its own read.
   */
  const sub = useDigestSubscription(leaf === 'standing');

  // Changing leaf clears what belonged to the old one: no selection survives
  // into rows it was never made against.
  useEffect(() => {
    setSelected(new Set());
    setOpened(new Set());
    setExpanded(new Set());
    setFocusedIdx(-1);
    setSheetFor(null);
    setDay(null);
    // The filter is drawn on To do alone: carried over, it would hide rows unseen.
    setStake('all');
  }, [leaf]);

  // A day selected in September is not a day in August. Changing month clears
  // the selection rather than leaving the docket narrowed by a day off screen.
  useEffect(() => setDay(null), [month]);

  /* ── the ribbon's days ─────────────────────────────────────────────────── */

  const days = useMemo(
    () =>
      buildDays({
        month,
        entries: data.entries,
        goals: data.goals,
        pos: data.pos,
        // An unreadable exclusion store must not strike days on the strip: a
        // list that could not be read is not an empty one, and drawing no
        // strikes from it would claim every day is counted.
        exclusions: data.exclusions?.readable ? data.exclusions.items : null,
      }),
    [month, data.entries, data.goals, data.pos, data.exclusions],
  );

  /*
   * The till window has to reach the month on screen. `?days=N` counts back
   * from today and the gateway clamps it to 365, so walking back a month asks
   * for a longer window rather than silently drawing `unknown` over a month
   * the endpoint was never asked about.
   */
  const posBack = data.requestPosBack;
  useEffect(() => {
    posBack(posDaysFor(month, utcToday));
  }, [month, utcToday, posBack]);

  /*
   * The goal list is normally read lazily, when someone opens the goal sheet.
   * A "Goals slipping" section cannot wait for that: it has to name the goal
   * and its metric to say anything at all, so a standing `goal_behind_…` entry
   * asks for the list on arrival. When the read fails the section says so and
   * names no lever — it does not fall back to naming all of them.
   */
  const wantGoals = data.loadGoals;
  const hasSlipping = useMemo(
    () => data.entries.some((e) => e.ruleKey.startsWith('goal_behind_')),
    [data.entries],
  );
  useEffect(() => {
    if (hasSlipping) wantGoals();
  }, [hasSlipping, wantGoals]);

  /** Entries no day can hold — no impression row ever recorded them. */
  const undated = useMemo(() => data.entries.filter((e) => !e.firstSeenAt).length, [data.entries]);

  /** The book, narrowed by the ribbon. The register still cuts across it. */
  const dayScoped = useMemo(
    () => (day ? data.entries.filter((e) => touchesDay(e, day, data.goals)) : data.entries),
    [data.entries, day, data.goals],
  );

  /**
   * Grouped by the act; inside an act a pin leads, then urgency, then the
   * register. `shown` is the grouping flattened, so j/k run straight down.
   */
  const byAct = useMemo(() => {
    const stakeRank = (s: StakeId) => {
      const i = STAKE_ORDER.indexOf(s);
      return i < 0 ? STAKE_ORDER.length : i;
    };
    const list = stake === 'all' ? dayScoped : dayScoped.filter((e) => e.stake === stake);
    const ranked = [...list].sort((a, b) => {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      const ur = (ownRow(URGENCY_RANK, a.urgency) ?? 3) - (ownRow(URGENCY_RANK, b.urgency) ?? 3);
      if (ur !== 0) return ur;
      const st = stakeRank(a.stake) - stakeRank(b.stake);
      return st !== 0 ? st : (b.score ?? 0) - (a.score ?? 0);
    });
    const m = new Map<ActId, EntryVM[]>();
    for (const e of ranked) {
      const act = actOf(e.ruleKey).act;
      const bucket = m.get(act);
      if (bucket) bucket.push(e);
      else m.set(act, [e]);
    }
    return m;
  }, [dayScoped, stake]);

  /** The act holding the most urgent entry comes first, then the house's order. */
  const acts = useMemo(() => {
    const soonest = (a: ActId) =>
      Math.min(...(byAct.get(a) ?? []).map((e) => ownRow(URGENCY_RANK, e.urgency) ?? 3));
    return ACT_ORDER.filter((a) => byAct.has(a)).sort((a, b) => soonest(a) - soonest(b));
  }, [byAct]);

  const shown = useMemo(() => acts.flatMap((a) => byAct.get(a) ?? []), [acts, byAct]);

  /**
   * Each act's entries, counted by register, on the same day-scoped book the
   * rail counts — so a section head and the rail cannot disagree. With a
   * register pressed, a head says how many of its act's entries are filed
   * under the others (ADR 0288, AW28): "Order it · 1 entry · 1 more filed
   * under stock" rather than a count that reads as the whole act.
   */
  const actStakes = useMemo(() => {
    const m = new Map<ActId, Map<StakeId, number>>();
    for (const e of dayScoped) {
      const act = actOf(e.ruleKey).act;
      const byStake = m.get(act) ?? new Map<StakeId, number>();
      byStake.set(e.stake, (byStake.get(e.stake) ?? 0) + 1);
      m.set(act, byStake);
    }
    return m;
  }, [dayScoped]);

  const reflowRef = useReflow<HTMLDivElement>(shown.map((e) => e.ruleKey).join('|'));

  /**
   * NEW-759: `?insight=<ruleKey>` opens and focuses that entry (the focus
   * mechanism is what scrolls it into view, so there is one scroll path, not
   * two). If the rule is not standing, the page says so rather than landing
   * silently on a book that does not contain what the link promised.
   */
  useEffect(() => {
    if (!linked || leaf !== 'standing' || shown.length === 0) return;
    const idx = shown.findIndex((e) => e.ruleKey === linked);
    if (idx < 0) return;
    setOpened((p) => new Set(p).add(linked));
    setExpanded((p) => new Set(p).add(linked));
    setFocusedIdx(idx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked, leaf, shown.length]);

  // Counted on the DAY-SCOPED book, never the whole one: a rail that promises
  // "Money 4" while the ribbon is holding one day open would be counting rows
  // the click cannot reach.
  const stakeCounts = useMemo(() => {
    const m = new Map<StakeId, number>();
    for (const e of dayScoped) m.set(e.stake, (m.get(e.stake) ?? 0) + 1);
    return m;
  }, [dayScoped]);

  /* ── the writes ──────────────────────────────────────────────────────── */

  /**
   * A hand-off only opens the page where the work is done, so it records
   * nothing. The guard is for the `a` key: a room this role cannot open is a
   * manager's (OD-176), and the row draws no control for it.
   */
  const viewerRole = data.role;
  const act = useCallback(
    async (e: EntryVM) => {
      if (!heldBy(e.hand, viewerRole).yours) return;
      navigate(e.hand.href);
    },
    [navigate, viewerRole],
  );

  /**
   * "Mark as briefed" — sketch 122 Q2 and Q7 (the founder, 2026-09-25, round
   * 5: "Add all three (Recommended)", "Keep both verbs (Recommended)"). The
   * self-contained act on a *Brief the floor* entry: recorded at once, still
   * standing, and undone from the note line for a few seconds (ADR 0112 F10,
   * amended). Taking back someone else's briefing is refused by the gateway
   * the way clearing their pin is, and the entry is put back with its sentence.
   */
  const brief = (e: EntryVM, on: boolean) =>
    void data.setDisposition(
      e,
      { acted: on },
      on ? 'Marked as briefed — still standing.' : 'Briefing taken back.',
      false,
      undefined,
      { acted: !on },
    );

  /**
   * Dismiss is the only write on this page that is a STANDING INSTRUCTION
   * rather than a note about a card, so it does not go through
   * `setDisposition`: the sheet resolves a scope, the gateway's key for that
   * scope, and an optional day exclusion, and the hook says in words what will
   * never be shown again.
   */
  const dismiss = (e: EntryVM, choice: DismissChoice) => void data.dismiss(e, choice);

  /*
   * Snooze and done are the ITEM's state (ADR 0191, founder 2026-09-21: one
   * shared per-item state every surface reads): they go to the finding's own
   * key, so snoozing "this Wednesday" leaves next Wednesday standing, and
   * Reports, the rails and the catalogue hide exactly what this page hides.
   * A rule that names no subject and no period has only its bare key, so for
   * it the item IS the rule, as before. A snooze carries its instant and no
   * reason — the reason is the dismissal's label alone.
   */
  /*
   * Round 3 (founder, 2026-09-21): a snooze says who it is for. `me` hides
   * it from this person alone — anyone may; `house` from everyone — owners
   * and managers. The gateway refuses a staff `house` snooze with a 403.
   */
  const snooze = (e: EntryVM, days: number, label: string, forWhom: 'me' | 'house') =>
    void data.setDisposition(
      e,
      {
        status: 'snoozed',
        snoozeFor: forWhom,
        snoozeUntil: new Date(Date.now() + days * 86_400_000).toISOString(),
      },
      forWhom === 'me'
        ? `Snoozed ${label}, for you alone — everyone else still sees it.`
        : `Snoozed ${label}, for everyone.`,
      true,
      itemKeyOf(e),
    );

  const done = (e: EntryVM) =>
    void data.setDisposition(e, { status: 'done' }, 'Ruled off, and sealed.', true, itemKeyOf(e));

  // Sketch 122 Q2: a pin is undo-after too (ADR 0112 F10, amended 2026-09-25).
  const pin = (e: EntryVM) =>
    void data.setDisposition(
      e,
      { pinned: !e.pinned },
      e.pinned ? 'Unpinned.' : 'Pinned to the top of the book.',
      false,
      undefined,
      { pinned: e.pinned },
    );

  const rate = (e: EntryVM, value: 'helpful' | 'not_helpful') =>
    void data.setDisposition(e, { feedback: e.feedback === value ? null : value }, 'Noted.', false);

  const assign = (e: EntryVM, member: TeamOption | null) =>
    void data.setDisposition(
      e,
      { assignedTo: member?.id ?? null, assignedName: member?.name ?? null },
      member ? `Assigned to ${member.name}.` : 'Assignment cleared.',
      false,
    );

  /* ── keyboard (NEW-294), kept from the legacy page ────────────────────── */

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const el = ev.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      // A key pressed in a sheet is not meant for the row behind it.
      if (el?.closest?.('[role="dialog"]')) return;
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (shown.length === 0) return;
      const e = shown[Math.max(0, Math.min(focusedIdx, shown.length - 1))];
      switch (ev.key) {
        case 'j':
          ev.preventDefault();
          setFocusedIdx((i) => Math.min(shown.length - 1, (i < 0 ? -1 : i) + 1));
          break;
        case 'k':
          ev.preventDefault();
          setFocusedIdx((i) => Math.max(0, (i < 0 ? 0 : i) - 1));
          break;
        case 'e':
          if (e) {
            const on = !(opened.has(e.ruleKey) && expanded.has(e.ruleKey));
            setOpened((prev) => withKey(prev, e.ruleKey, on));
            setExpanded((prev) => withKey(prev, e.ruleKey, on));
          }
          break;
        case 'x':
          if (e && leaf === 'standing') setSelected((prev) => toggle(prev, e.ruleKey));
          break;
        case 'a':
          // The first control, whatever it is: the briefing on a floor entry
          // (Q7), the hand-off everywhere else.
          if (e && leaf === 'standing') {
            if (actOf(e.ruleKey).act === 'floor') brief(e, !e.acted);
            else void act(e);
          }
          break;
        case 'd':
          // The key opens the sheet rather than dismissing: a dismissal now
          // carries a SCOPE, and a keystroke cannot choose one on the
          // manager's behalf. `e` expands the working; `d` asks the question.
          if (e && leaf === 'standing') {
            setOpened((prev) => withKey(prev, e.ruleKey, true));
            setSheetFor(e.ruleKey);
          }
          break;
        case 's':
          // Round 3: the key keeps each role's own default — for everyone
          // from an owner or manager, for you alone from anyone else.
          if (e && leaf === 'standing')
            snooze(e, 1, 'until tomorrow', data.canSnoozeForEveryone ? 'house' : 'me');
          break;
        case 'p':
          if (e && leaf === 'standing') pin(e);
          break;
        case 'Escape':
          setSelected(new Set());
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, focusedIdx, leaf, opened, expanded]);

  /* ── the opening voice — it only says what it knows ───────────────────── */

  const n = data.entries.length;
  /** How many distinct acts the whole standing book asks for. */
  const kinds = useMemo(
    () => new Set(data.entries.map((e) => actOf(e.ruleKey).act)).size,
    [data.entries],
  );
  let voice: string;
  if (data.phase === 'loading') {
    voice = 'Reading the rule engine…';
  } else if (data.phase === 'failed' && data.failure) {
    voice = failureSentence(data.failure, REGISTER_NAME[leaf]);
  } else if (leaf !== 'standing') {
    voice =
      n === 0
        ? `Nothing on ${REGISTER_NAME[leaf]}.`
        : `${n} ${n === 1 ? 'entry' : 'entries'} on ${REGISTER_NAME[leaf]}.`;
  } else {
    const read = data.rulesEvaluated === null ? `An unknown number of rules (${EM})` : `${data.rulesEvaluated} rules`;
    // A read that could not be made is never "nothing to recommend" (ADR 0292,
    // the founder 2026-10-07: "Say it couldn't be read"). "Clear" is said only
    // when the engine says every source answered; the quiet tier names the rest.
    const unread = data.sourcesUnread;
    voice =
      n === 0
        ? Array.isArray(unread) && unread.length > 0
          ? `${read} were read, and none of them stands, but the engine could not read ${
              unread.length === 1 ? 'one of its sources' : `${unread.length} of its sources`
            }, so the list is not proven clear.`
          : Array.isArray(unread)
            ? `${read} were read, and none of them stands. The list is clear.`
            : `${read} were read, and none of them stands.`
        : `${read} were read. ${n} ${n === 1 ? 'entry stands' : 'entries stand'}, and ${
            kinds === 1 ? 'they are one kind of work' : `they are ${kinds} kinds of work`
          } — the rest did not fire, or you have already ruled them off.`;
  }

  const picked = shown.filter((e) => selected.has(e.ruleKey));

  /**
   * Where one slipping goal is read, and which standing entries are the levers
   * the rule points at. Built here rather than in `Entry` because it needs the
   * WHOLE standing book: "the insight feed for this goal's category" is a set
   * of other entries, and an entry cannot see its siblings.
   */
  /** The masthead's one suggested goal (sketch 122 direction B). */
  const suggestion = useMemo(
    () => (leaf === 'standing' && data.phase === 'ready' ? suggestGoal(data.entries, data.goals) : null),
    [leaf, data.phase, data.entries, data.goals],
  );
  /**
   * "Set a goal →" in the margin opens the suggested entry's OWN goal sheet,
   * target blank. The docket is widened first, so the entry is on screen.
   */
  const openSuggested = (s: GoalSuggestion) => {
    setStake('all');
    setDay(null);
    setPanel(null);
    setOpened((prev) => withKey(prev, s.entry.ruleKey, true));
    setGoalFor(s.entry.ruleKey);
  };
  useEffect(() => {
    if (!goalFor) return;
    const idx = shown.findIndex((e) => e.ruleKey === goalFor);
    if (idx >= 0) setFocusedIdx(idx);
  }, [goalFor, shown]);

  const clearGoalFor = useCallback(() => setGoalFor(null), []);

  const slipFor = (e: EntryVM) => {
    const slip = goalSlipFor(e, data.goals);
    if (!slip) return null;
    const levers = leversFor(slip, data.entries);
    return { slip, levers, words: leverWords(slip, levers) };
  };

  const tonight = data.entries.filter((e) => e.urgency === 'now').length;
  const status =
    data.phase === 'loading'
      ? 'Reading…'
      : data.phase === 'failed'
        ? 'Could not be read'
        : leaf !== 'standing'
          ? `${n} ${n === 1 ? 'entry' : 'entries'}`
          : n === 0
            ? Array.isArray(data.sourcesUnread) && data.sourcesUnread.length === 0
              ? 'Nothing to do'
              : 'Nothing found in what was read'
            : `${n} to do${tonight > 0 ? ` · ${tonight} tonight` : ''}`;
  const standingReady = leaf === 'standing' && data.phase === 'ready';
  const unreadSources = Array.isArray(data.sourcesUnread) ? data.sourcesUnread : [];
  const suppressedSay = (
    <p className={data.suppressionsReadable ? undefined : 'rc-notice'} data-testid="rc-suppressed">
      {!data.suppressionsReadable
        ? 'Your dismissals could not be read. Some you dismissed may be standing below.'
        : data.suppressed && data.suppressed > 0
          ? `${data.suppressed} ${data.suppressed === 1 ? 'entry was' : 'entries were'} withheld because you dismissed ${data.suppressed === 1 ? 'it' : 'them'}. They are under Dismissed, and every one can be put back.`
          : 'Nothing was withheld by a dismissal.'}
    </p>
  );
  const hiddenSay = (!data.personalSnoozesReadable || (data.hiddenForYou ?? 0) > 0) && (
    <p className={data.personalSnoozesReadable ? undefined : 'rc-notice'} data-testid="rc-hidden-for-you">
      {!data.personalSnoozesReadable
        ? 'What you snoozed for yourself could not be read. Some of it may be standing below.'
        : `${data.hiddenForYou} ${data.hiddenForYou === 1 ? 'entry is' : 'entries are'} hidden just for you ${EM} snoozed by you, still shown to everyone else. They are under Snoozed.`}
    </p>
  );
  const openPanel = (p: PanelId) => {
    setMoreOpen(false);
    setPanel(p);
  };
  const filterWord = [stake === 'all' ? null : STAKE_LABEL[stake], day ? fmtDay(day) : null]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="mudavym rc-page" data-ground={ground}>
      <div className="rc-wrap">
        <PageHead
          title="Recommendations"
          status={status}
          more={
            <>
              {standingReady && (
                <button
                  type="button"
                  className="rc-quiet"
                  aria-expanded={filterOpen}
                  onClick={() => setFilterOpen((v) => !v)}
                >
                  {filterWord ? `Filter: ${filterWord}` : 'Filter'}
                </button>
              )}
              <button
                ref={moreRef}
                type="button"
                className="rc-quiet"
                aria-haspopup="dialog"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen((v) => !v)}
              >
                More
              </button>
            </>
          }
        >
          <SlidingPill<Leaf>
            className="rc-pill rc-lists"
            ariaLabel="Lists"
            value={leaf}
            onChange={setLeaf}
            options={LEAVES.map((l) => ({
              value: l.id,
              label: l.label,
              count:
                l.id === 'history'
                  ? undefined
                  : ((l.id === 'standing' ? data.counts?.active : data.counts?.[l.id]) ?? EM),
            }))}
          />
        </PageHead>

        {standingReady && (
          <Collapse open={filterOpen}>
            <div className="rc-filter">
              <SlidingPill<StakeId | 'all'>
                className="rc-pill"
                ariaLabel="What it would change"
                value={stake}
                onChange={setStake}
                options={[
                  { value: 'all' as const, label: 'All', count: dayScoped.length },
                  ...STAKE_ORDER.filter((s) => (stakeCounts.get(s) ?? 0) > 0 || s !== 'unfiled').map((s) => ({
                    value: s,
                    label: STAKE_LABEL[s],
                    count: stakeCounts.get(s) ?? 0,
                    title: STAKE_BLURB[s],
                  })),
                ]}
              />
              <button type="button" className="rc-quiet" onClick={() => setPanel('days')}>
                Pick a day
              </button>
            </div>
          </Collapse>
        )}

        {day && (
          <div className="rc-day-chip" data-testid="rc-day-chip">
            <span>
              {fmtDay(day)} only: {dayScoped.length} of {data.entries.length}
            </span>
            <button type="button" className="rc-quiet" onClick={() => setDay(null)}>
              Show every day
            </button>
          </div>
        )}

        {/* What could not be read is said here; what was read normally is under the list. */}
        {standingReady && unreadSources.length > 0 && (
          <p className="rc-notice" role="status" data-testid="rc-sources-unread">
            Not read: {unreadSources.join(', ')}. Some advice may be missing.
          </p>
        )}
        {standingReady && n > 0 && !Array.isArray(data.sourcesUnread) && (
          <p className="rc-notice" role="status" data-testid="rc-sources-unsaid">
            The feed does not say which sources it could read. Some advice may be missing.
          </p>
        )}
        {data.phase === 'ready' && data.exclusions && !data.exclusions.readable && (
          <p className="rc-notice" role="status" data-testid="rc-exclusions-unread">
            Your excluded days could not be read ({data.exclusions.problem ?? 'no reason given'}).
            Averages here may still count days you ruled out.
          </p>
        )}
        {standingReady && !data.suppressionsReadable && suppressedSay}
        {standingReady && !data.personalSnoozesReadable && hiddenSay}
        {data.phase === 'ready' && leaf === 'snoozed' && data.personalProblem && (
          <p className="rc-notice" role="alert" data-testid="rc-personal-unread">
            What you snoozed for yourself could not be read ({data.personalProblem}). The
            house&rsquo;s snoozes below are complete; yours are not listed.
          </p>
        )}
        {linked && data.phase === 'ready' && !data.entries.some((e) => e.ruleKey === linked) && (
          <p className="rc-notice" role="status">
            The link asked for {linked}, which is not standing. It was done, dismissed, snoozed, or
            stopped firing. Try the other lists.
          </p>
        )}

        {data.phase === 'failed' && data.failure && (
          <div className="rc-alert" role="alert">
            <span>{failureSentence(data.failure, REGISTER_NAME[leaf])}</span>
            <button type="button" className="rc-act" onClick={data.refetch}>
              {data.failure.expired ? 'Try again' : 'Read it again'}
            </button>
          </div>
        )}

        <section key={data.phase === 'loading' ? `${leaf}-read` : leaf} className="rc-leaf-body mdv-arrive" aria-label={LEAVES.find((l) => l.id === leaf)?.label}>
          {data.phase === 'loading' && (
            <div role="status" aria-label={`Reading ${REGISTER_NAME[leaf]}…`}>
              <SkeletonRows rows={8} rowHeight={72} />
            </div>
          )}

            {data.phase === 'ready' && shown.length === 0 && (
          <div className="rc-empty">
          <p className="rc-empty-say">
            {day
              ? 'Nothing on the list touches that day.'
              : leaf === 'standing'
                ? // "Tonight's numbers" only when the engine says every
                  // source answered. A source it could not read leaves its
                  // rules silent, so the empty book is only what it could
                  // read; a feed that does not say proves neither.
                  !Array.isArray(data.sourcesUnread)
                  ? stake === 'all'
                    ? 'Nothing stands against what the engine read.'
                    : `Nothing the engine read would change ${STAKE_BLURB[stake as StakeId]}.`
                  : data.sourcesUnread.length > 0
                    ? stake === 'all'
                      ? 'Nothing stands against what the engine could read.'
                      : `Nothing the engine could read would change ${STAKE_BLURB[stake as StakeId]}.`
                    : stake === 'all'
                      ? 'Nothing stands against tonight’s numbers.'
                      : `Nothing on this list would change ${STAKE_BLURB[stake as StakeId]}.`
                : `Nothing on ${REGISTER_NAME[leaf]}.`}
          </p>
          {day ? (
            <p className="rc-empty-why">
              An entry touches a day only if it first fired on it, wakes on it, or is
              watched by a goal that falls due on it. {data.entries.length}{' '}
              {data.entries.length === 1 ? 'entry stands' : 'entries stand'} in all —
              clear the day to see the whole list.
            </p>
          ) : (
            leaf === 'standing' && (
              <p className="rc-empty-why">
                Rules that need till data stay silent without a POS, so a short list can mean a
                quiet week or a thin feed.{' '}
                <Link to="/recommendations/catalog">Browse every insight type →</Link>
              </p>
            )
          )}
          </div>
        )}

          {data.phase === 'ready' && shown.length > 0 && (
              <div ref={reflowRef}>
                {acts.map((a) => {
                  const list = byAct.get(a) ?? [];
                  const elsewhere = stake === 'all' ? null : filedElsewhere(actStakes.get(a), stake);
                  return (
                    <div key={a} data-key={a} className="rc-section" data-testid="rc-act-section">
                      <div className="rc-section-head" data-elsewhere={elsewhere ? '' : undefined}>
                        <h2>{ACT_LABEL[a]}</h2>
                        <span className="rc-num">
                          {list.length}
                          {elsewhere && (
                            <span data-testid="rc-act-elsewhere">
                              {' '}
                              · {elsewhere.count} more filed under {elsewhere.under}
                            </span>
                          )}
                        </span>
                      </div>
                      <Entries order={list.map((e) => e.ruleKey).join('|')}>
                      {list.map((e) => (
                  <div key={e.ruleKey} data-key={e.ruleKey}>
                  <Entry
                    entry={e}
                    lead={leaf === 'standing' && e === shown[0]}
                    open={opened.has(e.ruleKey)}
                    onToggleOpen={() => setOpened((p) => toggle(p, e.ruleKey))}
                    leaf={leaf}
                    focused={shown[focusedIdx]?.ruleKey === e.ruleKey}
                    selected={selected.has(e.ruleKey)}
                    expanded={expanded.has(e.ruleKey)}
                    team={data.team}
                    onToggleExpand={() => setExpanded((p) => toggle(p, e.ruleKey))}
                    onToggleSelect={() => setSelected((p) => toggle(p, e.ruleKey))}
                    exclusions={data.exclusions}
                    canRuleOutDays={data.canRuleOutDays}
                    openDismiss={sheetFor === e.ruleKey}
                    onDismissOpened={() => setSheetFor(null)}
                    onAct={() => void act(e)}
                    onBrief={(on) => brief(e, on)}
                    openGoal={goalFor === e.ruleKey}
                    onGoalOpened={clearGoalFor}
                    onDismiss={(choice) => dismiss(e, choice)}
                    onSnooze={(inDays, label, forWhom) => snooze(e, inDays, label, forWhom)}
                    onWake={() => data.wake(e.ruleKey)}
                    onPin={() => pin(e)}
                    onRate={(v) => rate(e, v)}
                    onDone={() => done(e)}
                    onRestore={() => data.restore(e.ruleKey)}
                    onAssign={(m) => assign(e, m)}
                    onWantTeam={data.loadTeam}
                    goals={data.goals}
                    scenarios={data.scenarios}
                    onWantGoals={data.loadGoals}
                    onMakeGoal={data.createGoal}
                    onSeeInReports={(href) => navigate(href)}
                    daybook={
                      a === 'schedule' && leaf === 'standing'
                        ? {
                            draft: daybookDraftFor(e, day ?? utcToday),
                            basis: daybookBasis(e.ruleKey),
                          }
                        : null
                    }
                    onDayBook={(href) => navigate(href)}
                    goalSlip={a === 'goal' ? (slipFor(e) ?? null) : null}
                    siblings={data.entries}
                    canActRuleWide={data.canActRuleWide}
                    canSnoozeForEveryone={data.canSnoozeForEveryone}
                    role={data.role}
                  />
                  </div>
                      ))}
                      </Entries>
                    </div>
                  );
                })}
              </div>
          )}
        </section>

        {data.phase === 'ready' && (
          <Why label="How this list is made">
            <p>{voice}</p>
            {standingReady && (
              <>
                <p data-testid="rc-quiet-tier">{quietTierWords(data.sourcesUnread)}</p>
                {data.suppressionsReadable && suppressedSay}
                {data.personalSnoozesReadable && hiddenSay}
                <p>
                  The filter goes by what acting on an entry would change. Filed by the rule where
                  its prescription says so, otherwise by its category; the details say which.
                </p>
              </>
            )}
            {shown.length > 0 && <p data-testid="rc-money-why">{MONEY_WITHHELD_WHY}</p>}
            <p>
              Read at {fmtReadAt(data.generatedAt)}. Every entry is one deterministic rule against
              your own numbers. No model wrote them.
            </p>
          </Why>
        )}

        {/* Stays in reach of the thumb: an act is said, and undone, where it was made. */}
        <div className="rc-note" role="status" aria-live="polite" data-on={data.note ? 'true' : undefined}>
          {data.note}
          {data.undo && (
            <button
              type="button"
              className="rc-undo"
              onClick={() => {
                const u = data.undo!;
                // Sketch 122 Q2: a pin or a briefing stays on the leaf, so its
                // Undo posts the inverse patch rather than a restore.
                if (u.inverse) {
                  data.clearUndo();
                  void data.setDisposition(u.inverse.entry, u.inverse.patch, 'Undone.', false);
                  return;
                }
                void (u.personal ? data.wake(u.ruleKey) : data.restore(u.ruleKey));
              }}
            >
              Undo
            </button>
          )}
        </div>

        {picked.length > 0 && (
          <div className="rc-bulk">
            <span>{picked.length} selected</span>
            {/*
              Bulk cannot ask a scope question per entry, so it takes the
              widest one and SAYS so on the control — never silently. A
              whole-rule dismissal is an owner/manager act (founder,
              2026-09-21), and like every dismissal it carries a reason the
              person picked: the reason is a labelled signal, so the bar asks
              instead of stamping one.
            */}
            {data.canActRuleWide ? (
              bulkReasonOpen ? (
                <span className="rc-row" role="group" aria-label="Why dismiss them">
                  <span className="rc-micro">Why?</span>
                  {BULK_REASONS.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      className="rc-quiet"
                      onClick={() => {
                        setBulkReasonOpen(false);
                        void data.bulk(
                          picked,
                          { status: 'dismissed', reason: r.id },
                          `Dismissed ${picked.length} entries — each rule entirely, on every subject and every day. Return any of them from Dismissed.`,
                        );
                        setSelected(new Set());
                      }}
                    >
                      {r.label}
                    </button>
                  ))}
                </span>
              ) : (
                <button
                  type="button"
                  className="rc-quiet"
                  onClick={() => setBulkReasonOpen(true)}
                  title="Silences each selected rule entirely, on every subject and every day"
                >
                  Dismiss them — whole rules
                </button>
              )
            ) : (
              <button
                type="button"
                className="rc-dark rc-dark-inline"
                disabled
                title="Only an owner or manager can dismiss whole rules"
                data-testid="rc-bulk-dismiss-dark"
              >
                Dismiss them — whole rules
              </button>
            )}
            <button
              type="button"
              className="rc-quiet"
              onClick={() => {
                void data.bulk(
                  picked,
                  {
                    status: 'snoozed',
                    snoozeFor: data.canSnoozeForEveryone ? 'house' : 'me',
                    snoozeUntil: new Date(Date.now() + 7 * 86_400_000).toISOString(),
                  },
                  data.canSnoozeForEveryone
                    ? `Snoozed ${picked.length} entries for a week, for everyone.`
                    : `Snoozed ${picked.length} entries for a week, for you alone.`,
                  true,
                );
                setSelected(new Set());
              }}
            >
              {data.canSnoozeForEveryone ? 'Snooze a week — everyone' : 'Snooze a week — just me'}
            </button>
            <button type="button" className="rc-quiet" onClick={() => setSelected(new Set())}>
              Clear
            </button>
          </div>
        )}

        <Popover
          open={moreOpen}
          onClose={() => setMoreOpen(false)}
          anchorRef={moreRef}
          label="More on this page"
          title="More"
          width={280}
        >
          <div className="rc-more">
            <button type="button" onClick={() => openPanel('goals')}>
              Goals
            </button>
            <button type="button" onClick={() => openPanel('days')}>
              Days
            </button>
            <button type="button" onClick={() => openPanel('letters')}>
              Letters
            </button>
            <Link to="/recommendations/catalog">All insight types</Link>
            <button type="button" onClick={() => openPanel('rules')}>
              Change a rule
            </button>
            <button type="button" className="rc-keys-open" onClick={() => openPanel('keys')}>
              Keyboard shortcuts
            </button>
          </div>
        </Popover>

        <Sheet open={panel === 'goals'} onClose={() => setPanel(null)} label="Goals" title="Goals">
          <div className="rc-panel">
            <GoalsMargin book={data.goalBook} suggestion={suggestion} onSuggest={openSuggested} />
          </div>
        </Sheet>

        <Sheet open={panel === 'days'} onClose={() => setPanel(null)} label="Days" title="Days" wide>
          <div className="rc-panel">
            {standingReady && (
              <Ribbon
                days={days}
                month={month}
                onMonth={setMonth}
                today={utcToday}
                selected={day}
                onSelect={setDay}
                pos={data.pos}
                posProblem={data.posProblem}
                houseCurrency={data.houseCurrency}
                exclusionsReadable={data.exclusions === undefined ? undefined : data.exclusions.readable}
                exclusionsProblem={data.exclusions?.problem ?? null}
                onExclude={data.ruleOutDay}
                onInclude={data.includeDay}
                canRuleOut={data.canRuleOutDays}
                undated={undated}
                matching={dayScoped.length}
              />
            )}
            <h3 className="rc-sheet-title">Out of the analysis</h3>
              {data.exclusions === undefined ? (
                <p className="rc-why">Reading the excluded days…</p>
              ) : !data.exclusions.readable ? (
                <p className="rc-why" role="status">
                  The excluded-day store could not be read (
                  {data.exclusions.problem ?? 'no reason given'}), so every average
                  may still be counting days you ruled out. Not an empty list {EM} an
                  unreadable one.
                </p>
              ) : data.exclusions.items.length === 0 ? (
                <p className="rc-why">
                  No day has been ruled out. Every day with records counts toward the
                  averages; days with no records were never counted as zero.
                </p>
              ) : (
                <ul className="rc-excl">
                  {data.exclusions.items.map((x) => (
                    <li key={x.businessDate}>
                      <span className="rc-num">{fmtDay(x.businessDate)}</span>
                      <span className="rc-why">{x.reason ?? 'no reason given'}</span>
                      {/* OPS-04: counting a day again is an owner's or a manager's; staff read the list */}
                      {data.canRuleOutDays && (
                        <RcAct run={() => data.includeDay(x.businessDate)} failedLabel="Still left out">
                          Count it again
                        </RcAct>
                      )}
                    </li>
                  ))}
                </ul>
              )}
          </div>
        </Sheet>

        <Sheet open={panel === 'letters'} onClose={() => setPanel(null)} label="Letters" title="Letters">
          <div className="rc-panel">
            {standingReady && <LetterDelta sub={sub} entries={data.entries} />}
            <DigestPost
              digest={data.digest}
              onSaveHouse={data.setHouseDigest}
              houseLastPost={sub.phase === 'ready' && sub.status ? (sub.status.houseLastPost ?? null) : undefined}
            />
          </div>
        </Sheet>

        <Sheet
          open={panel === 'rules'}
          onClose={() => setPanel(null)}
          label={CHANGE_A_RULE.label}
          title={CHANGE_A_RULE.label}
        >
          <div className="rc-panel" data-testid="rc-change-a-rule">
            <p className="rc-plain">Not built: no rule store, no threshold history, and no proposal-and-seal.</p>
            <div className="rc-controls">
              <button type="button" className="rc-dark" disabled>
                {CHANGE_A_RULE.control}
              </button>
            </div>
            <p className="rc-why">{CHANGE_A_RULE.why}</p>
          </div>
        </Sheet>

        <Sheet
          open={panel === 'keys'}
          onClose={() => setPanel(null)}
          label="Keyboard shortcuts"
          title="Keyboard shortcuts"
        >
          <dl className="rc-panel rc-keys">
            {KEYS.map(([k, what]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </Sheet>
      </div>
    </div>
  );
}

/** When an entry leaves, the ones under it close the gap instead of jumping it. */
function Entries({ order, children }: { order: string; children: ReactNode }) {
  return (
    <div ref={useReflow<HTMLDivElement>(order)} className="rc-entries">
      {children}
    </div>
  );
}

/**
 * The entries of one act that the pressed register leaves out, and the
 * registers they are filed under, in rail order and lower-case, since they
 * are printed inside the head's sentence ("stock", "stock and vendors",
 * "stock, vendors and the floor"; ADR 0288, the founder 2026-10-07:
 * "Lower-case mid-sentence (Recommended)"). Null when there are none.
 */
function filedElsewhere(
  byStake: Map<StakeId, number> | undefined,
  pressed: StakeId,
): { count: number; under: string } | null {
  if (!byStake) return null;
  const others = STAKE_ORDER.filter((s) => s !== pressed && (byStake.get(s) ?? 0) > 0);
  if (others.length === 0) return null;
  const count = others.reduce((n, s) => n + (byStake.get(s) ?? 0), 0);
  const names = others.map((s) => stakeInSentence(s));
  const under =
    names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return { count, under };
}
