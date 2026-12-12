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
 * r113 menu-r113-g7: the cue is known on first paint (`since`, from GET /menu's changedSince),
 * so it arrives with the table; the diff is read only when the fold is first opened, and the
 * opened fold says "Reading what changed..." or the failure in words. The chevron is
 * `.mdv-fold__chev` (turns 220 ms `ink`, none under reduced motion), not a glyph swap.
 *
 * Motion: the chevron turn (above) and the list arriving at `ink` (160 ms, opacity
 * only, on open only). The fold never animates height and has no exit.
 * Reduced motion: none at all (menu-rows.css `.mdv-row[data-new]`).
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getMenuChanges } from '../../../services/api/menus';
import { houseDay } from './menu-clock';
import { kitchenChangeWords } from './MenuPlan';
import '../../../components/mudavym/drop-zone.css';
import './menu-rows.css';

export function MenuChanges({
  menuId,
  currency,
  since,
  unread,
}: {
  menuId: string;
  currency: string | null;
  /** When the current menu replaced an older one (GET /menu changedSince); null shows no cue. */
  since: string | null;
  /** The gateway could not tell whether it replaced one: say so, never show nothing. */
  unread?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // The diff is read only once the fold has been opened (r113 menu-r113-g7), then kept.
  const [everOpened, setEverOpened] = useState(false);
  const q = useQuery({
    queryKey: ['menu-changes', menuId],
    queryFn: () => getMenuChanges(menuId),
    staleTime: 60_000,
    enabled: everOpened && since !== null,
  });

  const diff = q.data?.diff;
  const words = diff ? kitchenChangeWords(diff, currency) : [];
  const day = since ? houseDay(since, null) : null;
  // r113 menu-r113-4a: the room (44 px + 10 px gap) is held from first paint, so the
  // cue never pushes the table. Nothing animates but the chevron.
  return (
    <div data-testid="menu-changes-room" style={{ minHeight: 44, marginTop: 10 }}>
      {unread ? (
        <p role="alert" className="cl-said" style={{ fontSize: 12, margin: 0 }} data-testid="menu-changes-error">
          What the current menu changed could not be read just now.
        </p>
      ) : since ? (
        <section data-testid="menu-changes">
          <button
            type="button"
            className="cl-said mdv-fold__cue"
            aria-expanded={open}
            aria-controls="menu-changes-body"
            onClick={() => {
              setEverOpened(true);
              setOpen((v) => !v);
            }}
            style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left', minHeight: 44 }}
          >
            <span className="mdv-fold__chev" aria-hidden="true" />
            What changed since {day ?? 'the last menu'}
          </button>
          {open ? (
            <div id="menu-changes-body" style={{ margin: '4px 0 0', fontSize: 13 }}>
              <a
                className="cl-btn cl-focus"
                href="/menu/changes/print"
                data-testid="menu-changes-print-link"
                style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, marginBottom: 4 }}
              >
                Print these changes
              </a>
              {q.isError ? (
                <p role="alert" className="cl-said" style={{ fontSize: 12, margin: 0 }} data-testid="menu-changes-error">
                  What the current menu changed could not be read just now.
                </p>
              ) : q.isLoading || !q.data ? (
                <p role="status" className="cl-said" style={{ fontSize: 12, margin: 0 }}>
                  Reading what changed…
                </p>
              ) : (
                <ul className="mdv-row" data-new="true" data-testid="menu-changes-list" style={{ margin: 0, paddingLeft: 18 }}>
                  {words.length === 0 ? <li>Nothing on the menu differs from the last one.</li> : words.map((w, i) => <li key={`${i}-${w}`}>{w}</li>)}
                </ul>
              )}
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
