/**
 * The desk's three quiet lists: the week ahead, what is running low, and what
 * happened lately. Each says a failed read in words and never draws it empty.
 */

import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Arriving, Figure, SkeletonRows } from '@/components/mudavym';
import { useCalendarEvents } from '@/hooks/queries/useCalendarQueries';
import type { CalendarEvent } from '@/services/api/calendar';
import type { InventoryItem } from '@/services/api/types';
import { useReflow } from '@/lib/mudavym/pageMotion';
import { formatNumber } from '@/lib/utils';
import type { ActivityItem } from './useDashboardNextData';
import { DASH, dateIn, eventKindWords, localDateStr, parseDateStr, timeAgo } from './format';
import { TryAgain } from './TryAgain';

/** One tab's worth: the tab names it, so the panel says its name only to a screen reader. */
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title}>{children}</section>;
}

function EmptyLine({ children }: { children: ReactNode }) {
  return <p className="dn-note pt-4">{children}</p>;
}

function Loading({ rows, rowHeight = 49 }: { rows: number; rowHeight?: number }) {
  return (
    <div className="dn-list">
      <Arriving ready={false} shape={<SkeletonRows rows={rows} rowHeight={rowHeight} />}>
        {null}
      </Arriving>
    </div>
  );
}

/* ── This week ──────────────────────────────────────────────────────────── */

