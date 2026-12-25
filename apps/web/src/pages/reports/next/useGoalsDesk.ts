/**
 * The goals desk's writes — the one cutting on this sheet that is not read-only.
 *
 *   "the Goals section that owners/managers decide, and it can be edited (will
 *    be using AI to create the analytics and their wanted feature if not
 *    already created), and then they will have access to edit change as they
 *    like. Will be available to visible."
 *                                        — the founder, /reports, 2026-09-03
 *
 * READS go through the same machinery as every other cutting
 * (`useReportsNextData` → the catalogue's `goals` entry → `GET
 * /analytics/goals/:rid/progress`). This file is only the WRITES and the one
 * question, so the register's four honest states are not duplicated here.
 *
 * Two things it is careful about:
 *
 *  1. **Who may write.** `activeRole` is the role at the ACTIVE branch, from
 *     `user_restaurant_access` — not the role on the user row, which is the
 *     role somewhere else. Owners and managers write; everyone else sees the
 *     desk read-only with one line saying why, rather than a button that 403s.
 *     The gateway is the real gate (§9): the analytics routes are guarded by
 *     `JwtAuthGuard` at class level but not by role, so this is a courtesy, and
 *     the page note says so rather than implying an enforcement that is not there.
 *  2. **The assistant proposes; it never applies.** `ask()` returns a spec that
 *     the gateway has already validated against a closed catalogue
 *     (`report-cuttings.ts`). Nothing is placed on the sheet until the reader
 *     presses the button — and even then, the page checks the id AGAIN against
 *     its own catalogue before drawing anything, because the gateway's copy of
 *     the vocabulary and this one cannot be imported from a single file across
 *     the app boundary.
 */

