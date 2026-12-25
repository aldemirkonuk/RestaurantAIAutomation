/**
 * Out, still on the menu (r113 inventory g3). When a good's book is at or
 * below 0, or its cover is under a day, the drawer lists the current menu lines
 * that need it (the gateway's menu reach: linked, through a drink or dish, or
 * through a made component) with each line's state, and offers one press:
 * "Mark these N sold out today". Lines are marked one by one through the live
 * PATCH .../items/:id/sold-out, each keeping its own answer (409 no longer on
 * the current menu, 404 gone). "Put them back" stays 8 s and clears only the
 * marks this press made.
 *
 * Session's call: never marked automatically at 0 (the book can be wrong), and
 * no batch route (one writer of sold_out_until).
 *
 * Motion: a marked line's words ink in (opacity 160 ms, 30 ms apart, capped at
 * 6, the rest together); the button holds its width; the undo row rises 4 px
 * over 180 ms and leaves with no animation. Reduced motion: none of it.
 */
import { ActButton } from '@/components/mudavym';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getItemMenuReach, inventoryItemKeys, type MenuReachLine } from '../../../services/api/inventory';
import { setMenuLineSoldOut } from '../../../services/api/menus';
import { failureReason } from './iv-failure';

export const UNDO_MS = 8000;

/** Out: the book at or below 0, or under a day of cover. An unread figure is not "out". */
export const isOut = (row: { stock: number | null; runway: number | null }): boolean =>
  (row.stock !== null && row.stock <= 0) || (row.runway !== null && row.runway < 1);
export const NOT_KNOWN_ELSE = 'Whether a dish or drink can be made without it is not known here.';

type Outcome = 'marked' | 'already' | 'offmenu' | 'gone' | 'failed' | 'putback';
const OUTCOME_WORDS: Record<Outcome, string> = {
  marked: 'Marked sold out today',
  already: 'Already sold out',
  offmenu: 'No longer on the current menu',
  gone: 'No longer on the menu',
  failed: 'Could not be marked',
  putback: 'Put back on sale',
};

const statusOf = (e: unknown) => (e as { response?: { status?: number } })?.response?.status;

function viaWords(l: MenuReachLine): string {
  if (l.via === 'itself') return 'sold as itself';
  if (l.via === 'component') return `in ${l.throughName ?? 'a made component'}`;
  return `in ${l.throughName ?? (l.via === 'drink' ? 'a drink' : 'a dish')}`;
}

/** "Marked 6 of 7; 1 is no longer on the current menu." */
export function summaryOf(outcomes: Map<string, Outcome>, asked: number): string {
  const n = (o: Outcome) => [...outcomes.values()].filter((x) => x === o).length;
  const parts = [`Marked ${n('marked')} of ${asked}`];
  const off = n('offmenu') + n('gone');
  if (n('already')) parts.push(`${n('already')} ${n('already') === 1 ? 'was' : 'were'} already sold out`);
  if (off) parts.push(`${off} ${off === 1 ? 'is' : 'are'} no longer on the current menu`);
  if (n('failed')) parts.push(`${n('failed')} could not be marked`);
  return `${parts.join('; ')}.`;
}

