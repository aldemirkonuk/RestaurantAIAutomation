/**
 * MenuChanges (r111 menu-g5): a one-line fold on /menu, read-only, for every
 * member of the house: "What changed since <day>". It lists the same diff the
 * bell counts (new, price moved, taken off) in the words the plan uses, from
 * GET /menu-versions/:id/changes. A house whose current menu replaced none has
 * nothing to say and shows nothing; a failed read says so (ADR 0020), it never
 * shows an empty list.
 *
 * r113: the 44 px + gap is held from first paint (see the room div); a house with nothing
 * to say keeps that quiet room rather than letting the page jump when the read settles.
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

  const diff = q.data?.diff;
  const words = diff ? kitchenChangeWords(diff, currency) : [];
  const day = q.data?.since ? houseDay(q.data.since, null) : null;
  // r113 menu-r113-4a: the room (44 px + 10 px gap) is held from first paint, so the
  // cue arriving after the changes read never pushes the table. Nothing animates.
  return (
    <div data-testid="menu-changes-room" style={{ minHeight: 44, marginTop: 10 }}>
      {q.isError ? (
        <p role="alert" className="cl-said" style={{ fontSize: 12, margin: 0 }} data-testid="menu-changes-error">
          What the current menu changed could not be read just now.
        </p>
      ) : diff ? (
        <section data-testid="menu-changes">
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
      ) : null}
    </div>
  );
}
