/**
 * An average check that would rest on no priced check (r113 reports-2).
 *
 * The till's headline divides by the checks that carry a total and is null
 * when none does (#2840). The goal store cannot hold that null as a reading:
 * `analytics_goals.current_value` read 0, so an average-check goal whose
 * window held only unpriced checks was scored at 0 of its target. A goal
 * whose average is not known is refused with this sentence instead: the
 * refusal is recorded in `current_unread` (`presentStoredReading`), and the
 * goals desk prints it under "could not be scored", as it does for an
 * uncosted order (`UncostedOrdersError`) or a line with no bottle figure.
 */
export class UnpricedChecksError extends Error {
  constructor(readonly checks: number) {
    super(
      checks === 0
        ? "The average check is not known: no check closed in this window, and an average over no checks is not 0. It is read once a check closes."
        : checks === 1
          ? "The average check is not known: the one check in this window carries no total, so an average would read 0 rather than true. It is read once the till sends a check's total."
          : `The average check is not known: none of the ${checks} checks in this window carries a total, so an average would read 0 rather than true. It is read once the till sends a check's total.`,
    );
    this.name = "UnpricedChecksError";
  }
}

/**
 * Why a level goal with a deadline has no pace when it was set with no
 * reading (an average check over unpriced checks, r113 reports-2). A level's
 * schedule runs from its baseline (goal-score.ts), and nothing backfills one:
 * a later reading is dated after the schedule's start, so a pace drawn from it
 * would be fiction. Sent as `paceUnread` so the desk says why, not "not computed".
 */
export const LEVEL_NO_START_PACE =
  "This goal was set when its figure was not known, so there is no starting point to pace the deadline from. The goal is still scored against its target; set it again once the figure is known to have a pace.";
