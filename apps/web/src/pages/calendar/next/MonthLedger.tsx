/**
 * MonthLedger — the month as a page of the book, and one day opened.
 *
 * The day is the unit of record: every cell is a ledger day, every event a
 * ruled line in it, and clicking a day opens that day's ledger beside the grid
 * (under it on a phone, where the grid is one week until it is asked for more).
 *
 * Deliveries are the spine — they carry the seal rule and sort to the top of
 * the day; a delivery that arrived is **ruled off** with the house double
 * rule, and a day whose whole delivery account is settled is ruled off as a
 * day, with the die pressed dry (no wax — the ceremony is rationed to the one
 * irreversible act on this page, which is deleting).
 *
 * Dragging a ribbon onto another day moves the event (PATCH eventDate). An
 * occurrence of a repeating series is deliberately NOT draggable: the gateway
 * has no per-occurrence route, so a drag would silently move the whole series.
 */

import { useState } from 'react';
import { X } from 'lucide-react';
import { useArrive } from '@/lib/mudavym/pageMotion';
import { Seal } from '../../../components/mudavym';
import { EM, clock, longDay, short, sinceOrUntil, span } from './cal-format';
import { isDelivery, orderStateWords, type CalEvent, type CalendarData } from './useCalendarNextData';
import { DayRecordMark, SkyMark, TakingsMark } from './SkyMark';
import { addDays, dayKey, parseDayKey, startOfWeek } from './cal-format';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MAX_RIBBONS = 2;
const MAX_MARKS = 3;

export type MovePatch = { eventDate?: string; eventDateEnd?: string; eventTime?: string; eventTimeEnd?: string };

export interface MonthLedgerProps {
  data: CalendarData;
  cursor: Date;
  selected: string | null;
  onSelect: (day: string | null) => void;
  onOpenEvent: (event: CalEvent) => void;
  /** One week of the month, days as marks: the phone's month. */
  compact?: boolean;
  /** With `compact`, every week rather than the cursor's own. */
  whole?: boolean;
  /** An entry was dropped on another day; the page says so and follows it. */
  onMove: (event: CalEvent, patch: MovePatch) => void;
}

export function Ribbon({
  event,
  ruled,
  onOpen,
  onDragStart,
  onDragEnd,
  dragging,
}: {
  event: CalEvent;
  ruled: boolean;
  onOpen: () => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  dragging?: boolean;
}) {
  // A later day of a multi-day entry is not draggable: the move would be
  // measured from the wrong day. The first day's line moves the entry.
  const movable = !event.isOccurrence && !event.continuesFrom && !!onDragStart;
  return (
    <button
      type="button"
      className="cn-ribbon cn-ink"
      data-spine={isDelivery(event)}
      data-ruled={ruled}
      data-dragging={dragging || undefined}
      draggable={movable}
      onDragStart={movable ? onDragStart : undefined}
      onDragEnd={movable ? onDragEnd : undefined}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      title={
        event.continuesFrom
          ? `${event.title} — continues from ${longDay(event.continuesFrom)}`
          : event.isOccurrence
            ? `${event.title} — an occurrence of a repeating event; open it to edit the series`
            : event.title
      }
    >
      <span className="cn-ribbon-text">
        {!event.allDay && !event.continuesFrom && event.startTime && (
          <span className="cn-ribbon-time">{clock(event.startTime)}</span>
        )}{' '}
        {short(event.title)}
      </span>
    </button>
  );
}

/** What the page can honestly say about an event's vendor and order links. */
export function LinkLine({ event, data }: { event: CalEvent; data: CalendarData }) {
  const bits: string[] = [];

  if (event.providerId) {
    if (!data.providersKnown) bits.push(`vendor ${EM} the vendor book has not answered`);
    else {
      const p = data.providersById?.get(event.providerId);
      bits.push(p ? p.name : 'vendor no longer in the book');
    }
  }

  if (event.orderId) {
    if (!data.ordersKnown) bits.push(`order ${EM} the orders book has not answered`);
    else {
      const o = data.ordersById?.get(event.orderId);
      bits.push(
        o
          ? `${o.orderNumber ? `order ${o.orderNumber}` : 'an order with no number'} · ${orderStateWords(o.status)}`
          : 'order no longer in the orders book',
      );
    }
  }

  if (event.isOccurrence) bits.push('occurrence of a repeating event');
  if (event.continuesFrom) bits.push(`continues from ${longDay(event.continuesFrom)}`);
  else if (event.endDate && event.endDate > event.date) bits.push(`until ${longDay(event.endDate)}`);
  if (bits.length === 0) return null;
  return <span className="cn-meta">{bits.join(' · ')}</span>;
}

