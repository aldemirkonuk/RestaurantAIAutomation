/**
 * MenuTillCoverage (r113 menu-g1, D1): a fold under the menu's table, for an
 * owner or a manager only, "What the till says about this menu". It names the
 * till's names (5 or more rings in 28 days) that no current line has by name
 * or by good, and the current lines the till has not rung, from
 * GET /menu-versions/:restaurantId/till-coverage. Read-only: nothing is
 * written, nothing is called wrong. The till read is sales, so staff never
 * mount it and never call it. It reads only when opened.
 *
 * Motion: the fold opens at once (no height animation, no exit); its list
 * arrives at `ink` (160 ms, opacity only) through `.mdv-row[data-new='true']`.
 * Reduced motion: none at all (menu-rows.css).
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getTillCoverage, type TillCoverage, type TillName } from '../../../services/api/menus';
import { deviceClockNote, zoneUsable } from './menu-clock';
import './menu-rows.css';

export const NOT_RUNG_SHOWN = 20;

const KIND_NOUN = { kitchen: ['dish', 'dishes'], drink: ['drink', 'drinks'] } as const;

function day(iso: string, zone: string | null): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'the start of the window';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(zoneUsable(zone) ? { timeZone: zone } : {}) });
}

const named = (list: TillName[]) => list.map((n) => `${n.name} (${n.rings})`).join(', ');
const more = (n: number) => (n > 0 ? `, and ${n} more` : '');

/** The fold's sentences, in order. Exported for the page's tests. */
export function coverageWords(t: TillCoverage): string[] {
  if (t.reason) return [t.reason];
  const since = day(t.since, t.timezone);
  const read = t.said ? ` (${t.said})` : '';
  const out: string[] = [];
  out.push(
    t.tillOnly.length > 0
      ? `The till rang these 5 or more times since ${since}${read}, and no current line has that name or its good: ${named(t.tillOnly)}${more(t.tillOnlyMore)}.`
      : `Every name the till rang 5 or more times since ${since}${read} has a current line.`,
  );
  if (t.notCompared.length > 0) {
    out.push(`Not compared, because the name fits more than one till item or more than one line: ${named(t.notCompared)}${more(t.notComparedMore)}.`);
  }
  if (t.notRung === null) {
    if (t.notRungWhy) out.push(t.notRungWhy);
  } else if (t.judgedKinds.length > 0) {
    const shown = t.notRung.slice(0, NOT_RUNG_SHOWN).map((l) => l.name);
    out.push(
      shown.length > 0
        ? `Not rung since ${since}: ${shown.join(', ')}${more(t.notRung.length - shown.length)}.`
        : t.judgedLines === 0
          ? 'No line has been on the menu 14 days yet (or its start is not known), so none is called not rung.'
          : `Every line on the menu for 14 days or more rang since ${since}.`,
    );
  }
  for (const k of t.unjudgedKinds) {
    out.push(`The till rang no ${KIND_NOUN[k][0]} on this menu since ${since}, so no ${KIND_NOUN[k][0]} is called not rung.`);
  }
  const clock = deviceClockNote(t.timezone, t.timezoneReason);
  if (clock) out.push(clock);
  return out;
}

export function MenuTillCoverage({ restaurantId }: { restaurantId: string }) {
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ['menu', 'till-coverage', restaurantId],
    queryFn: () => getTillCoverage(restaurantId),
    enabled: open,
    staleTime: 60_000,
  });
  return (
    <section style={{ marginTop: 10 }} data-testid="menu-till-coverage">
      <button
        type="button"
        className="cl-said"
        aria-expanded={open}
        aria-controls="menu-till-coverage-body"
        onClick={() => setOpen((v) => !v)}
        style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left', minHeight: 44 }}
      >
        {open ? '▾' : '▸'} What the till says about this menu
      </button>
      {open ? (
        <div id="menu-till-coverage-body" style={{ fontSize: 13 }}>
          {q.isError ? (
            <p role="alert" className="cl-said" data-testid="menu-till-coverage-error">
              What the till rang could not be read just now, so the menu is not checked against it. Close and open this to try again.
            </p>
          ) : q.data ? (
            <ul className="mdv-row" data-new="true" style={{ margin: '4px 0 0', paddingLeft: 18 }} data-testid="menu-till-coverage-list">
              {coverageWords(q.data).map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : (
            <p role="status" className="cl-note" style={{ margin: '4px 0 0' }}>
              Reading the last 28 days of the till.
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}
