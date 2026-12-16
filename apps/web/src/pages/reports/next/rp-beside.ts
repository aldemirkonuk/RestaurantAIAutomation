/**
 * Lay two cuttings beside each other in full screen (r113 g5; Grafana Explore's
 * split view). `&beside=<id>` names a second cutting on the reader's sheet.
 *
 * The call (the session's, under the 2026-11-07 /goal):
 * - The flat view renders an empty slot, and the named cutting's own card
 *   portals its full-screen body into it. It reads the same Register it reads
 *   on the sheet, so there is no second request, and a cutting withheld from
 *   the reader's role says there exactly what it says on the card.
 * - Two registers are never mixed in one chart: they differ in units and
 *   windows (rp-combo.ts rule 1). Side by side, each keeps its own axis.
 * - Rejected: lifting every renderer into ReportsNext so the dialog could draw
 *   any cutting itself (a second data path, and memo churn across the page);
 *   a shared crosshair (only the till has dated x values).
 *
 * The slot is one element at a time (only the topmost flat dialog exists), held
 * here and read with `useSyncExternalStore`, so the card that owns the register
 * learns of it without the page threading a ref through every cutting.
 */
import { useSyncExternalStore } from 'react';
import { CATALOGUE } from './rp-catalogue';
import { isAnalysisId, type AnalysisId } from './rp-sheet';

/** The search parameter: `/reports?flat=till&beside=seats`. */
export const BESIDE_PARAM = 'beside';

let slot: HTMLElement | null = null;
const subs = new Set<() => void>();

/** The flat view's ref callback for its beside pane. */
export function setBesideSlot(el: HTMLElement | null): void {
  if (slot === el) return;
  slot = el;
  subs.forEach((f) => f());
}

function subscribe(f: () => void): () => void {
  subs.add(f);
  return () => subs.delete(f);
}

/** The pane to portal into, while this card is the one laid beside; null otherwise. */
export function useBesideSlot(on: boolean): HTMLElement | null {
  const el = useSyncExternalStore(subscribe, () => slot, () => null);
  return on ? el : null;
}

/** What may be laid beside `flat`: the other cuttings on the sheet, in its read order. */
export function besideOptions(order: readonly AnalysisId[], flat: AnalysisId): Array<{ id: AnalysisId; title: string }> {
  return order.filter((id) => id !== flat).map((id) => ({ id, title: CATALOGUE[id].title }));
}

/** The polite line for a `beside` the sheet cannot honour; the param is dropped with it. */
export function besideDroppedSentence(asked: string, flatTitle: string): string {
  const named = isAnalysisId(asked) ? CATALOGUE[asked].title : `“${asked}”`;
  return isAnalysisId(asked) && CATALOGUE[asked].title === flatTitle
    ? `The link asked to lay ${named} beside itself, so it is shown alone.`
    : `The link asked to lay ${named} beside ${flatTitle}. It is not on this sheet, so ${flatTitle} is shown alone.`;
}