export default function OutStillOnMenu({ restaurantId, itemId, out }: { restaurantId: string; itemId: string; out: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: inventoryItemKeys.menuReach(restaurantId, itemId),
    queryFn: () => getItemMenuReach(itemId, restaurantId),
    staleTime: 30_000,
    retry: false,
    enabled: out && !!restaurantId,
  });
  const [outcomes, setOutcomes] = useState<Map<string, Outcome>>(new Map());
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [undo, setUndo] = useState<string[] | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [minWidth, setMinWidth] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), UNDO_MS);
    return () => window.clearTimeout(t);
  }, [undo]);

  if (!out) return null;
  if (q.isError)
    return (
      <p className="iv-note" data-testid="ivd-outreach-unread">
        Which menu lines need this good could not be read: {failureReason(q.error)}.
      </p>
    );
  if (!q.data) return null;
  const { lines, unread } = q.data;
  if (lines.length === 0 && unread.length === 0) return null;

  const onSale = lines.filter((l) => !l.soldOutUntil && !outcomes.has(l.menuItemId));
  let staggerIndex = 0;

  const mark = async () => {
    if (btnRef.current) setMinWidth(btnRef.current.offsetWidth);
    setBusy(true);
    setUndo(null);
    const asked = onSale.map((l) => l.menuItemId);
    const got = new Map(outcomes);
    // One by one, in sequence: each line keeps its own answer.
    for (const id of asked) {
      try {
        const r = await setMenuLineSoldOut(restaurantId, id, true);
        got.set(id, r.changed ? 'marked' : 'already');
      } catch (e) {
        const s = statusOf(e);
        got.set(id, s === 409 ? 'offmenu' : s === 404 ? 'gone' : 'failed');
      }
      setOutcomes(new Map(got));
    }
    const mine = asked.filter((id) => got.get(id) === 'marked');
    setSummary(summaryOf(new Map(asked.map((id) => [id, got.get(id)!])), asked.length));
    setUndo(mine.length > 0 ? mine : null);
    setBusy(false);
    void qc.invalidateQueries({ queryKey: inventoryItemKeys.menuReach(restaurantId, itemId) });
  };

  const putBack = async (ids: string[]) => {
    setUndo(null);
    const got = new Map(outcomes);
    let back = 0;
    for (const id of ids) {
      try {
        await setMenuLineSoldOut(restaurantId, id, false);
        got.set(id, 'putback');
        back++;
      } catch {
        /* the line keeps its mark and says so below */
      }
    }
    setOutcomes(got);
    setSummary(back === ids.length ? `Put ${back} back on sale.` : `Put ${back} of ${ids.length} back on sale; the rest are still marked.`);
    void qc.invalidateQueries({ queryKey: inventoryItemKeys.menuReach(restaurantId, itemId) });
  };

  return (
    <section className="ivd-outreach" data-testid="ivd-outreach" aria-label="Out, still on the menu">
      <h4 className="ivd-used-h">
        Out, still on the menu: {onSale.length} {onSale.length === 1 ? 'line' : 'lines'}
      </h4>
      {lines.length > 0 ? (
        <ul className="ivd-outreach-lines">
          {lines.map((l) => {
            const o = outcomes.get(l.menuItemId);
            const ink = o === 'marked' ? Math.min(staggerIndex++, 6) : null;
            return (
              <li key={l.menuItemId} data-state={o ?? (l.soldOutUntil ? 'soldout' : 'onsale')}>
                <span>
                  {l.name} <span className="iv-dim">{viaWords(l)}</span>
                </span>
                <span
                  className={ink !== null ? 'ivd-outreach-ink' : undefined}
                  style={ink !== null ? { animationDelay: `${ink * 30}ms` } : undefined}
                  data-testid={`ivd-outreach-state-${l.menuItemId}`}
                >
                  {o ? OUTCOME_WORDS[o] : l.soldOutUntil ? 'Sold out today' : 'Still on sale'}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {unread.map((u) => (
        <p key={u} className="iv-note">
          {u}
        </p>
      ))}
      {onSale.length > 0 ? (
        <ActButton
          ref={btnRef}
          tone="none"
          className="iv-btn iv-focus"
          style={minWidth ? { minWidth } : undefined}
          state={busy ? 'busy' : 'idle'}
          busyLabel="Marking…"
          onClick={() => void mark()}
        >
          {`Mark these ${onSale.length} sold out today`}
        </ActButton>
      ) : null}
      {summary ? (
        <p className="iv-note" role="status">
          {summary}
        </p>
      ) : null}
      {undo ? (
        <div className="ivd-outreach-undo" data-testid="ivd-outreach-undo">
          <button type="button" className="iv-linkish iv-focus" onClick={() => void putBack(undo)}>
            Put them back
          </button>
        </div>
      ) : null}
      <p className="iv-note">{NOT_KNOWN_ELSE}</p>
    </section>
  );
}
