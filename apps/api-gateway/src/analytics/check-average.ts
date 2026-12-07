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
        : `The average check is not known: ${checks === 1 ? "the one check in this window carries" : `none of the ${checks} checks in this window carries`} a total, so an average would read 0 rather than true. It is read once the till sends a check's total.`,
    );
    this.name = "UnpricedChecksError";
  }
}
