/**
 * `/menu/changes/print` — what the current menu changed, laid out to print (r114 menu-r114-g3).
 *
 * Making a menu current changes the menu but never the till; the floor learns of it only from a bell
 * line. This is the paper to key the new prices into the till from, and to tell the floor what is new
 * and what is off. It reads the current menu's id (`listMenuVersions`), then what it changed
 * (`getMenuChanges`, the diff `/menu` folds), then the current menu (`getMenu`) for each new line's
 * description and marks. The house comes from the signed-in session, never from the URL. Any member may
 * print it (prices are public).
 *
 * Four blocks, each only when it has something: "Key these prices into the till" (a price that moved,
 * began or stopped being priced, in the plan's money words, by section then name), "New on the menu"
 * (name, description, marks), "Taken off", "Not compared" (on the menu twice, or in another money).
 * With no previous menu it says so. A read that failed says so and prints nothing (ADR 0020).
 *
 * A static page: no motion. It prints itself once the fonts are ready, as `/menu/print` does.
 */
import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../../contexts/AuthContext';
import { getMenu, getMenuChanges, listMenuVersions, type MenuChanges, type MenuLine } from '../../../services/api/menus';
import { houseDay } from './menu-clock';
import { useHouseCurrencyRead } from './house-currency';
import { kitchenChangeWords } from './MenuPlan';
import './menu-print.css';

type Diff = NonNullable<MenuChanges['diff']>;
const none = { changed: [], added: [], gone: [], notCompared: [] } as Diff;

function bySectionThenName<T extends { name: string; section: string | null }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    // A row with no section goes last.
    if ((a.section === null) !== (b.section === null)) return a.section === null ? 1 : -1;
    return (a.section ?? '').localeCompare(b.section ?? '', 'tr') || a.name.localeCompare(b.name, 'tr');
  });
}

export interface ChangeBlocks {
  till: string[];
  added: Array<{ name: string; description: string | null; marks: string[] }>;
  gone: string[];
  notCompared: string[];
}

/** The four blocks, sorted and worded. `lines` are the current menu's, for the new ones' descriptions and marks. Exported for the spec. */
export function changeBlocks(diff: Diff, lines: Array<Pick<MenuLine, 'name' | 'description' | 'printed_marks'>>, currency: string | null): ChangeBlocks {
  const one = (part: Partial<Diff>) => kitchenChangeWords({ ...none, ...part }, currency);
  const byName = new Map<string, Pick<MenuLine, 'name' | 'description' | 'printed_marks'>>();
  for (const l of lines) {
    const key = l.name.trim().toLocaleLowerCase('tr');
    if (!byName.has(key)) byName.set(key, l);
  }
  return {
    till: bySectionThenName(diff.changed).flatMap((c) => one({ changed: [c] })),
    added: bySectionThenName(diff.added).map((a) => {
      const line = byName.get(a.name.trim().toLocaleLowerCase('tr'));
      return { name: a.name, description: line?.description?.trim() || null, marks: (line?.printed_marks ?? []).filter(Boolean) };
    }),
    gone: bySectionThenName(diff.gone).map((g) => g.name),
    notCompared: bySectionThenName(diff.notCompared).flatMap((n) => one({ notCompared: [n] })),
  };
}

function said(err: unknown): string {
  const e = err as { response?: { data?: { message?: unknown } }; message?: string };
  const m = e?.response?.data?.message;
  if (typeof m === 'string' && m.trim()) return m;
  return 'no answer came back';
}

