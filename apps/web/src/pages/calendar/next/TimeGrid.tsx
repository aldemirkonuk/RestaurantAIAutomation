/**
 * TimeGrid — the week and the day, at the magnification where hours matter.
 * One component serves both: a day is a week with a single column.
 *
 * Three gestures on one pointer model:
 *  - drag a block            → move it (another hour, another day);
 *  - drag its bottom handle  → resize it (a later end time);
 *  - click an empty slot     → open the sheet on that hour.
 *
 * The drag is deliberately UN-EASED: the block tracks the finger with no
 * interpolation, because easing between 15-minute snaps would draw times the
 * operator never chose. Only the settle back into the grid after a commit is a
 * token motion (`tuck`, the spring for things that moved under a finger).
 *
 * Honesty: an event the gateway sent with no `event_time` cannot be placed on
 * an hour, so it sits in the all-day strip with an em dash for its time. It is
 * never drawn at midnight and never at "09:00 by default".
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useIsPhone } from '../../../hooks/useIsPhone';
import { animate, settle } from '../../../lib/mudavym/motion';
import { useReflow } from '../../../lib/mudavym/pageMotion';
import {
  EM,
  addDays,
  clock,
  dayKey,
  fromMinutes,
  longDay,
  parseDayKey,
  short,
  snapMinutes,
  startOfWeek,
  toMinutes,
} from './cal-format';
import type { MovePatch } from './MonthLedger';
import { isDelivery, type CalEvent, type CalendarData } from './useCalendarNextData';

const HOUR_PX = 44;
/** On a phone an hour is tall enough for two thumbs: open it above, stretch it below. */
const HOUR_PX_PHONE = 88;
const TOUCH = 44;
const START_HOUR = 6;
const END_HOUR = 24;
const START_MIN = START_HOUR * 60;
const END_MIN = END_HOUR * 60;
const DEFAULT_MINUTES = 60;

type DragMode = 'move' | 'resize';
interface Drag {
  id: string;
  mode: DragMode;
  dMin: number;
  dDay: number;
}

export interface TimeGridProps {
  data: CalendarData;
  cursor: Date;
  days: 1 | 7;
  onOpenEvent: (e: CalEvent) => void;
  onCreateAt: (day: string, hour: number) => void;
  /** A block was dropped elsewhere or stretched; the page says so and follows it. */
  onMove: (event: CalEvent, patch: MovePatch) => void;
}

/** Where an event sits on the hour ruler, or null when it has no recorded time. */
export function placed(e: CalEvent): { start: number; end: number } | null {
  if (e.allDay || e.continuesFrom) return null;
  const start = toMinutes(e.startTime);
  if (start === null) return null;
  const rawEnd = toMinutes(e.endTime);
  const end = rawEnd !== null && rawEnd > start ? rawEnd : start + DEFAULT_MINUTES;
  return { start, end };
}

/** One day's column. A block that moved slides to its new time. */
function DayColumn({ places, children }: { places: string; children: ReactNode }) {
  const ref = useReflow<HTMLDivElement>(places);
  return (
    <div ref={ref} className="cn-col">
      {children}
    </div>
  );
}

