/**
 * "Read pages 7-9 again" (r114 menu, DD-r113-26). Under a kept draft's
 * warnings, for an owner or a manager: the pages its read missed are read
 * again from the kept file, into the same draft. The server runs it; this
 * asks where it stands every few seconds until it ends, then reads the list
 * again so the warnings and the line count are the new ones. The draft's
 * other lines are never touched; a failed re-read says so in words. No motion.
 */
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getMenuReread, rereadMenuPages, type MenuReadWarning, type MenuReread } from '../../../services/api/menus';

const REREAD_KINDS = new Set(['truncated', 'chunk_failed', 'unreadable_reply']);
const POLL_MS = 3000;

/** Whether a draft's warnings name pages a re-read can read (the gateway's rereadRanges rule). */
export function hasMissedPages(warnings: MenuReadWarning[] | null | undefined): boolean {
  return (warnings ?? []).some((w) => REREAD_KINDS.has(w.kind) && w.pages !== null && w.pages.first >= 1 && w.pages.last >= w.pages.first);
}

/** "7-9" or "4", joined: "pages 1-3 and 9". */
export function pagesWords(ranges: Array<{ first: number; last: number }>): string {
  const each = ranges.map((r) => (r.first === r.last ? `${r.first}` : `${r.first}-${r.last}`));
  const joined = each.length > 1 ? `${each.slice(0, -1).join(', ')} and ${each[each.length - 1]}` : (each[0] ?? '');
  const one = ranges.length === 1 && ranges[0].first === ranges[0].last;
  return `${one ? 'page' : 'pages'} ${joined}`;
}

/** What the last re-read did, in one sentence; null while none has ended. */
export function rereadWords(r: MenuReread): string | null {
  if (r.state === 'failed') return r.outcome?.failure ?? 'The missed pages were not read again. The draft\'s lines are as they were.';
  if (r.state !== 'done' || !r.outcome) return null;
  const { added, same, failure } = r.outcome;
  const lines = `${added} line${added === 1 ? '' : 's'} added`;
  const there = same > 0 ? `, ${same} already on the draft` : '';
  return `Read ${pagesWords(r.outcome.pages)} again: ${lines}${there}.${failure ? ` ${failure}` : ''}`;
}

function reasonOf(err: unknown): string {
  const m = (err as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  const said = Array.isArray(m) ? m[0] : m;
  return typeof said === 'string' && said ? said : `The pages were not read again (${err instanceof Error ? err.message : 'no reason given'}).`;
}

export function MenuRereadPages({ menuId, pollMs = POLL_MS }: { menuId: string; /** For tests. */ pollMs?: number }) {
  const queryClient = useQueryClient();
  const [refused, setRefused] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const status = useQuery({
    queryKey: ['menu', 'reread', menuId],
    queryFn: () => getMenuReread(menuId),
    refetchInterval: (q) => (q.state.data?.state === 'reading' ? pollMs : false),
  });
  const r = status.data;
  // A re-read that has just ended: the list's warnings and line count are stale.
  const endKey = r && r.state !== 'reading' && r.outcome?.at ? r.outcome.at : null;
  useEffect(() => {
    if (endKey) void queryClient.invalidateQueries({ queryKey: ['menu', 'versions'] });
  }, [endKey, queryClient]);
  const reading = starting || r?.state === 'reading';
  const go = async () => {
    if (reading) return;
    setRefused(null);
    setStarting(true);
    try {
      queryClient.setQueryData(['menu', 'reread', menuId], await rereadMenuPages(menuId));
    } catch (err) {
      setRefused(reasonOf(err));
    } finally {
      setStarting(false);
    }
  };
  const missed = r?.missed ?? [];
  const said = r ? rereadWords(r) : null;
  return (
    <div data-testid="menu-reread" style={{ marginTop: 6 }}>
      {missed.length > 0 || reading ? (
        <button
          type="button"
          className="cl-btn cl-focus"
          style={{ minHeight: 44 }}
          disabled={reading}
          onClick={() => void go()}
          data-testid="menu-reread-go"
        >
          {reading ? 'Reading the missed pages again…' : `Read ${pagesWords(missed)} again`}
        </button>
      ) : null}
      {refused ? (
        <p role="alert" className="cl-said" data-testid="menu-reread-refused">{refused}</p>
      ) : r?.state === 'failed' ? (
        <p role="alert" className="cl-said" data-testid="menu-reread-said">{said}</p>
      ) : said ? (
        <p role="status" className="cl-said" data-testid="menu-reread-said">{said}</p>
      ) : null}
      {status.isError ? (
        <p role="alert" className="cl-said">Whether these pages are being read again could not be read just now ({reasonOf(status.error)}).</p>
      ) : null}
    </div>
  );
}
