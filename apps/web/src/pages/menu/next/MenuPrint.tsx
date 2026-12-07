/**
 * `/menu/print` — the current menu laid out for the guests, to print (r110 menu-g3).
 *
 * Once a price changes, a printed menu is wrong; this prints the menu as it is now. It reads
 * the active house's current menu through the same read `/menu` uses (`getMenu`; the gateway
 * pages its lines by keyset past 1000 rows), in printed order (`line_no` when the line has
 * one, else the order received), under its own sections, kitchen lines included. Money is
 * the house's, through the same formatter `/menu` uses; a line with no price prints none,
 * never 0. The house comes from the signed-in member's active house, never from the URL.
 * Any member may print (the menu is public); no raw line is drawn.
 *
 * It refuses, in words, while the current menu has prices still to carry to the house (the
 * plan's `change` + `new_wine`, the count `/menu` calls "Finish carrying N prices"), or when
 * that could not be checked: the printed price must be the till's.
 *
 * A static page: no motion. It prints itself once the fonts are ready (`document.fonts.ready`).
 */
import { useEffect, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../../contexts/AuthContext';
import { getMenu, getMenuPlan, listMenuVersions, type MenuLine, type MenuPlan } from '../../../services/api/menus';
import { formatMoney } from '@/lib/currency';
import { useHouseCurrencyRead } from './house-currency';
import { optionsWords } from './printed-options-words';
import { houseDay } from './menu-clock';
import './menu-print.css';
import { MenuSheetLayout } from './MenuSheetLayout';

type PrintSize = { label: string; ml?: number | null; price: number | string };
/** The fields a line may carry from a newer gateway (printed place, printed sizes). */
type PrintLine = MenuLine & { line_no?: number | null; printed_sizes?: PrintSize[] | null };

export interface PrintSection {
  heading: string | null;
  lines: PrintLine[];
}

/**
 * The words a scanned line's `category` may hold (the gateway's MENU_CATEGORY_VOCABULARY, which the prompt
 * asks for instead of the printed heading) and the heading each prints under. A heading the house typed or
 * its sheet named ("Çorbalar", "Tatlılar") is not in this list and prints as it is.
 */
const VOCABULARY_HEADINGS: Record<string, string> = {
  red: 'Red', white: 'White', rose: 'Rosé', sparkling: 'Sparkling', orange: 'Orange', dessert: 'Dessert',
  fortified: 'Fortified', beer: 'Beer', cider: 'Cider', sake: 'Sake', cocktail: 'Cocktails', spirit: 'Spirits',
  whiskey: 'Whiskey', 'soft drink': 'Soft drinks', 'non-alcoholic': 'Non-alcoholic',
};

/**
 * The heading a line prints under, or null for none. `category` is a vocabulary word for a scanned line and
 * "food" for a read dish whose section did not read as kitchen: those printed as `red`, `rose`, `food` (r110
 * review R7). A vocabulary word is shown as a heading, "food" prints no heading rather than the word, and the
 * printed section itself is not kept on a line (it would need a column), so a dish prints in the untitled group.
 */
export function printedHeading(category: string | null | undefined): string | null {
  const raw = (category ?? '').trim();
  if (!raw) return null;
  const key = raw.toLocaleLowerCase('en');
  if (key === 'food') return null;
  if (raw === key && key in VOCABULARY_HEADINGS) return VOCABULARY_HEADINGS[key];
  return raw;
}

/**
 * The lines in printed order, grouped under their sections in the order each section is
 * first printed. A line with no section joins an untitled one. Exported for the spec.
 */
export function printedSections(lines: PrintLine[]): PrintSection[] {
  const placed = lines
    .map((line, at) => ({ line, at }))
    .sort((a, b) => {
      const pa = typeof a.line.line_no === 'number' ? a.line.line_no : null;
      const pb = typeof b.line.line_no === 'number' ? b.line.line_no : null;
      if (pa !== null && pb !== null && pa !== pb) return pa - pb;
      if (pa !== null && pb === null) return -1;
      if (pa === null && pb !== null) return 1;
      return a.at - b.at;
    });
  const out: PrintSection[] = [];
  const index = new Map<string, PrintSection>();
  for (const { line } of placed) {
    const heading = printedHeading(line.category);
    const key = heading?.toLocaleLowerCase('tr') ?? '';
    let section = index.get(key);
    if (!section) {
      section = { heading, lines: [] };
      index.set(key, section);
      out.push(section);
    }
    section.lines.push(line);
  }
  return out;
}

/**
 * The prices a line prints: the till's glass and bottle prices, always. Its other printed sizes
 * go with them only when every glass and bottle price the line has appears among them unchanged;
 * a correction or a "Raise prices" leaves `printed_sizes` as the import wrote it, so a size that
 * no longer agrees with the till is left off the paper (r110 review R3). Never 0 for none.
 */
export function printedPrices(line: PrintLine, currency: string | null): string[] {
  const glass = line.by_glass_price;
  const bottle = line.bottle_price;
  const till = [glass, bottle].filter((p) => p !== null && p !== undefined).map(Number);
  const sizes = (line.printed_sizes ?? []).filter((s) => s && s.label && Number.isFinite(Number(s.price)));
  const agree = till.length > 0 && till.every((t) => sizes.some((s) => Math.abs(Number(s.price) - t) < 0.005));
  if (sizes.length >= 2 && agree) return sizes.map((s) => `${s.label} ${formatMoney(Number(s.price), currency)}`);
  const out: string[] = [];
  if (glass !== null && glass !== undefined) out.push(`Glass ${formatMoney(glass, currency)}`);
  if (bottle !== null && bottle !== undefined) out.push(glass !== null && glass !== undefined ? `Bottle ${formatMoney(bottle, currency)}` : formatMoney(bottle, currency));
  return out;
}

/**
 * The till's price where a lock holds one the menu does not carry (plan result
 * `held_by_lock`), by menu line id: a printed price is the till's, and the till
 * charges the locked one (ADR 0403 item 5). Exported for the spec.
 */
export function heldPrices(plan: MenuPlan | undefined): Map<string, { bottle?: number; glass?: number }> {
  const held = new Map<string, { bottle?: number; glass?: number }>();
  for (const l of plan?.lines ?? []) {
    for (const kind of ['bottle', 'glass'] as const) {
      const k = l[kind];
      if (k?.result !== 'held_by_lock' || !k.lock || k.menuPrice === null) continue;
      if (Math.abs(k.lock.lockedPrice - k.menuPrice) < 0.005) continue;
      held.set(l.menuItemId, { ...held.get(l.menuItemId), [kind]: k.lock.lockedPrice });
    }
  }
  return held;
}

function said(err: unknown): string {
  const e = err as { response?: { data?: { message?: unknown } }; message?: string };
  const m = e?.response?.data?.message;
  if (typeof m === 'string' && m.trim()) return m;
  return 'no answer came back';
}

export default function MenuPrint() {
  const { activeRestaurantId, availableRestaurants } = useAuth();
  const house = activeRestaurantId ?? null;
  const menu = useQuery({
    queryKey: ['menu', 'active', house],
    enabled: Boolean(house),
    queryFn: () => getMenu(house as string),
  });
  const menuId = menu.data?.menuId ?? null;
  const plan = useQuery({
    queryKey: ['menu', 'plan', menuId],
    enabled: Boolean(menuId),
    queryFn: () => getMenuPlan(menuId as string),
    retry: false,
  });
  const versions = useQuery({
    queryKey: ['menu', 'versions', house],
    enabled: Boolean(house),
    queryFn: listMenuVersions,
    retry: false,
  });
  const money = useHouseCurrencyRead(house);
  const currency = money.code;

  const toCarry = plan.data ? (plan.data.counts.change ?? 0) + (plan.data.counts.new_wine ?? 0) : null;
  const lines = (menu.data?.items ?? []) as PrintLine[];
  const held = useMemo(() => heldPrices(plan.data), [plan.data]);
  const heldLine = (line: PrintLine): PrintLine => {
    const lock = held.get(line.id);
    if (!lock) return line;
    return { ...line, ...(lock.bottle !== undefined ? { bottle_price: lock.bottle } : {}), ...(lock.glass !== undefined ? { by_glass_price: lock.glass } : {}) };
  };
  const sections = useMemo(() => printedSections(lines), [lines]);
  const houseName = availableRestaurants?.find((r) => r.id === house)?.name ?? null;
  const since = versions.data?.current?.madeCurrentAt
    ? houseDay(versions.data.current.madeCurrentAt, versions.data.timezone ?? null)
    : null;
  // The page prints itself once ready, so money is drawn only when the house's currency is known: without it
  // formatMoney writes "(currency not recorded)" beside every price, and that must not reach the paper.
  const ready = menu.isSuccess && lines.length > 0 && toCarry === 0 && money.settled && currency !== null;

  // Only this page prints: the app around it is hidden from the printer.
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
  else if (menu.isError) refusal = `The current menu could not be read (${said(menu.error)}). Nothing was printed.`;
  else if (menu.isSuccess && !menuId) refusal = 'This house has no current menu yet, so there is nothing to print.';
  else if (menu.isSuccess && lines.length === 0) refusal = 'The current menu has no lines, so there is nothing to print.';
  else if (plan.isError)
    refusal = `Whether every price has reached the house could not be checked (${said(plan.error)}). Print once it can, so the printed price is the till's.`;
  else if (menu.isSuccess && money.failed)
    refusal = `The house's currency could not be read (${said(money.error)}). Nothing was printed, so no price goes on paper without its currency.`;
  else if (menu.isSuccess && money.settled && currency === null)
    refusal = "This house has no currency set, so a price would print without one. Set the house's currency first, then print.";
  else if (toCarry !== null && toCarry > 0)
    refusal = `${toCarry} ${toCarry === 1 ? 'price is' : 'prices are'} still being carried to the house; print once they are, so the printed price is the till's.`;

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
        <p role="alert" className="cl-said" data-testid="menu-print-refused">
          {refusal}
        </p>
      ) : !ready ? (
        <p role="status" className="cl-said">
          Getting the current menu ready to print…
        </p>
      ) : (
        <MenuSheetLayout
          label="The menu, to print"
          sections={sections.map((section) => ({
            heading: section.heading,
            lines: section.lines.map((line) => ({
              key: String(line.id),
              name: line.name,
              nameAlt: line.printed_name_alt ?? null,
              marks: (line.printed_marks ?? []).filter(Boolean),
              prices: printedPrices(heldLine(line), currency),
              description: line.description ?? null,
              options: optionsWords(line.printed_options, currency),
            })),
          }))}
          foot={`Menu of ${houseName ?? 'this house'}${since ? `, current since ${since}` : ''}.`}
        />
      )}
    </div>
  );
}
