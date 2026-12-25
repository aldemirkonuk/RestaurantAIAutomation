/**
 * HeldBand — wines below par that the house is holding for the digest.
 *
 * Founder, 2026-09-26, round 8 (ADR 0149): built into the Mudavym day-book
 * before the cutover, because the legacy page (`pages/Notifications.tsx:925-
 * 983`) was the only screen that showed this queue.
 *
 * WHAT IT DOES THAT THE LEGACY STRIP DID NOT. The legacy strip had no actions
 * at all: a count, eight wine chips and "+N more" that could not be opened,
 * with the reason only in a hover `title` (unreachable by keyboard, touch and
 * screen readers), and it VANISHED when the queue was empty — so "nothing is
 * held" and "the strip failed to mount" looked the same. Here:
 *   - the reason is written on every line, in words;
 *   - every held wine can be listed ("Show all"), not only the first eight;
 *   - it says WHEN the held wines will be told — or that they will not be,
 *     when the digest is off — from the gateway's own reading of the house's
 *     preferences, and says so when that could not be read;
 *   - each wine opens in inventory (`/inventory?wine=`, the deep link
 *     `InventoryCommandPage.tsx` already honours), and the settings that
 *     cause the hold are one link away (`/settings?tab=notifications`);
 *   - the empty queue is a stated fact, and a failed read says it is a
 *     failed read.
 *
 * WHAT IT DELIBERATELY DOES NOT DO: send a held alert now, or dismiss one.
 * Neither exists in the gateway or on the legacy page; a "send now" would be a
 * new outbound act, which is the founder's call (reported, not built).
 *
 * It opens from one line that carries the count and how many are critical: the
 * wines, the reasons and the settings are inside.
 */

import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, RotateCw, TriangleAlert } from 'lucide-react';
import { Answer } from '@/components/house/Answer';
import { Collapse } from '@/components/mudavym/Collapse';
import type { HeldLowStockCrossing } from '@/services/api/notifications';
import { stampOf, timeAgo } from './nt-format';
import type { HeldVM } from './useHeldLowStock';
import { reasonWords, whenTold } from './nt-held';

/** How many lines show before "Show all". */
export const HELD_FIRST = 5;

function HeldLine({ h }: { h: HeldLowStockCrossing }) {
  const critical = h.level === 'critical';
  const body = (
    <>
      <span className="nt-row__name">{h.wine_name ?? 'Unnamed wine'}</span>
      <span className="nt-note block">
        <span className={critical ? 'nt-row__urgent' : undefined}>{critical ? 'Critical' : 'Low'}</span>
        {' · '}
        {reasonWords(h.reason)}{' '}
        <time dateTime={h.held_at} title={stampOf(h.held_at)} className="nt-num">
          {timeAgo(h.held_at)}
        </time>
      </span>
    </>
  );
  return (
    <li>
      {h.wine_name ? (
        <Link
          to={`/inventory?wine=${encodeURIComponent(h.wine_name)}`}
          aria-label={`Find ${h.wine_name} in inventory`}
          className="nt-disc"
        >
          <span className="min-w-0">{body}</span>
          <ArrowRight size={16} strokeWidth={1.75} aria-hidden className="shrink-0" />
        </Link>
      ) : (
        <div className="nt-disc" style={{ cursor: 'default' }}>
          <span className="min-w-0">{body}</span>
        </div>
      )}
    </li>
  );
}

export interface HeldBandProps {
  held: HeldVM & { refresh: () => unknown };
}

export function HeldBand({ held }: HeldBandProps) {
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const listId = useId();

  return (
    <section aria-labelledby="nt-held" className="nt-section" aria-busy={held.state === 'loading'}>
      <h2 id="nt-held" className="nt-h2">
        Held for the digest
      </h2>

      {held.state === 'loading' && (
        <>
          <div className="nt-skel" aria-hidden />
          <p className="sr-only">Reading the low-stock wines held for the digest.</p>
        </>
      )}

      {held.state === 'unreadable' && (
        <div role="alert" className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <span className="nt-note inline-flex items-start gap-2">
            <TriangleAlert size={16} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0" />
            {held.failure.forbidden
              ? `This account is not allowed to read the held low-stock wines (${held.failure.status ?? 'refused'}). This is not a claim that none are waiting.`
              : `The held low-stock wines could not be read (${held.failure.message}). This is not a claim that none are waiting.`}
          </span>
          {!held.failure.forbidden && (
            <Answer leaves run={held.refresh} why={null} busy="Reading…" failed="Still not read" className="nt-btn">
              <RotateCw size={16} strokeWidth={1.75} aria-hidden />
              Try again
            </Answer>
          )}
        </div>
      )}

      {held.state === 'ready' && held.view.held.length === 0 && (
        <p className="nt-note">No wine is waiting to be told about.</p>
      )}

      {held.state === 'ready' && held.view.held.length > 0 && (() => {
        const { held: rows, summary, digest } = held.view;
        const shown = showAll ? rows : rows.slice(0, HELD_FIRST);
        return (
          <>
            <button
              type="button"
              className="nt-disc"
              aria-expanded={open}
              aria-controls={listId}
              onClick={() => setOpen((v) => !v)}
            >
              <span className="min-w-0">
                <span className="nt-row__name">
                  {summary.count} {summary.count === 1 ? 'wine is' : 'wines are'} below par and nobody
                  has been told yet
                </span>
                {summary.critical > 0 && (
                  <span className="nt-note nt-row__urgent block">{summary.critical} critical</span>
                )}
              </span>
              <span className="nt-chev" aria-hidden />
            </button>
            <Collapse open={open}>
              <p className="nt-note">{whenTold(digest)}</p>
              <ul id={listId} aria-label="Wines held for the digest" className="nt-list">
                {shown.map((h) => (
                  <HeldLine key={h.inventory_id} h={h} />
                ))}
              </ul>
              <div className="nt-acts mt-2 pb-1">
                {rows.length > HELD_FIRST && (
                  <button
                    type="button"
                    aria-expanded={showAll}
                    aria-controls={listId}
                    onClick={() => setShowAll((s) => !s)}
                    className="nt-btn"
                  >
                    {showAll ? `Show the first ${HELD_FIRST}` : `Show all ${rows.length}`}
                  </button>
                )}
                <Link to="/settings?tab=notifications" className="nt-btn">
                  Change when low stock tells you
                </Link>
              </div>
            </Collapse>
          </>
        );
      })()}
    </section>
  );
}

export default HeldBand;
