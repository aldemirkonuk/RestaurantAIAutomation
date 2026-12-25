/**
 * What narrows the book, and who does the narrowing.
 *
 * The line down the middle of this component is the honest one: some of these
 * controls change what the REGISTER returns, and one changes only what this
 * screen draws. They are drawn apart and labelled, because a filtered count
 * means two completely different things either side of that line.
 *
 *   REGISTER-SIDE  type · status — `GetNotificationsQueryDto`
 *                  (`notifications/dto/notifications.dto.ts:63-70`), applied
 *                  as `eq` in `notifications.service.ts:811-817`. Verified
 *                  live on 2026-09-03 against the dev tenant:
 *                  unfiltered `total` 140, `type=report` 7,
 *                  `status=read` 0, `type=inventory_low_stock&status=unread`
 *                  133. The `total` that comes back is the filtered total.
 *
 *   SCREEN-SIDE    the search box — it narrows the rows already loaded, the
 *                  way Linear's inbox quick search does
 *                  (https://linear.app/docs/inbox, Cmd/Ctrl-F, "narrow
 *                  notifications by fields such as issue title…"). There is
 *                  no full-text search on this table, so the page says the
 *                  search covers what is on screen and nothing further back.
 *
 * What is done sits behind its own tab, so nothing here folds it away.
 */

import { Search, X } from 'lucide-react';
import { Why } from '@/components/mudavym/Why';
import type { BookFilters } from './useNotificationsNextData';
import { TYPE_CHOICES } from './nt-book';
import { iconForKind } from './nt-format';

const STATUS_CHOICES: Array<{ value: BookFilters['status']; label: string }> = [
  { value: null, label: 'All' },
  { value: 'unread', label: 'Open' },
  { value: 'read', label: 'Done' },
  { value: 'archived', label: 'Archived' },
];

export interface BookFilterBarProps {
  filters: BookFilters;
  onFilters: (next: BookFilters) => void;
  query: string;
  onQuery: (q: string) => void;
  /** How many loaded lines the search is currently matching. */
  matching: number | null;
  /** How many the register says exist under the register-side filters. */
  registerTotal: number | null;
  searchRef?: React.Ref<HTMLInputElement>;
}

function Choice({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className="nt-btn mdv-press">
      {children}
    </button>
  );
}

export function BookFilterBar({
  filters,
  onFilters,
  query,
  onQuery,
  matching,
  registerTotal,
  searchRef,
}: BookFilterBarProps) {
  return (
    <section aria-label="Find and filter">
      <label className="nt-search">
        <Search size={16} strokeWidth={1.75} aria-hidden />
        <span className="sr-only">Search the lines on this screen</span>
        <input
          ref={searchRef}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder="Search what is on screen"
        />
        {query !== '' && (
          <button type="button" onClick={() => onQuery('')} aria-label="Clear the search" className="nt-link px-2">
            <X size={16} strokeWidth={1.75} aria-hidden />
          </button>
        )}
      </label>
      {query.trim() !== '' && matching !== null && (
        <p className="nt-note mt-2" role="status">
          <b>{matching}</b> of them match
        </p>
      )}

      <h3 className="nt-h3 mt-6">About</h3>
      <div className="nt-acts mt-2" role="group" aria-label="About">
        <Choice on={filters.type === null} onClick={() => onFilters({ ...filters, type: null })}>
          Everything
        </Choice>
        {TYPE_CHOICES.map((c) => {
          const Mark = iconForKind(c.kind);
          const on = filters.type === c.type;
          return (
            <Choice key={c.type} on={on} onClick={() => onFilters({ ...filters, type: on ? null : c.type })}>
              <Mark size={16} strokeWidth={1.75} aria-hidden />
              {c.label}
            </Choice>
          );
        })}
      </div>

      <h3 className="nt-h3 mt-6">Status</h3>
      <div className="nt-acts mt-2" role="group" aria-label="Status">
        {STATUS_CHOICES.map((c) => (
          <Choice
            key={c.label}
            on={filters.status === c.value}
            onClick={() => onFilters({ ...filters, status: c.value })}
          >
            {c.label}
          </Choice>
        ))}
      </div>

      <Why label="What these filters cover">
        About, status and the day are the register&rsquo;s own filters, so the count they produce is
        the register&rsquo;s
        {registerTotal !== null ? <>: it holds {registerTotal} lines under the ones set now</> : null}
        . The search works on the lines already on this screen: a word on a page nobody has read will
        not be found until it is.
      </Why>
    </section>
  );
}

export default BookFilterBar;