import { useCallback, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { apiClient } from '@/services/api/client';
import { useGoalScenarios, type GoalScenarios } from '@/hooks/useGoalScenarios';
import { isGraphType, type AnalysisId, type GraphType } from './rp-sheet';
import { isAnalysisId } from './rp-sheet';
import { num } from './rp-format';

/** The window the till cutting offers. A proposal outside it is refused. */
const OFFERED_WINDOWS = [7, 30, 90];

export interface NewGoal {
  name: string;
  metricKey: string;
  targetValue: number;
  deadline: string | null;
  direction: 'at_least' | 'at_most';
  period: string;
}

export interface GoalPatch {
  name?: string;
  targetValue?: number;
  deadline?: string | null;
  direction?: 'at_least' | 'at_most';
  period?: string;
}

/** What the book proposed, once this page has re-checked it. */
export interface Proposal {
  goalId: string;
  goalName: string;
  /** Null when the assistant is unavailable or its answer was refused. */
  cutting: { id: AnalysisId; graph: GraphType; days: number | null } | null;
  /** The assistant's own sentence — labelled as a proposal, never a caption. */
  why: string | null;
  /** Why there is nothing to place, in words the reader can act on. */
  refusal: string | null;
}

/**
 * Asking Mudavym for a scenario the book does not carry (ADR 0120 Q4).
 *
 *   *"Not yet; request a scenario instead."*   — the founder, 2026-09-05
 *
 * A house may not author a scenario, so this writes a REQUEST: who asked, when,
 * the words, the house. `note` is the gateway's own sentence and is set ONLY
 * after the write was accepted — a confirmation printed on submit would be this
 * page claiming a write it has not seen land (ADR 0020).
 */
export interface ScenarioRequest {
  send: (words: string) => void;
  busy: boolean;
  /** The gateway's confirmation, after it accepted. Null until then. */
  note: string | null;
  /** Why it did not go through, in words the reader can act on. */
  error: string | null;
  reset: () => void;
}

export interface GoalsDesk {
  canWrite: boolean;
  readOnlyReason: string | null;
  /** The id being written, `'new'` while creating, or null. */
  busy: string | null;
  /**
   * Why each refused act did not go through, by its key: `new`, `edit:<goal>`,
   * `archive:<goal>`, `ask:<goal>`. Acts can be out together, so one answer
   * never takes the words of another; trying the same act again clears its own.
   */
  refusals: Record<string, string>;
  dismissRefusal: (key: string) => void;
  /** Each answers whether it went through; `refusals` says why it did not. */
  create: (input: NewGoal) => Promise<boolean>;
  update: (goalId: string, patch: GoalPatch) => Promise<boolean>;
  archive: (goalId: string) => Promise<boolean>;
  /** Ask the book which catalogued analysis shows this goal. */
  ask: (goalId: string, goalName: string) => void;
  asking: string | null;
  proposal: Proposal | null;
  dismiss: () => void;
  /** Put a proposed cutting on the sheet. Supplied by the page. */
  place: (cutting: { id: AnalysisId; graph: GraphType; days: number | null }) => void;
  /**
   * True while the page is saving the sheet: the paper is held still, so
   * "Put it on the sheet" waits too (a cutting placed mid-save would be
   * dropped with the draft when the save lands). Supplied by the page.
   */
  placeBlocked?: boolean;
  /**
   * The book of scenarios the form's picker offers (ADR 0120). Read from
   * `GET /analytics/goal-scenarios`, which is static and carries no tenant
   * data — so a failure here is a browsing aid being down, never a figure
   * going missing, and the form says exactly that.
   */
  scenarios: GoalScenarios;
  /** Asking Mudavym for a scenario the catalogue does not carry (ADR 0120 Q4). */
  scenarioRequest: ScenarioRequest;
}

export interface GoalsDeskOptions {
  place: (cutting: { id: AnalysisId; graph: GraphType; days: number | null }) => void;
  /** The query root, so a write refreshes the register that reads it. */
  queryRoot: string;
}

/**
 * What a reader who is not an owner or a manager is told above the goals.
 * It used to add "You can read every figure here", which stopped being true
 * once a goal read from the house's money or till shows its target only
 * (ADR 0348, #1496/#1498; walk r37 w3): each such card says so itself.
 */
export const GOALS_DESK_NOT_YOURS =
  'Goals are set by owners and managers, and the controls are theirs.';

export function useGoalsDesk({ place, queryRoot }: GoalsDeskOptions): GoalsDesk {
  const { activeRestaurantId, activeRole } = useAuth();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [refusals, setRefusals] = useState<Record<string, string>>({});
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const scenarios = useGoalScenarios();

  const canWrite = activeRole === 'owner' || activeRole === 'manager';
  const readOnlyReason = canWrite
    ? null
    : activeRole === null
      ? 'Your role at this restaurant is not known yet, so the desk is read-only until it is.'
      : GOALS_DESK_NOT_YOURS;

  const refresh = useCallback(() => {
    void qc.invalidateQueries({ queryKey: [queryRoot, 'goals'] });
    void qc.invalidateQueries({ queryKey: [queryRoot, 'bench'] });
  }, [qc, queryRoot]);

  const dismissRefusal = useCallback((key: string) => {
    setRefusals(({ [key]: _gone, ...rest }) => rest);
  }, []);
  const refuse = useCallback((key: string, said: string) => {
    setRefusals((all) => ({ ...all, [key]: said }));
  }, []);

  /** One shape for every write: name what failed, never swallow it. */
  const run = useCallback(
    async (key: string, busyAs: string, what: string, fn: () => Promise<unknown>): Promise<boolean> => {
      if (!activeRestaurantId) return false;
      setBusy(busyAs);
      dismissRefusal(key);
      try {
        await fn();
        refresh();
        return true;
      } catch (err: unknown) {
        const detail =
          (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
          (err as { message?: string })?.message ??
          'the request failed';
        refuse(key, `${what} did not go through: ${detail}`);
        return false;
      } finally {
        setBusy((cur) => (cur === busyAs ? null : cur));
      }
    },
    [activeRestaurantId, dismissRefusal, refresh, refuse],
  );

  const create = useCallback(
    (input: NewGoal) => {
      return run('new', 'new', 'Setting the goal', () =>
        apiClient.post(`/analytics/goals/${activeRestaurantId}`, {
          name: input.name,
          metricKey: input.metricKey,
          targetValue: input.targetValue,
          deadline: input.deadline,
          direction: input.direction,
          period: input.period,
        }),
      );
    },
    [activeRestaurantId, run],
  );

  const update = useCallback(
    (goalId: string, patch: GoalPatch) => {
      return run(`edit:${goalId}`, goalId, 'The edit', () =>
        apiClient.patch(`/analytics/goals/${activeRestaurantId}/${goalId}`, patch),
      );
    },
    [activeRestaurantId, run],
  );

  const archive = useCallback(
    (goalId: string) => {
      return run(`archive:${goalId}`, goalId, 'Archiving the goal', () =>
        apiClient.put(`/analytics/goals/${activeRestaurantId}/${goalId}/status`, {
          status: 'archived',
        }),
      );
    },
    [activeRestaurantId, run],
  );

  /**
   * Ask the book. The gateway validated the model's answer against its own
   * copy of the catalogue; this re-checks it against THIS page's catalogue,
   * because the two copies cannot be imported from one file across the app
   * boundary and a drift must surface as a sentence, never as a blank square.
   */
  const ask = useCallback(
    (goalId: string, goalName: string) => {
      if (!activeRestaurantId) return;
      setAsking(goalId);
      dismissRefusal(`ask:${goalId}`);
      setProposal(null);
      void (async () => {
        try {
          const { data } = await apiClient.post<{
            available?: boolean;
            reason?: string | null;
            spec?: { analysisId?: unknown; graph?: unknown; days?: unknown; why?: unknown } | null;
            rejected?: { reason?: string; detail?: string } | null;
          }>(`/analytics/goals/${activeRestaurantId}/${goalId}/cutting-spec`, {});

          if (data?.available === false) {
            setProposal({
              goalId,
              goalName,
              cutting: null,
              why: null,
              refusal:
                data.reason ??
                'No assistant is configured on this gateway, so nothing was proposed.',
            });
            return;
          }
          if (data?.rejected) {
            setProposal({
              goalId,
              goalName,
              cutting: null,
              why: null,
              refusal: `The book proposed something this sheet does not carry, so nothing was placed (${data.rejected.detail ?? data.rejected.reason}).`,
            });
            return;
          }
          if (!data?.spec) {
            setProposal({
              goalId,
              goalName,
              cutting: null,
              why: null,
              refusal: data?.reason ?? 'The book returned nothing.',
            });
            return;
          }

          const id = data.spec.analysisId;
          const graph = data.spec.graph;
          const days = num(data.spec.days);
          if (!isAnalysisId(id) || !isGraphType(graph)) {
            setProposal({
              goalId,
              goalName,
              cutting: null,
              why: null,
              refusal:
                'The book named an analysis or a drawing this sheet does not carry. Nothing was placed — the two catalogues have drifted, which is a defect worth reporting.',
            });
            return;
          }
          if (days !== null && !OFFERED_WINDOWS.includes(days)) {
            setProposal({
              goalId,
              goalName,
              cutting: null,
              why: null,
              refusal: `The book asked for a ${days}-day window, which this page does not offer.`,
            });
            return;
          }

          setProposal({
            goalId,
            goalName,
            cutting: { id, graph, days },
            why: typeof data.spec.why === 'string' ? data.spec.why : null,
            refusal: null,
          });
        } catch (err: unknown) {
          const detail =
            (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
            (err as { message?: string })?.message ??
            'the request failed';
          refuse(`ask:${goalId}`, `Asking the book did not go through: ${detail}`);
        } finally {
          setAsking(null);
        }
      })();
    },
    [activeRestaurantId, dismissRefusal, refuse],
  );

  const dismiss = useCallback(() => setProposal(null), []);

  /**
   * Ask Mudavym for a scenario the book does not carry.
   *
   * Kept out of `run()` on purpose: `run` invalidates the goals queries, and
   * this write changes no goal and no figure on the sheet — refetching them
   * would redraw the register for a write that did not touch it. It also has
   * its own busy flag, so asking never greys the Set-a-goal button.
   */
  const [requesting, setRequesting] = useState(false);
  const [requestNote, setRequestNote] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);

  const sendScenarioRequest = useCallback(
    (words: string) => {
      const typed = words.trim();
      if (!activeRestaurantId || typed === '' || requesting) return;
      setRequesting(true);
      setRequestNote(null);
      setRequestError(null);
      void (async () => {
        try {
          const { data } = await apiClient.post<{ recorded?: boolean; note?: string }>(
            `/analytics/goal-scenarios/requests/${activeRestaurantId}`,
            { words: typed },
          );
          // Confirm only what the gateway confirmed. A `recorded` that is not
          // `true` is not a stored request, and saying "sent" over it would be
          // the page claiming a write it never made.
          if (data?.recorded === true) {
            setRequestNote(
              typeof data.note === 'string' && data.note !== ''
                ? data.note
                : 'Mudavym has it, in your words.',
            );
          } else {
            setRequestError(
              'The gateway did not confirm the request, so it is not recorded. Nothing was sent.',
            );
          }
        } catch (err: unknown) {
          const detail =
            (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
            (err as { message?: string })?.message ??
            'the request failed';
          setRequestError(`Your request did not go through: ${detail}`);
        } finally {
          setRequesting(false);
        }
      })();
    },
    [activeRestaurantId, requesting],
  );

  const resetScenarioRequest = useCallback(() => {
    setRequestNote(null);
    setRequestError(null);
  }, []);

  const scenarioRequest = useMemo<ScenarioRequest>(
    () => ({
      send: sendScenarioRequest,
      busy: requesting,
      note: requestNote,
      error: requestError,
      reset: resetScenarioRequest,
    }),
    [requestError, requestNote, requesting, resetScenarioRequest, sendScenarioRequest],
  );

  return useMemo(
    () => ({
      canWrite,
      readOnlyReason,
      busy,
      refusals,
      dismissRefusal,
      create,
      update,
      archive,
      ask,
      asking,
      proposal,
      dismiss,
      place,
      scenarios,
      scenarioRequest,
    }),
    [
      archive,
      ask,
      asking,
      busy,
      canWrite,
      create,
      dismiss,
      dismissRefusal,
      place,
      proposal,
      readOnlyReason,
      refusals,
      scenarioRequest,
      scenarios,
      update,
    ],
  );
}
