/**
 * BookRow: one line of the book. Closed, it says what happened, which register
 * it came from, how many repeats it stands for and how old it is. Open, it adds
 * the message, every fact the row carries (and only those) and what can be done
 * about it: the way there first, then done, then the rest behind "More".
 */

import { useState, type Ref } from 'react';
import { Link } from 'react-router-dom';
import { Archive, ArrowRight, Check, CornerUpLeft, Sunrise, Trash2 } from 'lucide-react';
import { Answer } from '@/components/house/Answer';
import { Collapse } from '@/components/mudavym/Collapse';
import type { Notification } from '@/services/api/notifications';
import type { FoldFreshness } from './nt-book';
import { DURATIONS, sleepsFor } from './nt-snooze';
import {
  EM,
  actionTargetOf,
  belowParFrom,
  factsFrom,
  iconForType,
  kindOf,
  plainText,
  stampOf,
  timeAgo,
} from './nt-format';

export interface BookRowProps {
  row: Notification;
  /** Duplicates the digest stacker folded into this line (0 when none). */
  folded: number;
  /**
   * The newest stamp inside the fold, when it is newer than the surviving
   * line's own. The stacker picks a below-par winner by highest wine count,
   * not by date (`lib/notificationStack.ts:59-65`), so the headline line can
   * be hours older than the news it stands for — measured at 5h20m on the
   * production book on 2026-09-03. The line says both rather than either.
   */
  fold?: FoldFreshness;
  open: boolean;
  onToggle: () => void;
  /** Ruled-off rendering: the line stays legible but stops asking. */
  subdued?: boolean;
  /** Keyboard cursor — j/k move it, and the line shows where it is. */
  selected?: boolean;
  rowRef?: Ref<HTMLLIElement>;
  /** These four go to the register: they settle when it answered, and reject when it refused. */
  onRuleOff?: () => unknown;
  onReopen?: () => unknown;
  onArchive?: () => unknown;
  onDelete?: () => unknown;
  /** Put the line down for `ms`; it wakes on its own. Per browser. */
  onSnooze?: (ms: number) => void;
  /** Bring a sleeping line back now. */
  onWake?: () => void;
  /** Epoch ms this line is due back, when it is asleep. */
  asleepUntil?: number | null;
}