export function DayLedger({
  day,
  data,
  onOpenEvent,
  onCreateAt,
  onClose,
}: {
  day: string;
  data: CalendarData;
  onOpenEvent: (e: CalEvent) => void;
  onCreateAt: (day: string) => void;
  /** Absent where the day is the whole view and there is nothing to go back to. */
  onClose?: () => void;
}) {
  const linesRef = useArrive<HTMLDivElement>(data.hasEvents);
  const all = data.byDay.get(day) ?? [];
  const sky = data.weather.byDay?.get(day) ?? null;
  const record = data.record.byDay?.get(day) ?? null;
  const deliveries = all.filter(isDelivery);
  const rest = all.filter((e) => !isDelivery(e));
  const ruledOffCount = deliveries.filter(data.isRuledOff).length;
  const dayRuledOff = deliveries.length > 0 && ruledOffCount === deliveries.length;
  const orderLinked = all.some((e) => e.orderId);

  const line = (e: CalEvent) => (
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
  );

  return (
    <section className="cn-ledger cn-panel" aria-label="The day">
      <div className="cn-panel-head">
        <h2 className="cn-h2">{longDay(day)}</h2>
        {onClose && (
          <button type="button" className="cn-btn cn-icon cn-ink" onClick={onClose} aria-label="Close this day">
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>

      {/* The sky over this day, or the record it holds — whichever side of
          today it falls on. Attribution travels with the mark (ADR 0111 §2).
          A passed day's net takings sit beside its covers HERE, in the opened
          day only; the month cell stays covers-only (ADR 0287). */}
      {(record || sky) && (
      <div className="cn-figures">
        {record ? (
          <DayRecordMark day={record} refused={!!data.record.window?.recordedRefusal} />
        ) : (
          <SkyMark reading={sky} />
        )}
        {record && (
          <TakingsMark
            day={record}
            currency={data.record.window?.currency}
            withheld={data.record.window?.takingsWithheld === true}
            refused={!!data.record.window?.recordedRefusal}
          />
        )}
        {sky && record && <SkyMark reading={sky} />}
      </div>
      )}
      {record && (
        <p className="cn-quiet">
          {record.line}
        </p>
      )}
      {!record && sky && (
        <p className="cn-quiet">
          {sky.shortForecast ? `${sky.shortForecast}. ` : ''}
          {sky.issuer}
          {sky.issuerDetail ? ` ${sky.issuerDetail}` : ''}, issued{' '}
          {sinceOrUntil(sky.issuedAt)}.
        </p>
      )}

      {all.length === 0 && (
        <p className="cn-quiet">
          {data.hasEvents ? 'Nothing on this day yet.' : 'What is on this day has not been read.'}
        </p>
      )}

      <div ref={linesRef}>
      {deliveries.length > 0 && (
        <div>
          <h3 className="cn-group">Deliveries</h3>
          {deliveries.map(line)}
          {dayRuledOff ? (
            <>
              <div className="cn-rule2" />
              <p className="cn-quiet cn-row">
                <Seal size={16} pressed />
                Ruled off — every delivery on this day arrived.
              </p>
            </>
          ) : (
            <p className="cn-quiet">
              {ruledOffCount > 0
                ? `${ruledOffCount} of ${deliveries.length} ruled off — the day is still open.`
                : 'The day is still open.'}
            </p>
          )}
        </div>
      )}

      {rest.length > 0 && (
        <div>
          <h3 className="cn-group">Also on the day</h3>
          {rest.map(line)}
        </div>
      )}
      </div>

      {orderLinked && !data.ordersKnown && (
        <p className="cn-quiet">
          The orders book has not answered, so an order-linked line can only be ruled off by the
          calendar&apos;s own status — not by the delivery actually landing.
        </p>
      )}

      <button type="button" className="cn-btn cn-ink" onClick={() => onCreateAt(day)}>
        Add to this day
      </button>
    </section>
  );
}

export default function MonthLedger({
  data,
  cursor,
  selected,
  onSelect,
  onOpenEvent,
  compact = false,
  whole = true,
  onMove,
}: MonthLedgerProps) {
  const [dragged, setDragged] = useState<CalEvent | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const strip = compact && !whole;
  const gridStart = startOfWeek(strip ? cursor : first);
  const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
  const weeks = strip ? 1 : Math.ceil((last.getDate() + ((first.getDay() + 6) % 7)) / 7);
  const today = dayKey(new Date());

  const drop = (target: string) => {
    const event = dragged;
    setDragged(null);
    setOver(null);
    if (!event || event.date === target) return;
    const shift = event.endDate
      ? Math.round((parseDayKey(target).getTime() - parseDayKey(event.date).getTime()) / 86_400_000)
      : 0;
    onMove(event, {
      eventDate: target,
      ...(event.endDate ? { eventDateEnd: dayKey(addDays(parseDayKey(event.endDate), shift)) } : {}),
    });
  };

  return (
    <div className="cn-month" data-compact={compact || undefined}>
      <div className="cn-grid" aria-hidden>
        {WEEKDAYS.map((w) => (
          <p key={w} className="cn-weekday">
            {w}
          </p>
        ))}
      </div>
      <div className="cn-grid" role="grid" aria-label={`Month ledger — ${cursor.getFullYear()}`}>
        {Array.from({ length: weeks * 7 }, (_, i) => {
          const d = addDays(gridStart, i);
          const key = dayKey(d);
          const events = data.byDay.get(key) ?? [];
          const outside = d.getMonth() !== cursor.getMonth();
          // Left of today the cell holds the record; right of it, the forecast.
          // That axis is the whole structural idea of the overlay (ADR 0111 §2).
          const past = key < today;
          // A passed day keeps a line only for what never arrived; the rest are marks, read by opening the day.
          const lines = compact
            ? []
            : events.filter((ev) => !past || (isDelivery(ev) && !data.isRuledOff(ev) && !ev.continuesFrom));
          const shown = lines.slice(0, lines.length > MAX_RIBBONS ? 1 : MAX_RIBBONS);
          const marks = events.filter((ev) => !shown.includes(ev));
          const sky = data.weather.byDay?.get(key) ?? null;
          const record = data.record.byDay?.get(key) ?? null;
          return (
            <div
              key={key}
              className="cn-cell cn-ink"
              role="gridcell"
              tabIndex={0}
              data-outside={outside}
              data-today={key === today}
              data-selected={selected === key}
              data-shut={record?.recorded?.excluded || undefined}
              data-dropzone={over === key || undefined}
              aria-label={`${longDay(key)} — ${events.length === 0 ? 'nothing written' : `${events.length} entries`}`}
              onClick={() => onSelect(selected === key ? null : key)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(selected === key ? null : key);
                }
              }}
              onDragOver={(e) => {
                if (!dragged) return;
                e.preventDefault();
                setOver(key);
              }}
              onDrop={(e) => {
                e.preventDefault();
                drop(key);
              }}
            >
              <span className="cn-daynum">{d.getDate()}</span>
              {!compact &&
                (past && record ? (
                  <DayRecordMark day={record} refused={!!data.record.window?.recordedRefusal} brief />
                ) : (
                  <SkyMark reading={sky} />
                ))}
              {shown.map((ev) => (
                <Ribbon
                  key={ev.id}
                  event={ev}
                  ruled={data.isRuledOff(ev)}
                  dragging={dragged?.id === ev.id}
                  onOpen={() => onOpenEvent(ev)}
                  onDragStart={() => setDragged(ev)}
                  onDragEnd={() => {
                    setDragged(null);
                    setOver(null);
                  }}
                />
              ))}
              {marks.length > 0 && (
                <span className="cn-marks" aria-hidden="true" title={marks.map((ev) => ev.title).join(', ')}>
                  {marks.slice(0, MAX_MARKS).map((ev) => (
                    <i key={ev.id} data-spine={isDelivery(ev) || undefined} data-ruled={data.isRuledOff(ev) || undefined} />
                  ))}
                  {marks.length > MAX_MARKS && <span>+{marks.length - MAX_MARKS}</span>}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
