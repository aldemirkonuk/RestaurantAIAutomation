/**
 * MenuChanges (r111 menu-g5): a one-line fold on /menu, read-only, for every
 * member of the house: "What changed since <day>". It lists the same diff the
 * bell counts (new, price moved, taken off) in the words the plan uses, from
 * GET /menu-versions/:id/changes. A house whose current menu replaced none has
 * nothing to say and shows nothing; a failed read says so (ADR 0020), it never
 * shows an empty list.
 *
 * Motion: none of its own except the list arriving at `ink` (160 ms, opacity
 * only, on open only). The fold never animates height and has no exit.
 * Reduced motion: none at all (menu-rows.css `.mdv-row[data-new]`).
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getMenuChanges } from '../../../services/api/menus';
import { houseDay } from './menu-clock';
import { kitchenChangeWords } from './MenuPlan';
import './menu-rows.css';

export function MenuChanges({ menuId, currency }: { menuId: string; currency: string | null }) {
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['menu-changes', menuId], queryFn: () => getMenuChanges(menuId), staleTime: 60_000 });

  if (q.isError) {
    return (
      <p role="alert" className="cl-said" style={{ fontSize: 12, marginTop: 8 }} data-testid="menu-changes-error">
        What the current menu changed could not be read just now.
      </p>
    );
  }
  const diff = q.data?.diff;
  if (!diff) return null;
  const words = kitchenChangeWords(diff, currency);
  const day = q.data?.since ? houseDay(q.data.since, null) : null;
  return (
    <section style={{ marginTop: 10 }} data-testid="menu-changes">
      <button
        type="button"
        className="cl-said"
        aria-expanded={open}
        aria-controls="menu-changes-body"
        onClick={() => setOpen((v) => !v)}
        style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left', minHeight: 44 }}
      >
        {open ? '▾' : '▸'} What changed since {day ?? 'the last menu'}
      </button>
      {open ? (
        <ul id="menu-changes-body" className="mdv-row" data-new="true" style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 13 }}>
          {words.length === 0 ? <li>Nothing on the menu differs from the last one.</li> : words.map((w, i) => <li key={`${i}-${w}`}>{w}</li>)}
        </ul>
      ) : null}
    </section>
  );
}