export default function MenuChangesPrint() {
  const { activeRestaurantId, availableRestaurants } = useAuth();
  const house = activeRestaurantId ?? null;
  const versions = useQuery({ queryKey: ['menu', 'versions', house], enabled: Boolean(house), queryFn: listMenuVersions, retry: false });
  const menuId = versions.data?.current?.menuId ?? null;
  const changes = useQuery({ queryKey: ['menu-changes', menuId], enabled: Boolean(menuId), queryFn: () => getMenuChanges(menuId as string), retry: false });
  const hasDiff = Boolean(changes.data?.diff);
  const menu = useQuery({ queryKey: ['menu', 'active', house], enabled: Boolean(house) && hasDiff, queryFn: () => getMenu(house as string), retry: false });
  const money = useHouseCurrencyRead(house);
  const currency = money.code;
  const houseName = availableRestaurants?.find((r) => r.id === house)?.name ?? null;

  const first = changes.isSuccess && !changes.data.diff;
  const blocks = changes.data?.diff && menu.isSuccess ? changeBlocks(changes.data.diff, (menu.data?.items ?? []) as MenuLine[], currency) : null;
  const ready = money.settled && currency !== null && (first || blocks !== null);
  const since = changes.data?.since ? houseDay(changes.data.since, versions.data?.timezone ?? null) : null;

  useEffect(() => {
    document.body.classList.add('mdv-print-menu');
    return () => document.body.classList.remove('mdv-print-menu');
  }, []);
  const printed = useRef(false);
  useEffect(() => {
    if (!ready || printed.current) return;
    let live = true;
    const fonts = (document as Document & { fonts?: { ready?: Promise<unknown> } }).fonts?.ready ?? Promise.resolve();
    void fonts.then(() => {
      if (!live || printed.current) return;
      printed.current = true;
      window.print();
    });
    return () => {
      live = false;
    };
  }, [ready]);

  let refusal: string | null = null;
  if (!house) refusal = 'This session is not attached to a house, so there is no menu to print.';
  else if (versions.isError) refusal = `The house's menus could not be read (${said(versions.error)}). Nothing was printed.`;
  else if (versions.isSuccess && !menuId) refusal = 'This house has no current menu yet, so there is nothing to print.';
  else if (changes.isError) refusal = `What the current menu changed could not be read (${said(changes.error)}). Nothing was printed.`;
  else if (menu.isError) refusal = `The current menu could not be read (${said(menu.error)}). Nothing was printed.`;
  else if (money.failed) refusal = `The house's currency could not be read (${said(money.error)}). Nothing was printed, so no price goes on paper without its currency.`;
  else if (money.settled && currency === null) refusal = "This house has no currency set, so a price would print without one. Set the house's currency first, then print.";

  const empty = blocks && !blocks.till.length && !blocks.added.length && !blocks.gone.length && !blocks.notCompared.length;
  return (
    <div className="mdv-menu-print-page">
      <div className="mdv-menu-print-bar">
        <a className="cl-btn cl-focus" href="/menu">Back to the menu</a>
        {ready ? (
          <button type="button" className="cl-btn cl-focus" onClick={() => window.print()}>
            Print again
          </button>
        ) : null}
      </div>
      {refusal ? (
        <p role="alert" className="cl-said" data-testid="menu-changes-print-refused">
          {refusal}
        </p>
      ) : !ready ? (
        <p role="status" className="cl-said">
          Getting what changed ready to print…
        </p>
      ) : (
        <article className="mdv-menu-print" aria-label="What the menu changed, to print">
          {first ? (
            <p data-testid="menu-changes-print-first">This is the house's first menu; there is nothing to compare.</p>
          ) : empty ? (
            <p data-testid="menu-changes-print-empty">Nothing on the menu differs from the last one.</p>
          ) : null}
          {blocks && blocks.till.length > 0 ? (
            <section className="mdv-menu-print__section" data-testid="menu-changes-print-till">
              <h2 className="mdv-menu-print__heading">Key these prices into the till</h2>
              <ul className="mdv-menu-print__lines">{blocks.till.map((w, i) => <li key={`${i}-${w}`} className="mdv-menu-print__line">{w}</li>)}</ul>
            </section>
          ) : null}
          {blocks && blocks.added.length > 0 ? (
            <section className="mdv-menu-print__section" data-testid="menu-changes-print-added">
              <h2 className="mdv-menu-print__heading">New on the menu</h2>
              <ul className="mdv-menu-print__lines">
                {blocks.added.map((a, i) => (
                  <li key={`${i}-${a.name}`} className="mdv-menu-print__line">
                    <span className="mdv-menu-print__name">{a.name}</span>
                    {a.marks.length > 0 ? <span className="mdv-menu-print__marks"> {a.marks.join(' ')}</span> : null}
                    {a.description ? <p className="mdv-menu-print__desc">{a.description}</p> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {blocks && blocks.gone.length > 0 ? (
            <section className="mdv-menu-print__section" data-testid="menu-changes-print-gone">
              <h2 className="mdv-menu-print__heading">Taken off</h2>
              <ul className="mdv-menu-print__lines">{blocks.gone.map((n, i) => <li key={`${i}-${n}`} className="mdv-menu-print__line">{n}</li>)}</ul>
            </section>
          ) : null}
          {blocks && blocks.notCompared.length > 0 ? (
            <section className="mdv-menu-print__section" data-testid="menu-changes-print-not-compared">
              <h2 className="mdv-menu-print__heading">Not compared</h2>
              <ul className="mdv-menu-print__lines">{blocks.notCompared.map((w, i) => <li key={`${i}-${w}`} className="mdv-menu-print__line">{w}</li>)}</ul>
            </section>
          ) : null}
          <footer className="mdv-menu-print__foot" data-testid="menu-changes-print-foot">
            {`Changes to the menu of ${houseName ?? 'this house'}${since ? `, current since ${since}` : ''}.`}
          </footer>
        </article>
      )}
    </div>
  );
}
