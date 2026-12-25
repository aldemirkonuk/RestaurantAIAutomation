/**
 * AgendaRoll — the same book, unrolled: every day from the cursor forward that
 * has something written against it, in order. Days with nothing on them are
 * absent rather than drawn empty, because an agenda is a list of what exists.
 *
 * The window is finite and named (ninety days, `rangeFor('agenda')`), so the
 * end of the roll is the end of the window and not the end of the schedule —
 * the closing line says which.
 */

import { SkeletonRows } from '@/components/mudavym';
import { EM, addDays, dayKey, longDay, relDay, span } from './cal-format';
import { LinkLine } from './MonthLedger';
import { isDelivery, type CalEvent, type CalendarData } from './useCalendarNextData';

export interface AgendaRollProps {
  data: CalendarData;
  onOpenEvent: (e: CalEvent) => void;
  /** The phone's week: these seven days, not the ninety. */
  week?: boolean;
}

export default function AgendaRoll({ data, onOpenEvent, week }: AgendaRollProps) {
  const days = Array.from(data.byDay.keys())
    .filter((k) => k >= data.start && k <= data.end)
    .sort();

  const now = new Date();
  const near = new Set([-1, 0, 1].map((n) => dayKey(addDays(now, n))));

  if (days.length === 0 && data.isLoading && !data.hasEvents) return <SkeletonRows rows={6} rowHeight={72} />;

  if (days.length === 0) {
    return (
      <p className="cn-quiet">
        {data.hasEvents
          ? week
            ? 'Nothing is written this week.'
            : 'Nothing is written in the next ninety days.'
          : `${EM} The book has not answered yet.`}
      </p>
    );
  }

  return (
    <div>
      {days.map((key) => {
        const events = data.byDay.get(key) ?? [];
        return (
          <div key={key} className="cn-agenda-day">
            <h2 className="cn-agenda-key">
              {near.has(key) ? `${relDay(key)}, ${longDay(key)}` : longDay(key)}
            </h2>
            <div>
              {events.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  className="cn-line cn-ink"
                  data-spine={isDelivery(e)}
                  data-ruled={data.isRuledOff(e)}
                  onClick={() => onOpenEvent(e)}
                >
                  <span className="cn-when">
                    {e.continuesFrom ? span(null, null, true) : span(e.startTime, e.endTime, e.allDay)}
                  </span>
                  <span className="cn-entry">
                    <b>{e.title}</b>
                    <LinkLine event={e} data={data} />
                  </span>
                </button>
              ))}
            </div>
          </div>
        );
      })}
      {!week && (
        <p className="cn-quiet">This list stops at {longDay(data.end)}. Later entries are in the month view.</p>
      )}
    </div>
  );
}
