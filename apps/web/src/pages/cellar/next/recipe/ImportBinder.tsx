/**
 * Import a spec binder (r111 drinks-g4): an owner or a manager pastes a whole
 * binder and gets every drink made, its lines linked to goods where the shelf
 * has exactly one of that name. Managers only (useCocktailManages); the
 * gateway refuses both writes to staff and to another house's people.
 *
 * Reading and matching write nothing. "Create these N drinks" runs one drink at
 * a time through the guarded routes: POST /cocktails/:rid, then PUT the recipe.
 * The first failure stops the run and says how far it got, with "Try the
 * rest". A drink made whose recipe did not save is named; it shows under the
 * list's no-recipe filter. A counted line with no shelf good is saved unlinked,
 * so it waits in "Lines not linked to your shelf". No price is read.
 * The sheet uses the shared panel band and has no exit animation.
 */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Sheet } from '../../../../components/mudavym/Sheet';
import { useAuth } from '../../../../contexts/AuthContext';
import { apiClient } from '../../../../services/api/client';
import { recipesApi, type SaveRecipeBody, type ShelfMatch } from '../../../../services/api/recipes';
import { looseLinesKey } from './linkLines';
import { amountWithUnit } from './units';
import { matchGroups, readBinder, unreadable, type BinderDrink, type BinderRead } from './binderRead';

type Links = Map<string, ShelfMatch | 'unread'>;
type Step = { id?: string; done?: boolean };

const linkOf = (links: Links, label: string) => {
  const m = links.get(label.trim());
  return m && m !== 'unread' ? m.item : null;
};

/** Why a drink cannot be made as read, or null. */
function blockedBy(d: BinderDrink): string | null {
  if (d.name.length > 200) return 'its name is longer than 200 letters';
  const bad = d.lines.find(unreadable);
  return bad ? `fix "${bad.label || 'a line'}" in the binder (amount or unit not read) and read it again` : null;
}

export function bodyOf(d: BinderDrink, links: Links): SaveRecipeBody {
  return {
    expectedVersionId: null,
    yieldServes: 1,
    method: d.method,
    glass: d.glass,
    garnish: d.garnish,
    lines: d.lines.map((l) => ({
      role: l.role,
      inventoryId: l.role === 'stocked' ? (linkOf(links, l.label)?.id ?? null) : null,
      label: l.label,
      qty: l.qty as number,
      unit: l.unit as string,
    })),
  };
}