export default function TimeGrid({ data, cursor, days, onOpenEvent, onCreateAt, onMove }: TimeGridProps) {
  const isPhone = useIsPhone();
  const hourPx = isPhone ? HOUR_PX_PHONE : HOUR_PX;
  const bodyRef = useRef<HTMLDivElement | null>(null);
  /** A block let go somewhere else was moved, not pressed. */
  const letGo = useRef(false);
  const originRef = useRef<{ x: number; y: number; colWidth: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;

  const columns =
    days === 7
      ? Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(cursor), i))
      : [new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate())];
  const keys = columns.map(dayKey);
  const today = dayKey(new Date());
  const template = `56px repeat(${columns.length}, minmax(0, 1fr))`;

  /** Commit whatever the drag ended on. Held in a ref so the window listeners
   *  are installed once per gesture rather than once per pointermove. */
  const commit = useCallback(
    (finished: Drag) => {
      if (finished.dMin === 0 && finished.dDay === 0) return;
      const event = data.events.find((x) => x.id === finished.id);
      const p = event ? placed(event) : null;
      if (!event || !p) return;
      if (finished.mode === 'resize') {
        const end = Math.min(END_MIN, Math.max(p.start + 15, p.end + finished.dMin));
        if (end === p.end) return;
        onMove(event, { eventTimeEnd: fromMinutes(end) });
        return;
      }
      const start = Math.min(END_MIN - 15, Math.max(START_MIN, p.start + finished.dMin));
      const end = Math.min(END_MIN, start + (p.end - p.start));
      onMove(event, {
        eventDate: dayKey(addDays(parseDayKey(event.date), finished.dDay)),
        eventTime: fromMinutes(start),
        eventTimeEnd: fromMinutes(end),
      });
    },
    [data, onMove],
  );
  const commitRef = useRef(commit);
  commitRef.current = commit;

  const dragging = drag !== null;

  // Taller hours show fewer of them, so the phone opens on the day's first entry.
  const first = keys
    .flatMap((key) => (data.byDay.get(key) ?? []).map(placed))
    .reduce<number | null>((least, p) => (p && (least === null || p.start < least) ? p.start : least), null);
  const opened = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!isPhone || !bodyRef.current || first === null || opened.current === keys[0]) return;
    opened.current = keys[0];
    bodyRef.current.scrollTop = Math.max(0, ((first - START_MIN) / 60 - 0.5) * hourPx);
  });

  // Window-level listeners: a fast pointer leaves the block behind, and the
  // gesture must still finish (and commit) rather than sticking mid-air.
  useEffect(() => {
    if (!dragging) return;
    const onMove = (ev: PointerEvent) => {
      const origin = originRef.current;
      const cur = dragRef.current;
      if (!origin || !cur) return;
      const dMin = snapMinutes(((ev.clientY - origin.y) / hourPx) * 60, 15);
      const dDay = cur.mode === 'move' ? Math.round((ev.clientX - origin.x) / origin.colWidth) : 0;
      if (dMin === cur.dMin && dDay === cur.dDay) return;
      setDrag({ ...cur, dMin, dDay });
    };
    const onUp = () => {
      const cur = dragRef.current;
      originRef.current = null;
      setDrag(null);
      if (!cur || (cur.dMin === 0 && cur.dDay === 0)) return;
      letGo.current = true;
      setTimeout(() => (letGo.current = false), 0);
      // Back to where the book still has it; it slides on once the move is saved.
      const block = bodyRef.current?.querySelector<HTMLElement>('.cn-block[data-dragging]');
      if (block && cur.mode === 'move')
        animate(
          block,
          [
            { transform: `translate(${cur.dDay * 100}%, ${(cur.dMin / 60) * hourPx}px)` },
            { transform: 'none' },
          ],
          settle,
          { fill: 'none' },
        );
      commitRef.current(cur);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [dragging, hourPx]);

  const beginDrag = (e: React.PointerEvent, event: CalEvent, mode: DragMode) => {
    // An occurrence has no row of its own: the gateway exposes no
    // `events/:id/occurrence` route, so dragging one would silently move the
    // whole series. The sheet says so; the grid simply does not offer it.
    if (event.isOccurrence) return;
    e.stopPropagation();
    if (mode === 'resize') e.preventDefault();
    const rect = bodyRef.current?.getBoundingClientRect();
    const colWidth = rect ? (rect.width - 56) / columns.length : 1;
    originRef.current = { x: e.clientX, y: e.clientY, colWidth: colWidth || 1 };
    setDrag({ id: event.id, mode, dMin: 0, dDay: 0 });
  };

  return (
    <div className="cn-time" style={{ '--cn-hour': `${hourPx}px` } as CSSProperties}>
      <div className="cn-time-head" style={{ gridTemplateColumns: template }}>
        <span />
        {columns.map((d) => (
          <span key={dayKey(d)} data-today={dayKey(d) === today}>
            {d.toLocaleDateString('en-US', { weekday: 'short' })}{' '}
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>{d.getDate()}</span>
          </span>
        ))}
      </div>

      {/* all-day, and anything the gateway sent without a time */}
      <div className="cn-allday" style={{ gridTemplateColumns: template }}>
        <span className="cn-hour" style={{ height: 'auto', borderTop: 0, paddingTop: 8 }}>
          all day
        </span>
        {keys.map((key) => (
          <div key={key}>
            {(data.byDay.get(key) ?? [])
              .filter((e) => !placed(e))
              .map((e) => (
                <button
                  key={e.id}
                  type="button"
                  className="cn-ribbon cn-ink"
                  data-spine={isDelivery(e)}
                  data-ruled={data.isRuledOff(e)}
                  onClick={() => onOpenEvent(e)}
                  title={
                    e.continuesFrom
                      ? `${e.title} — continues from ${longDay(e.continuesFrom)}`
                      : e.allDay
                        ? e.title
                        : `${e.title} — no time recorded`
                  }
                >
                  <span className="cn-ribbon-text">
                    {!e.allDay && !e.continuesFrom && <span className="cn-ribbon-time">{EM}</span>}{' '}
                    {short(e.title)}
                  </span>
                </button>
              ))}
          </div>
        ))}
      </div>

      <div className="cn-time-body" ref={bodyRef} style={{ gridTemplateColumns: template }}>
        <div className="cn-hours">
          {Array.from({ length: END_HOUR - START_HOUR }, (_, i) => (
            <div key={i} className="cn-hour">
              {String(START_HOUR + i).padStart(2, '0')}:00
            </div>
          ))}
        </div>
        {keys.map((key) => (
          <DayColumn
            key={key}
            places={(data.byDay.get(key) ?? []).map((e) => `${e.id}@${placed(e)?.start ?? ''}`).join('|')}
          >
            {Array.from({ length: END_HOUR - START_HOUR }, (_, i) => (
              // Pointer affordance only; the keyboard route to the same sheet
              // is the header's "New event" and the day ledger's "Add to this
              // day", both real buttons.
              <div
                key={i}
                className="cn-slot"
                aria-hidden
                onClick={() => onCreateAt(key, START_HOUR + i)}
              />
            ))}
            {(data.byDay.get(key) ?? []).map((e) => {
              const p = placed(e);
              if (!p) return null;
              const d = drag && drag.id === e.id ? drag : null;
              const resizing = d?.mode === 'resize';
              const start = d && !resizing ? p.start + d.dMin : p.start;
              const end = resizing
                ? Math.max(p.start + 15, p.end + d.dMin)
                : start + (p.end - p.start);
              const top = ((start - START_MIN) / 60) * hourPx;
              const height = Math.max(isPhone ? TOUCH : 22, ((end - start) / 60) * hourPx);
              const handle = isPhone ? Math.min(TOUCH, height - TOUCH) : 8;
              return (
                <div
                  key={e.id}
                  data-key={e.id}
                  className="cn-block"
                  data-spine={isDelivery(e)}
                  data-ruled={data.isRuledOff(e)}
                  data-dragging={d ? true : undefined}
                  style={{
                    top,
                    height,
                    transform: d && d.dDay ? `translateX(${d.dDay * 100}%)` : undefined,
                  }}
                  onPointerDown={(ev) => beginDrag(ev, e, 'move')}
                >
                  <button
                    type="button"
                    className="cn-block-open"
                    style={{ paddingBottom: e.isOccurrence ? undefined : Math.max(handle, 4) }}
                    onClick={() => {
                      if (!letGo.current) onOpenEvent(e);
                    }}
                  >
                    <span className="cn-ribbon-time">{d ? fromMinutes(start) : clock(e.startTime)}</span>{' '}
                    <span style={{ fontWeight: 600 }}>{e.title}</span>
                  </button>
                  {!e.isOccurrence && handle >= 8 && (
                    <button
                      type="button"
                      className="cn-handle"
                      style={{ height: handle }}
                      aria-label={`Resize ${e.title}`}
                      onPointerDown={(ev) => beginDrag(ev, e, 'resize')}
                    />
                  )}
                </div>
              );
            })}
          </DayColumn>
        ))}
      </div>
    </div>
  );
}
