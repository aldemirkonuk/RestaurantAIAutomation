/**
 * "Replace these sections of the current menu" (r111 menu-g4, web half of
 * #2771). Under a kept read that is not current, while a current menu exists:
 * the read's sections, each one the current menu also has ticked, and "Make
 * the new draft" asks the gateway for a NEW draft -- the current menu without
 * the ticked sections, plus every line of the read -- and opens its plan, so
 * nothing changes until that draft is made current (the same road as Raise
 * prices, MenuReprice.tsx).
 *
 * What the gateway does decides what the page offers (menu-replace-sections.ts):
 *  - every line of the read goes in, ticked or not, so a read section the
 *    current menu does not have is "new, added" and has no box;
 *  - an untick of a section both menus have keeps BOTH sets of lines, and the
 *    row says so instead of hiding it;
 *  - a line with no section is always kept, so "No section" is never a box
 *    (the gateway drops a blank choice and would refuse a list of only that).
 * Sections are matched with the gateway's own fold (`foldMenuName`).
 *
 * The fold is the page's `.mdv-fold` (drop-zone.css); under reduced motion it
 * opens with no transition at all (ADR 0112). Nothing else moves.
 */
import { useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getMenu, replaceSections, type ReplaceSectionsResult } from '../../../services/api/menus';
import { useAuthStore } from '../../../stores';
import { MenuPlan } from './MenuPlan';
import '../../../components/mudavym/drop-zone.css';
import { MenuAct } from './MenuAct';

