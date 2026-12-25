import { useState, type MutableRefObject } from 'react';
import { EmptyState } from '@/components/mudavym/EmptyState';
import { Collapse } from '@/components/mudavym/Collapse';
import { Figure } from '@/components/mudavym';
import { useArrive, useReflow } from '@/lib/mudavym/pageMotion';
import { clock, dayKey, longDay, parseDayKey, relDay } from './cal-format';
import { isDelivery, type CalEvent, type CalendarData } from './useCalendarNextData';
import { orderNote, type WeekAhead } from './week-ahead';

interface Line {
  event: CalEvent;
  /** Printed above the line when it is the first of its group. */
  head: string | null;
  late: boolean;
  when: string;
}

function linesOf(ahead: WeekAhead, now: Date): Line[] {
  const tomorrow = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const lines: Line[] = ahead.notArrived.map((event, i) => ({
    event,
    head: i === 0 ? 'Not marked arrived' : null,
    late: true,
    when: relDay(event.date, now).split(',')[0],
  }));
  for (const { key, items } of ahead.days) {
    const name =
      key === dayKey(now)
        ? 'Today'
        : key === tomorrow
          ? 'Tomorrow'
          : parseDayKey(key).toLocaleDateString('en-US', { weekday: 'long' });
    items.forEach((event, i) =>
      lines.push({
        event,
        head: i === 0 ? name : null,
        late: false,
        when: event.allDay || event.continuesFrom ? 'All day' : event.startTime ? clock(event.startTime) : 'Any time',
      }),
    );
  }
  return lines;
}

const keyOf = ({ event, late }: Line) => `${event.id}-${late}`;

export default function ThisWeek({
  data,
  ahead,
  now,
  most,
  onOpenEvent,
  onCreate,
}: {
  data: CalendarData;
  ahead: WeekAhead;
  now: Date;
  /** How many lines stand open; the rest fold. */
  most: number;
  onOpenEvent: (e: CalEvent) => void;
  onCreate: () => void;
}) {
  const [all, setAll] = useState(false);
  const lines = linesOf(ahead, now);
  const top = lines.slice(0, most);
  const arriveRef = useArrive<HTMLDivElement>(data.hasEvents);
  const moveRef = useReflow<HTMLDivElement>(top.map(keyOf).join('|'));
  const listRef = (el: HTMLDivElement | null) => {
    for (const r of [arriveRef, moveRef]) (r as MutableRefObject<HTMLDivElement | null>).current = el;
  };
  const rest = lines.length - most;

  const draw = (line: Line) => {
    const { event, head, late, when } = line;
    const order = isDelivery(event) ? orderNote(event, data) : null;
    return (
      <div key={keyOf(line)} data-key={keyOf(line)}>
        {head && (
          <h3 className="cn-group" data-late={late || undefined}>
            {head}
          </h3>
        )}
        <button
          type="button"
          className="cn-line cn-ink"
          data-spine={isDelivery(event)}
          onClick={() => onOpenEvent(event)}
          title={late ? `Was due ${longDay(event.date)}` : undefined}
        >
          <span className="cn-when">{when}</span>
          <span className="cn-entry">
            <b>{event.title}</b>
            {order && (
              <span className="cn-meta" data-act={order.act || undefined}>
                {order.words}
              </span>
            )}
          </span>
        </button>
      </div>
    );
  };

  if (!data.hasEvents) {
    return (
      <section className="cn-panel" aria-label="This week" aria-busy={data.isLoading || undefined}>
        <h2 className="cn-h2">This week</h2>
        {data.isLoading ? (
          <div className="cn-wait" aria-hidden="true">
            {Array.from({ length: most }, (_, i) => (
              <i key={i} />
            ))}
          </div>
        ) : (
          <p className="cn-quiet">Unknown until the calendar can be read.</p>
        )}
      </section>
    );
  }

  return (
    <section className="cn-panel" aria-label="This week">
      <div className="cn-panel-head">
        <h2 className="cn-h2">This week</h2>
        {ahead.arrivedToday > 0 && (
          <span className="cn-meta">
            <Figure value={ahead.arrivedToday} /> arrived today
          </span>
        )}
      </div>
      {lines.length === 0 ? (
        data.events.length === 0 && !data.noRestaurant && !data.forbidden ? (
          <EmptyState
            compact
            sentence="Nothing planned yet. Start with your next delivery."
            action={{ label: 'Add a delivery', onClick: onCreate }}
          />
        ) : (
          <p className="cn-quiet">
            {data.hiddenByFilter > 0 ? 'Nothing here matches the filter.' : 'Nothing left to prepare.'}
          </p>
        )
      ) : (
        <div>
          <div ref={listRef}>{top.map(draw)}</div>
          {rest > 0 && (
            <>
              <Collapse open={all}>{lines.slice(most).map(draw)}</Collapse>
              <button type="button" className="cn-more cn-ink" aria-expanded={all} onClick={() => setAll((v) => !v)}>
                {all ? 'Show less' : `${rest} more`}
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
