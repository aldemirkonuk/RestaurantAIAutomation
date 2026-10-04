/**
 * Booth & events — the row a booth, fair or event check is read in (ADR 0302).
 *
 * THE RULING
 * ----------
 * AW24, founder, 2026-10-04: "Own row, POS field (Recommended)". A check the
 * POS rang up as a booth or event (`pos_checks.channel = 'booth_event'`) is
 * its own row, "Booth & events", in staff and table figures, and it still
 * counts in takings. A check whose POS named no channel is table service.
 *
 * WHY
 * ---
 * The analytics walk on Tuzlu Rüzgar (2026-10-03) found the street-fair
 * booth's two checks ($7,709.52, rung up under Kerem, no covers, no tip)
 * scored as Kerem's table service: +27.6% average check and a 9.82% tip rate
 * at 42 days, against a booth-free $192.25 and 12.87%. A booth day is not a
 * shift on the floor, so it leaves every per-server and per-table figure (the
 * rows, the peer ranking, the table-adjusted fit, the correlations, the
 * drivers, the hot tables) and is shown once, apart, here.
 *
 * ONE BASIS WITH THE SERVER ROWS
 * ------------------------------
 * The row is folded exactly as a server's row is in
 * `TableAnalyticsService.getWaiterPerformance`: takings are the sum of the
 * checks' totals, the tip rate is tips over the totals of the checks that
 * carried a tip, wine attach is the share of checks with a wine line. A
 * parity test (`booth-and-events.spec.ts`) re-reads the same checks as one
 * server's and requires the same figures, so a change of money basis on one
 * side and not the other fails a test instead of drifting.
 *
 * Pure: a fold over the checks the caller already read. No query, no N+1.
 */

export const BOOTH_AND_EVENTS = "Booth & events";

/** The check fields this file reads. */
export interface ChannelCheck {
  channel?: unknown;
  total?: number | null;
  tip?: number | null;
  covers?: number | null;
  items?: unknown;
}

/**
 * True for a check the POS rang up as a booth or event. Exact: the column's
 * CHECK admits only 'table' and 'booth_event', and a null channel is table
 * service. Nothing is read from the table ref.
 */
export function isBoothOrEvent(
  c: { channel?: unknown } | null | undefined,
): boolean {
  return c?.channel === "booth_event";
}

export interface BoothAndEventsRow {
  label: string;
  checks: number;
  revenue: number;
  covers: number;
  avgCheck: number | null;
  wineAttachRate: number | null;
  tipPct: number | null;
  revenuePerCover: number | null;
}

/**
 * The window's booth and event checks as one row, or null when it held none.
 * The caller passes every check it read; this keeps only the booth ones.
 */
export function boothAndEventsRow(
  checks: ReadonlyArray<ChannelCheck>,
): BoothAndEventsRow | null {
  let revenue = 0;
  let count = 0;
  let covers = 0;
  let wineChecks = 0;
  let tips = 0;
  let totalWithTip = 0;
  for (const c of checks) {
    if (!isBoothOrEvent(c)) continue;
    revenue += c.total || 0;
    count += 1;
    covers += c.covers || 0;
    const items: any[] = Array.isArray(c.items) ? c.items : [];
    wineChecks += items.some((it) => it?.is_wine) ? 1 : 0;
    if (c.tip != null && c.total) {
      tips += c.tip;
      totalWithTip += c.total;
    }
  }
  if (count === 0) return null;
  return {
    label: BOOTH_AND_EVENTS,
    checks: count,
    revenue,
    covers,
    avgCheck: revenue / count,
    wineAttachRate: wineChecks / count,
    tipPct: totalWithTip > 0 ? tips / totalWithTip : null,
    revenuePerCover: covers > 0 ? revenue / covers : null,
  };
}
