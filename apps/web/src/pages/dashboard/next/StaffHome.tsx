/**
 * What `/` is for a person on the floor: count, receive, ask, and the bottles
 * running low, each row opening its count. The whole day (tasks, deliveries,
 * the week, the month) is one tap away at `/?view=day`.
 *
 * A failed read says so in words, never a quiet empty list, and an unknown
 * count is an em dash, never a zero.
 *
 * A row can be swiped right to open its count. Under reduced motion it does not
 * travel; the swipe still counts, and a plain tap does the same thing.
 */

import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ClipboardList, MessageCircle, PackageCheck } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { openAskAi } from '@/components/askai/events';
import { Arriving, Figure, SkeletonRows } from '@/components/mudavym';
import { PageHead } from '@/components/mudavym/PageHead';
import { animate, prefersReducedMotion, tuck } from '@/lib/mudavym';
import { formatNumber } from '@/lib/utils';
import type { InventoryItem } from '@/services/api/types';
import { useDashboardSpine } from './useDashboardNextData';
import { shortestFirst, type lowStockView } from './RailPanels';
import { DASH } from './format';
import { TryAgain } from './TryAgain';
import { swipeCommits, swipeState, swipeTravel } from './staffSwipe';
import './dashboard-next.css';
import './staff-home.css';

const FIRST = 6;

/** The inventory page's deep link: it opens with the search already typed. */
export function recountHref(name: string | null): string {
  return name ? `/inventory?wine=${encodeURIComponent(name)}` : '/inventory';
}

function SwipeRow({ item }: { item: ReturnType<typeof lowStockView> }) {
  const navigate = useNavigate();
  const frontRef = useRef<HTMLAnchorElement | null>(null);
  const rowRef = useRef<HTMLLIElement | null>(null);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const dragged = useRef(false);
  const href = recountHref(item.name);

  const setTravel = (px: number) => {
    const el = frontRef.current;
    if (!el) return;
    el.style.transform = px === 0 ? '' : `translateX(${px}px)`;
    if (rowRef.current) rowRef.current.dataset.swiping = px === 0 ? 'false' : 'true';
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLAnchorElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    dragged.current = false;
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLAnchorElement>) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    if (swipeState(dx, e.clientY - s.y) === 'follow') {
      dragged.current = true;
      if (!prefersReducedMotion()) setTravel(swipeTravel(dx));
    }
  };

  const finish = (e: ReactPointerEvent<HTMLAnchorElement>, cancelled: boolean) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    start.current = null;
    const dx = e.clientX - s.x;
    const commit = !cancelled && swipeCommits(dx, e.clientY - s.y);
    const el = frontRef.current;
    const from = swipeTravel(dx);
    setTravel(0);
    if (el && dragged.current && from > 0 && !prefersReducedMotion()) {
      animate(el, [{ transform: `translateX(${from}px)` }, { transform: 'translateX(0px)' }], tuck);
    }
    if (commit) navigate(href);
  };

  return (
    <li ref={rowRef} className="sh-row" data-testid="staff-low-row">
      <span className="sh-row__back" aria-hidden>
        Count it
      </span>
      <Link
        ref={frontRef}
        to={href}
        className="sh-row__front"
        // The browser's own link drag would cancel the pointer before the swipe ends.
        draggable={false}
        aria-label={`${item.name ?? 'Unnamed item'}, ${item.stock == null ? 'count not known' : `${formatNumber(item.stock)} left`}. Count it.`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finish(e, false)}
        onPointerCancel={(e) => finish(e, true)}
        onClick={(e) => {
          // A drag that ended on the row is not also a tap.
          if (dragged.current) {
            e.preventDefault();
            dragged.current = false;
          }
        }}
      >
        <span className="sh-row__name">
          {item.name ?? 'Unnamed item'}
          {item.vintage ? <span className="text-inkm-4"> {item.vintage}</span> : null}
        </span>
        <span className="sh-row__count" data-empty={item.stock === 0 ? 'true' : undefined}>
          <Figure value={item.stock} format={formatNumber} empty={DASH} />
          <span className="sh-row__min"> / min {item.min == null ? DASH : formatNumber(item.min)}</span>
        </span>
      </Link>
    </li>
  );
}

function StaffLowStock({ items, onRetry }: { items: InventoryItem[] | null | undefined; onRetry: () => Promise<unknown> }) {
  const [all, setAll] = useState(false);
  const rows = shortestFirst(items);

  return (
    <section aria-label="Running low" className="sh-low">
      <h2 className="dn-h2">Running low</h2>
      {items === undefined && (
        <div className="sh-list">
          <Arriving ready={false} shape={<SkeletonRows rows={FIRST} rowHeight={65} />}>
            {null}
          </Arriving>
        </div>
      )}
      {items === null && (
        <p className="dn-note mt-2">
          {DASH} Stock levels couldn’t be reached just now.
          <TryAgain onRetry={onRetry} />
        </p>
      )}
      {rows.length > 0 && (
        <ul className="sh-list mdv-handed">
          {(all ? rows : rows.slice(0, FIRST)).map((it) => (
            <SwipeRow key={it.id} item={it} />
          ))}
        </ul>
      )}
      {rows.length > FIRST && (
        <button type="button" className="dn-link" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </section>
  );
}

export default function StaffHome() {
  const { user, activeRestaurantId } = useAuth();
  const spine = useDashboardSpine(activeRestaurantId);
  const firstName = user?.name?.split(' ')[0];
  const low = spine.lowStock;

  return (
    <div
      className="mudavym min-h-screen text-inkm-1"
      style={{ background: 'var(--paper-0)', fontFamily: '"Plus Jakarta Sans", "DM Sans", system-ui, sans-serif' }}
    >
      <div className="sh-wrap">
        <PageHead
          title={
            <>
              {firstName ? `Hello, ${firstName}` : 'Hello'}
              <span className="text-seal">.</span>
            </>
          }
          status={
            low === undefined
              ? 'Reading the shelves…'
              : low === null
                ? 'Stock couldn’t be read just now.'
                : low.length === 0
                  ? spine.stats?.totalWines === 0
                    ? 'No items to count yet.'
                    : 'Nothing is running low.'
                  : `${low.length} ${low.length === 1 ? 'item is' : 'items are'} running low.`
          }
        />

        <nav aria-label="What to do" className="sh-actions">
          <Link to="/inventory" className="sh-action">
            <ClipboardList size={24} strokeWidth={1.75} aria-hidden />
            <span>Count</span>
          </Link>
          <Link to="/receiving" className="sh-action">
            <PackageCheck size={24} strokeWidth={1.75} aria-hidden />
            <span>Receive</span>
          </Link>
          <button type="button" className="sh-action" onClick={() => openAskAi()}>
            <MessageCircle size={24} strokeWidth={1.75} aria-hidden />
            <span>Ask</span>
          </button>
        </nav>

        {low?.length !== 0 && <StaffLowStock items={low} onRetry={spine.refetch} />}

        <Link to="/?view=day" className="dn-btn mt-8 w-full">
          See the whole day
        </Link>
        <p className="dn-note mt-2 text-center">Your tasks, deliveries and the week ahead.</p>
      </div>
    </div>
  );
}