function BinderSheet({ onClose, onList, listComplete }: { onClose: () => void; onList: string[]; listComplete: boolean }) {
  const { activeRestaurantId } = useAuth();
  const rid = activeRestaurantId as string;
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [read, setRead] = useState<BinderRead | null>(null);
  const [links, setLinks] = useState<Links>(new Map());
  const [matching, setMatching] = useState(false);
  const [leave, setLeave] = useState<Set<number>>(new Set());
  const [steps, setSteps] = useState<Record<number, Step>>({});
  const [busy, setBusy] = useState(false);
  const [stopped, setStopped] = useState<number | null>(null);

  const readIt = async () => {
    const r = readBinder(text, onList);
    setRead(r);
    setLeave(new Set());
    setSteps({});
    setStopped(null);
    const found: Links = new Map();
    setMatching(true);
    // One shelf match per 60 distinct labels; a group that fails leaves its lines unread, never linked by guess.
    for (const group of matchGroups(r.drinks)) {
      try {
        for (const m of await recipesApi.matchShelf(rid, group)) found.set(m.label, m);
      } catch {
        for (const label of group) found.set(label, 'unread');
      }
    }
    setLinks(found);
    setMatching(false);
  };

  const drinks = read?.drinks ?? [];
  const chosen = drinks.map((_, i) => i).filter((i) => !leave.has(i) && !blockedBy(drinks[i]));
  const made = chosen.filter((i) => steps[i]?.done);

  const run = async () => {
    setBusy(true);
    setStopped(null);
    const next = { ...steps };
    for (const i of chosen) {
      if (next[i]?.done) continue;
      const d = drinks[i];
      let id = next[i]?.id;
      try {
        if (!id) {
          const r = await apiClient.post<{ id?: string }>(`/cocktails/${rid}`, {
            name: d.name,
            ...(d.method ? { method: d.method } : {}),
            ...(d.glass ? { glass: d.glass } : {}),
            ...(d.garnish ? { garnish: d.garnish } : {}),
          });
          if (!r.data?.id) throw new Error('no id');
          id = r.data.id;
          next[i] = { id };
        }
        if (d.lines.length) await recipesApi.save(rid, id, bodyOf(d, links));
        next[i] = { id, done: true };
      } catch {
        setStopped(i);
        break;
      }
    }
    setSteps(next);
    setBusy(false);
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['cellar', 'cocktails', rid] }),
      qc.invalidateQueries({ queryKey: ['cellar', 'register', rid] }),
      qc.invalidateQueries({ queryKey: looseLinesKey(rid) }),
    ]);
  };

  const ran = chosen.some((i) => steps[i]) || stopped !== null;
  const loose = chosen
    .filter((i) => steps[i]?.done)
    .reduce((n, i) => n + drinks[i].lines.filter((l) => l.role === 'stocked' && !linkOf(links, l.label)).length, 0);
  const failed = stopped !== null ? drinks[stopped] : null;
  const after = stopped !== null ? chosen.length - chosen.indexOf(stopped) - 1 : 0;

  return (
    <Sheet
      open
      onClose={busy ? () => undefined : onClose}
      label="Import a spec binder: paste every drink's spec at once. Reading writes nothing; Create makes each drink and saves its recipe."
      eyebrow="Recipes"
      title="Import a spec binder"
      closeLabel="Close"
      className="cl-sheet"
    >
      <p className="cl-note">
        Paste the binder. Leave a blank line between drinks; a drink&apos;s first line is its name. Method:, Glass: and Garnish: lines are
        kept as written. Prices are not read: set them on each drink.
      </p>
      <textarea className="cl-field cl-focus" aria-label="The spec binder" rows={10} value={text} onChange={(e) => setText(e.target.value)} disabled={busy} style={{ width: '100%' }} />
      <button type="button" className="cl-btn cl-focus" data-testid="binder-read" disabled={!text.trim() || busy} onClick={() => void readIt()}>
        Read the binder
      </button>
      {read ? (
        <>
          {read.taken.length ? (
            <p className="cl-note" data-testid="binder-taken">Already on the list, so left out and not changed: {read.taken.join(', ')}.</p>
          ) : null}
          {read.over ? <p className="cl-note" data-testid="binder-over">{read.over} more {read.over === 1 ? 'drink is' : 'drinks are'} past the 40 one import takes; import them next.</p> : null}
          {listComplete ? null : <p className="cl-note">Names were checked against the drinks the list read, not every drink the house has.</p>}
          {matching ? <p className="cl-note" role="status">Looking for each line&apos;s good on your shelf…</p> : null}
          <ul style={{ listStyle: 'none', padding: 0 }}>
            {drinks.map((d, i) => {
              const blocked = blockedBy(d);
              return (
                <li key={`${i}-${d.name}`} data-testid="binder-drink" style={{ marginTop: 10 }}>
                  <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', minHeight: 44 }}>
                    <input
                      type="checkbox"
                      checked={!blocked && !leave.has(i)}
                      disabled={Boolean(blocked) || busy || Boolean(steps[i])}
                      onChange={() => setLeave((s) => (s.has(i) ? new Set([...s].filter((x) => x !== i)) : new Set(s).add(i)))}
                    />
                    <strong>{d.name}</strong>
                  </label>
                  {[d.glass && `Glass: ${d.glass}`, d.garnish && `Garnish: ${d.garnish}`, d.method && `Method: ${d.method}`].filter(Boolean).map((f) => (
                    <span key={f as string} className="cl-dim" style={{ display: 'block', fontSize: 12 }}>{f}</span>
                  ))}
                  {blocked ? <span style={{ display: 'block', color: 'var(--warn)' }} data-testid="binder-blocked">Not made: {blocked}.</span> : null}
                  {d.cut ? <span className="cl-note" style={{ display: 'block' }}>Only the first 40 lines are kept; {d.cut} more were left out.</span> : null}
                  <ul style={{ listStyle: 'none', paddingLeft: 22, margin: 0, fontSize: 12.5 }}>
                    {d.lines.map((l, k) => {
                      const m = links.get(l.label.trim());
                      const item = linkOf(links, l.label);
                      const warn = unreadable(l) || (l.role === 'stocked' && !item);
                      const how =
                        l.role !== 'stocked'
                          ? 'not counted'
                          : item
                            ? `linked to ${item.name}`
                            : m === 'unread'
                              ? 'the shelf could not be read; saved with no good'
                              : m && m.sameName > 1
                                ? `${m.sameName} goods share this name; saved with no good`
                                : matching
                                  ? 'looking…'
                                  : 'no shelf good yet';
                      return (
                        <li key={k} data-testid="binder-row" data-warn={warn ? 'true' : 'false'} style={warn ? { color: 'var(--warn)' } : undefined}>
                          {l.qty != null && l.unit ? amountWithUnit(l.qty, l.unit) : l.qty ?? ''} {l.label} · {l.flag ?? how}
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            })}
          </ul>
          <button type="button" className="cl-btn cl-focus" data-testid="binder-create" disabled={!chosen.length || busy || matching} onClick={() => void run()}>
            {stopped !== null ? 'Try the rest' : `Create these ${chosen.length} ${chosen.length === 1 ? 'drink' : 'drinks'}`}
          </button>
          {ran && !busy ? (
            <p className="cl-said" role="status" data-testid="binder-said">
              {failed
                ? `${made.length} of ${chosen.length} made; ${failed.name}${after ? ' and the rest were not' : ' was not'}.` +
                  (steps[stopped as number]?.id ? ` ${failed.name} is on the list with no recipe yet; it shows under no recipe.` : '')
                : `${made.length} ${made.length === 1 ? 'drink' : 'drinks'} made.`}
              {' '}Prices are set on each drink.
              {loose ? ` ${loose} counted ${loose === 1 ? 'line has' : 'lines have'} no shelf good yet; ${loose === 1 ? 'it waits' : 'they wait'} in Lines not linked to your shelf.` : ''}
            </p>
          ) : null}
        </>
      ) : null}
    </Sheet>
  );
}

export default function ImportBinder({ manages, onList, listComplete }: { manages: boolean; onList: string[]; listComplete: boolean }) {
  const [open, setOpen] = useState(false);
  if (!manages) return null;
  return (
    <>
      <button type="button" className="cl-btn cl-focus" data-testid="binder-open" onClick={() => setOpen(true)} style={{ marginTop: 8, marginLeft: 8 }}>
        Import a spec binder
      </button>
      {open ? <BinderSheet onClose={() => setOpen(false)} onList={onList} listComplete={listComplete} /> : null}
    </>
  );
}