export function BookRow({
  row,
  folded,
  fold,
  open,
  onToggle,
  subdued = false,
  selected = false,
  rowRef,
  onRuleOff,
  onReopen,
  onArchive,
  onDelete,
  onSnooze,
  onWake,
  asleepUntil = null,
}: BookRowProps) {
  const [more, setMore] = useState(false);
  const facts = factsFrom(row);
  const wines = belowParFrom(row);
  const target = actionTargetOf(row);
  const urgent = !subdued && (row.priority === 'critical' || row.priority === 'high');
  // The mark the register earns, drawn here — never the emoji the producer
  // once stored in the title (see `plainText` / `iconForType` in nt-format).
  const Mark = iconForType(row.type);
  const title = plainText(row.title);
  const message = plainText(row.message);
  const stale = fold?.winnerIsStale && fold.newestAt !== null ? fold.newestAt : null;

  return (
    <li
      ref={rowRef}
      data-key={row.id}
      className="nt-row"
      data-subdued={subdued ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      data-urgent={urgent ? 'true' : 'false'}
    >
      <button type="button" onClick={onToggle} aria-expanded={open}>
        <Mark size={16} strokeWidth={1.75} aria-hidden className="nt-row__mark" />
        <span className="min-w-0 flex-1">
          <span className="nt-row__name">{title || 'Untitled entry'}</span>
          <span className="nt-note block">
            {urgent && (
              <>
                <span className="nt-row__urgent">Urgent</span>
                {' · '}
              </>
            )}
            {kindOf(row.type)}
            {' · '}
            {/* The newest repeat is the age of the news; the line's own age is
                inside, so neither is hidden. */}
            <span className="nt-num">
              {timeAgo(stale !== null ? new Date(stale).toISOString() : (row.timestamp ?? row.createdAt))}
            </span>
            {folded > 0 && (
              <>
                {' · '}
                <span>+{folded} folded</span>
              </>
            )}
            {asleepUntil !== null && (
              <>
                {' · '}
                <span>back in {sleepsFor(asleepUntil)}</span>
              </>
            )}
          </span>
        </span>
        <span aria-hidden className="nt-chev" />
      </button>

      <Collapse open={open} unmountWhenClosed>
        <div className="nt-row__body">
          <p className="nt-row__msg">{message || 'This line carries no message beyond its title.'}</p>

          {folded > 0 && (
            <p className="nt-note">
              {folded} earlier {folded === 1 ? 'repeat is' : 'repeats are'} folded into this line.
              {fold?.newestAt !== null && fold?.newestAt !== undefined ? (
                <>
                  {' '}
                  The newest was written{' '}
                  <span className="nt-num">{stampOf(new Date(fold.newestAt).toISOString())}</span>
                  {fold.winnerIsStale ? (
                    <>
                      ; this line, the one with the highest count, is from{' '}
                      <span className="nt-num">{timeAgo(row.timestamp ?? row.createdAt)}</span>.
                    </>
                  ) : (
                    '.'
                  )}
                </>
              ) : null}
            </p>
          )}

          {facts.length > 0 && (
            <dl className="nt-facts">
              {facts.map((f) => (
                <div key={f.label}>
                  <dt>{f.label}</dt>
                  <dd>{f.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {wines.length > 0 && (
            <table className="nt-table">
              <caption className="sr-only">Wines this line says are below par</caption>
              <thead>
                <tr>
                  <th>Wine</th>
                  <th>On hand</th>
                  <th>Par</th>
                </tr>
              </thead>
              <tbody>
                {wines.map((w, i) => (
                  <tr key={`${w.wineName}-${i}`}>
                    <td>{w.wineName}</td>
                    <td>{w.currentStock ?? EM}</td>
                    <td>{w.threshold ?? EM}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {!target && <p className="nt-note">This line carries no link — it was written without one.</p>}

          <div className="nt-acts">
            {target && (
              <Link to={target.to} className="nt-btn nt-btn--main mdv-press">
                {target.label}
                <ArrowRight size={16} strokeWidth={1.75} aria-hidden />
              </Link>
            )}
            {onRuleOff && (
              <Answer run={onRuleOff} busy="Marking…" className="nt-btn mdv-press">
                <Check size={16} strokeWidth={1.75} aria-hidden />
                Mark done
              </Answer>
            )}
            {onReopen && (
              <Answer run={onReopen} busy="Reopening…" done="Open again" className="nt-btn mdv-press">
                <CornerUpLeft size={16} strokeWidth={1.75} aria-hidden />
                Reopen
              </Answer>
            )}
            {onWake && (
              <button type="button" onClick={onWake} className="nt-btn mdv-press">
                <Sunrise size={16} strokeWidth={1.75} aria-hidden />
                Bring it back now
              </button>
            )}
            {(onSnooze || onArchive || onDelete) && (
              <button type="button" className="nt-link px-2" aria-expanded={more} onClick={() => setMore((v) => !v)}>
                {more ? 'Less' : 'More'}
              </button>
            )}
          </div>

          <Collapse open={more} unmountWhenClosed>
            {onSnooze && (
              <div role="group" aria-label="Put it off until later" className="pb-3">
                <p className="nt-h3">Put it off for</p>
                <div className="nt-acts mt-2">
                  {DURATIONS.map((d) => (
                    <button key={d.key} type="button" onClick={() => onSnooze(d.ms)} className="nt-btn mdv-press">
                      {d.label}
                    </button>
                  ))}
                </div>
                <p className="nt-note mt-2">
                  It comes back when the time is up, or sooner if this happens again. Only this
                  browser remembers: another device still shows it.
                </p>
              </div>
            )}
            <div className="nt-acts pb-1">
              {onArchive && (
                <Answer run={onArchive} busy="Archiving…" done="Archived" className="nt-btn mdv-press">
                  <Archive size={16} strokeWidth={1.75} aria-hidden />
                  Archive
                </Answer>
              )}
              {onDelete && (
                <Answer run={onDelete} busy="Deleting…" done="Deleted" className="nt-btn mdv-press">
                  <Trash2 size={16} strokeWidth={1.75} aria-hidden />
                  Delete
                </Answer>
              )}
            </div>
          </Collapse>
        </div>
      </Collapse>
    </li>
  );
}

export default BookRow;