export function WeekAhead({
  restaurantId,
  zone = null,
}: {
  restaurantId: string | null;
  zone?: string | null;
}) {
  // DASH-W20: the week starts on the house's today, not the device's.
  const todayStr = dateIn(new Date(), zone);
  const end = parseDateStr(todayStr);
  end.setDate(end.getDate() + 6);
  const query = useCalendarEvents(restaurantId ?? '', {
    startDate: todayStr,
    endDate: localDateStr(end),
  });

  const events: CalendarEvent[] = (query.data ?? [])
    .slice()
    .sort((a, b) => (a.date + (a.startTime ?? '')).localeCompare(b.date + (b.startTime ?? '')));

  return (
    <Panel title="This week">
      {query.isLoading && <Loading rows={4} />}
      {query.isError && (
        <EmptyLine>
          {DASH} The calendar couldn’t be reached just now.
          <TryAgain onRetry={() => query.refetch()} />
        </EmptyLine>
      )}
      {!query.isLoading && !query.isError && events.length === 0 && (
        <EmptyLine>Nothing on the calendar this week.</EmptyLine>
      )}
      {!query.isLoading && events.length > 0 && (
        <ul className="dn-list mdv-handed">
          {events.slice(0, 6).map((ev) => (
            <li key={ev.id} className="dn-line">
              {/* DASH-W32: the kind in words, never a code. */}
              <span className="min-w-0">
                <span className="dn-line__name">
                  {ev.title}
                  {eventKindWords(ev.type) ? <span className="text-inkm-4"> · {eventKindWords(ev.type)}</span> : null}
                </span>
              </span>
              <span className="dn-line__num">
                <small>
                  {parseDateStr(ev.date).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' })}
                  {ev.allDay || !ev.startTime ? '' : ` ${ev.startTime.slice(0, 5)}`}
                </small>
              </span>
            </li>
          ))}
        </ul>
      )}
      <Link to="/calendar" className="dn-link">
        {events.length > 6 ? `${events.length - 6} more on the calendar` : 'Open the calendar'}
      </Link>
    </Panel>
  );
}

/* ── Running low ────────────────────────────────────────────────────────── */

/**
 * The low-stock endpoint returns raw `v_low_stock_items` rows in snake_case
 * (`wine_name`, `stock_live`, `threshold_min`, `vintage`) — verified against
 * the running gateway — while the web `InventoryItem` type promises camelCase.
 * `inventoryApi.getLowStockItems` now normalizes that at the service boundary
 * (`services/api/inventory.ts`, `normalizeInventoryItem`); the raw fallback
 * below is kept so the panel stays correct if a caller ever hands it rows that
 * skipped the service.
 */
interface RawLowStockFields {
  wine_name?: string | null;
  stock_live?: number;
  threshold_min?: number;
  vintage?: number | null;
}

export function lowStockView(it: InventoryItem) {
  const raw = it as InventoryItem & RawLowStockFields;
  return {
    id: it.id,
    name: it.wineName ?? raw.wine_name ?? null,
    vintage: it.wineVintage ?? raw.vintage ?? null,
    stock: it.stockLive ?? raw.stock_live ?? null,
    min: it.thresholdMin ?? raw.threshold_min ?? null,
  };
}

export function shortestFirst(items: InventoryItem[] | null | undefined) {
  return (items ?? [])
    .map(lowStockView)
    .sort((a, b) => (a.stock ?? 0) - (a.min ?? 0) - ((b.stock ?? 0) - (b.min ?? 0)));
}

export function LowStockPanel({
  items,
  onRetry,
}: {
  items: InventoryItem[] | null | undefined;
  /** DASH-W19: reads the list again after a failed read. */
  onRetry?: () => unknown;
}) {
  const sorted = shortestFirst(items);
  const [all, setAll] = useState(false);
  const shown = all ? sorted : sorted.slice(0, 5);
  const listRef = useReflow<HTMLUListElement>(shown.map((i) => i.id).join(','));

  return (
    <Panel title="Running low">
      {items === undefined && <Loading rows={5} />}
      {items === null && (
        <EmptyLine>
          {DASH} Stock levels couldn’t be reached just now.
          {onRetry && <TryAgain onRetry={onRetry} />}
        </EmptyLine>
      )}
      {items != null && items.length === 0 && (
        <EmptyLine>Nothing is running low.</EmptyLine>
      )}
      {items != null && sorted.length > 0 && (
        <ul ref={listRef} className="dn-list mdv-handed">
          {shown.map((it) => {
            const row = (
              <>
                <span className="min-w-0">
                  <span className="dn-line__name">
                    {it.name ?? 'Unnamed item'}
                    {it.vintage ? <span className="text-inkm-4"> {it.vintage}</span> : null}
                  </span>
                </span>
                <span className="dn-line__num">
                  <span className={it.stock === 0 ? 'font-semibold text-seal' : 'font-semibold'}>
                    <Figure value={it.stock} format={formatNumber} empty={DASH} />
                  </span>
                  <small> / min {it.min == null ? DASH : formatNumber(it.min)}</small>
                </span>
              </>
            );
            return (
              <li key={it.id} data-key={it.id}>
                {it.name ? (
                  <Link to={`/inventory?wine=${encodeURIComponent(it.name)}`} className="dn-line">
                    {row}
                  </Link>
                ) : (
                  <div className="dn-line">{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-wrap gap-x-6">
        {sorted.length > 5 && (
          <button type="button" className="dn-link" aria-expanded={all} onClick={() => setAll((v) => !v)}>
            {all ? 'Show fewer' : `Show all ${sorted.length}`}
          </button>
        )}
        <Link to="/inventory" className="dn-link">
          Open inventory
        </Link>
      </div>
    </Panel>
  );
}

/* ── Activity tape ──────────────────────────────────────────────────────── */

export function ActivityPanel({ items }: { items: ActivityItem[] | null | undefined }) {
  return (
    <Panel title="Lately">
      {items === undefined && <Loading rows={6} rowHeight={57} />}
      {items === null && (
        <EmptyLine>{DASH} Activity couldn’t be reached just now.</EmptyLine>
      )}
      {items != null && items.length === 0 && (
        <EmptyLine>Quiet. Activity lands here as the day moves.</EmptyLine>
      )}
      {items != null && items.length > 0 && (
        <ul className="dn-list mdv-handed">
          {items.slice(0, 8).map((a) => {
            const row = (
              <>
                <span className="min-w-0">
                  <span className="dn-line__name">{a.title}</span>
                  {a.description && <span className="dn-line__sub">{a.description}</span>}
                </span>
                <span className="dn-line__num">
                  <small>{timeAgo(a.timestamp)}</small>
                </span>
              </>
            );
            return (
              <li key={a.id}>
                {a.entityType === 'procurement_order' && a.entityId ? (
                  <Link to={`/orders?order=${a.entityId}`} className="dn-line">
                    {row}
                  </Link>
                ) : (
                  <div className="dn-line">{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
