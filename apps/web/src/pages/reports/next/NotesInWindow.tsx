/**
 * "Notes in this window" (r115 reports-g4): the day notes under the till's
 * full-screen drawing, oldest first. On a drawing with ticks each row is a
 * button that walks the hover detail to its day; on any other (a table, the
 * heat map) the row is only read.
 */
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { GraphType } from './rp-sheet';
import type { DayNoteRow } from './rp-day-notes';

const TICKED: readonly GraphType[] = ['line', 'area', 'bars', 'combo'];

/**
 * Puts the chart's own hover on the slot under `label`'s tick, through the
 * pointer path the chart already answers, so the crosshair, the detail and the
 * spoken line are the ones a pointer gets. False when that slot has no tick
 * here (the drawing is zoomed to other days).
 */
export function walkTipTo(root: ParentNode | null | undefined, label: string): boolean {
  const tick = Array.from(root?.querySelectorAll<SVGElement>('.rp-note-tick') ?? []).find((t) => t.dataset.at === label);
  const chart = tick?.closest<HTMLElement>('.recharts-wrapper');
  if (!tick || !chart) return false;
  const t = tick.getBoundingClientRect();
  const c = chart.getBoundingClientRect();
  const at = { bubbles: true, clientX: t.left + t.width / 2, clientY: c.top + c.height / 2 };
  // The first brings back a detail Escape had put away; the second moves it.
  chart.dispatchEvent(new MouseEvent('pointermove', at));
  chart.dispatchEvent(new MouseEvent('mousemove', at));
  return true;
}

export default function NotesInWindow({ rows, last, graph }: { rows: DayNoteRow[]; last: string; graph: GraphType }) {
  const ref = useRef<HTMLElement>(null);
  const [missed, setMissed] = useState<string | null>(null);
  const ticked = TICKED.includes(graph);
  const walk = (r: DayNoteRow) =>
    setMissed(walkTipTo(ref.current?.closest('.rp-flat__body'), r.at ?? '') ? null : `${r.day} is not on this drawing.`);
  return (
    <section ref={ref} className="rp-notes" aria-label="Notes in this window">
      <p className="rp-eyebrow">Notes in this window</p>
      {rows.length === 0 ? (
        <p className="rp-cap">No day note was written in this window.</p>
      ) : (
        <ul className="rp-notes__list">
          {rows.map((r) => (
            <li key={r.id}>
              {ticked && r.at !== null ? (
                <button type="button" className="rp-notes__row rp-ink rp-focus" onClick={() => walk(r)}>
                  <b>{r.day}</b> {r.words}
                </button>
              ) : (
                <p className="rp-notes__row">
                  <b>{r.day}</b> {r.words}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="rp-cap" role="status">
        {missed}
      </p>
      <p className="rp-cap">
        <Link to={`/calendar?date=${last}`} className="rp-link rp-ink rp-focus rp-hit">
          Write one in the calendar
        </Link>{' '}
        A note is written there, from a meeting that has ended.
      </p>
    </section>
  );
}