/** apps/api-gateway/src/menus/menus.service.ts `foldMenuName`, letter for letter. */
export function foldSection(name: unknown): string {
  return String(name ?? '')
    .replace(/[İIı]/g, 'i')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ReplaceChoice {
  /** The read's own spelling, the first time it appears. */
  section: string;
  readLines: number;
  /** Lines of the current menu under the same folded section (0: a new section). */
  currentLines: number;
}

/** The read's named sections in printed order, folded together, each with its count on both menus. */
export function replaceChoices(
  readLines: ReadonlyArray<{ category?: string | null }>,
  currentLines: ReadonlyArray<{ category?: string | null }>,
): { choices: ReplaceChoice[]; unsectioned: number } {
  const current = new Map<string, number>();
  for (const l of currentLines) {
    const f = foldSection(l.category);
    if (f) current.set(f, (current.get(f) ?? 0) + 1);
  }
  const byFold = new Map<string, ReplaceChoice>();
  let unsectioned = 0;
  for (const l of readLines) {
    const f = foldSection(l.category);
    if (!f) {
      unsectioned += 1;
      continue;
    }
    const c = byFold.get(f);
    if (c) c.readLines += 1;
    else byFold.set(f, { section: String(l.category).trim(), readLines: 1, currentLines: current.get(f) ?? 0 });
  }
  return { choices: [...byFold.values()], unsectioned };
}

/** Whether the fold is offered under a read (ReadMenuForm). */
export function offersReplace(s: {
  canManage: boolean;
  currentMenuId: string | null | undefined;
  isCurrent: boolean;
  reviewing: boolean;
  planning: boolean;
  lines: number;
}): boolean {
  return s.canManage && typeof s.currentMenuId === 'string' && !s.isCurrent && !s.reviewing && !s.planning && s.lines > 0;
}

const n = (k: number) => `${k} ${k === 1 ? 'line' : 'lines'}`;

/** The row's words: what the new draft does with this section as ticked. */
export function choiceWords(c: ReplaceChoice, ticked: boolean): string {
  if (c.currentLines === 0) return `${c.section}: new section, added (${n(c.readLines)}).`;
  return ticked
    ? `${c.section}: the current ${n(c.currentLines)} are replaced by this read's ${n(c.readLines)}.`
    : `${c.section}: kept twice, the current ${n(c.currentLines)} and this read's ${n(c.readLines)}.`;
}

export function replacedSentence(r: ReplaceSectionsResult): string {
  return `Made the draft "${r.name}" with ${n(r.lines)}. Nothing has changed yet; the plan below shows what Make current would do.`;
}

function gatewayWords(err: unknown): string {
  const d = (err as { response?: { data?: { message?: unknown; detail?: unknown } } })?.response?.data;
  const said = d?.detail ?? d?.message;
  if (typeof said === 'string' && said) return said;
  if (Array.isArray(said) && typeof said[0] === 'string') return said[0];
  return `The draft was not made (${err instanceof Error ? err.message : 'no reason given'}).`;
}

export function MenuReplaceSections({
  readMenuId,
  readLines,
}: {
  readMenuId: string;
  readLines: ReadonlyArray<{ category?: string | null }>;
}) {
  const queryClient = useQueryClient();
  const house = useAuthStore((s) => s.activeRestaurantId) ?? null;
  // The page's own read of the current menu (MenuNext `useActiveMenu`): the same key, one fetch.
  const cur = useQuery({ queryKey: ['menu', 'active', house], enabled: Boolean(house), queryFn: () => getMenu(house as string) });
  const [open, setOpen] = useState(false);
  const { choices, unsectioned } = useMemo(
    () => replaceChoices(readLines, cur.data?.items ?? []),
    [readLines, cur.data],
  );
  const [unticked, setUnticked] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [made, setMade] = useState<ReplaceSectionsResult | null>(null);
  const [said, setSaid] = useState<string | null>(null);

  const shared = choices.filter((c) => c.currentLines > 0);
  const ticked = shared.filter((c) => !unticked.has(c.section)).map((c) => c.section);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || ticked.length === 0) return;
    setBusy(true);
    setRefused(null);
    try {
      const r = await replaceSections(readMenuId, ticked);
      setMade(r);
      setSaid(replacedSentence(r));
      void queryClient.invalidateQueries({ queryKey: ['menu', 'versions'] });
    } catch (err) {
      setRefused(gatewayWords(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mdv-fold" style={{ marginTop: 12 }} data-testid="menu-replace">
      <button
        type="button"
        className="mdv-link mdv-fold__cue"
        style={{ minHeight: 44 }}
        aria-expanded={open}
        aria-controls="menu-replace-body"
        data-testid="menu-replace-cue"
        onClick={() => setOpen((o) => !o)}
      >
        Replace these sections of the current menu
        <span className="mdv-fold__chev" aria-hidden />
      </button>
      <div id="menu-replace-body" className="mdv-fold__body" data-open={open ? 'true' : 'false'}>
        <div className="mdv-fold__inner">
          <form onSubmit={submit} style={{ display: 'grid', gap: 10, paddingTop: 6 }} aria-label="Replace sections of the current menu">
            <p className="cl-note" style={{ margin: 0 }}>
              Makes a new draft: the current menu with the ticked sections taken out, and every line of this read put in.
              Lines with no section stay. Nothing changes until you make that draft current.
            </p>
            {cur.isError ? (
              <p role="alert" className="cl-said" style={{ margin: 0 }} data-testid="menu-replace-current-error">
                The current menu's sections could not be read just now, so nothing can be chosen yet.
              </p>
            ) : !cur.data ? (
              <p className="cl-note" style={{ margin: 0 }}>Reading the current menu's sections…</p>
            ) : (
              <>
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4 }}>
                  {choices.map((c) =>
                    c.currentLines > 0 ? (
                      <li key={c.section}>
                        <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
                          <input
                            type="checkbox"
                            style={{ width: 20, height: 20 }}
                            checked={!unticked.has(c.section)}
                            onChange={() =>
                              setUnticked((prev) => {
                                const next = new Set(prev);
                                if (next.has(c.section)) next.delete(c.section);
                                else next.add(c.section);
                                return next;
                              })
                            }
                            data-testid="menu-replace-section"
                          />
                          {choiceWords(c, !unticked.has(c.section))}
                        </label>
                      </li>
                    ) : (
                      <li key={c.section} className="cl-note" style={{ minHeight: 44, display: 'flex', alignItems: 'center' }} data-testid="menu-replace-new">
                        {choiceWords(c, false)}
                      </li>
                    ),
                  )}
                  {unsectioned > 0 ? (
                    <li className="cl-note" data-testid="menu-replace-unsectioned">
                      {n(unsectioned)} of this read with no section, added.
                    </li>
                  ) : null}
                </ul>
                {shared.length === 0 ? (
                  <p className="cl-said" style={{ margin: 0 }} data-testid="menu-replace-none">
                    None of this read's sections is on the current menu, so nothing would be replaced.
                  </p>
                ) : (
                  <div>
                    <MenuAct busy={busy} failed={refused !== null} done="Made"
                      type="submit"
                     
                      style={{ minHeight: 44 }}
                      disabled={ticked.length === 0}
                      data-testid="menu-replace-go"
                    >
                      Make the new draft
                    </MenuAct>
                    {ticked.length === 0 ? (
                      <p className="cl-note" style={{ margin: '4px 0 0' }}>Tick at least one section to replace.</p>
                    ) : null}
                  </div>
                )}
              </>
            )}
            {refused ? (
              <p role="alert" className="cl-said" style={{ margin: 0 }} data-testid="menu-replace-refused">
                {refused}
              </p>
            ) : null}
          </form>
        </div>
      </div>
      {said ? (
        <p role="status" className="cl-said" style={{ marginTop: 8 }} data-testid="menu-replace-said">
          {said}
        </p>
      ) : null}
      {made ? (
        <MenuPlan
          key={made.menuId}
          menuId={made.menuId}
          canManage
          onCancel={() => {
            setMade(null);
            setSaid(`The draft "${made.name}" is kept under Menus kept; nothing changed.`);
          }}
          onDone={() => {
            setMade(null);
            setOpen(false);
            setSaid(`"${made.name}" is the current menu now.`);
            void queryClient.invalidateQueries({ queryKey: ['menu'] });
          }}
        />
      ) : null}
    </section>
  );
}
