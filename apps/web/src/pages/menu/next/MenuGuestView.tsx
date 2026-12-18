/**
 * The guest's menu view, with no router in it (r113 menu-r113-5): the light entry
 * (guest.html -> guest-main.tsx) mounts it so a diner downloads no router or app shell.
 * The in-app route (MenuGuest.tsx) wraps the same view. Original note:
 *
 * The guest's menu (r111 menu-g1, ADR 0403): what a QR on a table opens. Outside the app
 * shell and with no sign-in: it reads `GET /public/menus/:token` with a plain fetch that
 * sends no cookie and no token, and shows the house's current menu through the same layout
 * the printed menu uses. While the house is still carrying prices the gateway sends none,
 * and the page says the menu is being updated. Its one motion is the section bar's underline
 * (MenuGuestBar, r113 menu-r113-g4). The marks filter (MenuGuestMarks, r114 menu-g4) shows only
 * the lines carrying the printed marks a guest picks; the section bar then lists only the sections
 * it leaves, and its own three-section rule applies.
 */
import { useEffect, useState } from 'react';
import { formatMoney } from '@/lib/currency';
import { MenuSheetLayout, type SheetSection } from './MenuSheetLayout';
import { MenuGuestBar } from './MenuGuestBar';
import { MenuGuestMarks, linesMarked, markChoices } from './MenuGuestMarks';
import { FIND_MIN_LINES, MenuGuestFind, findLines, findSentence, linesOnMenu } from './MenuGuestFind';
import { guestHeading } from './menu-heading';
import { optionsBeside } from './printed-options-words';
import type { PrintedOption } from '../../../services/api/menus';

const ANCHOR = 'mdv-gsec';

const API = `${import.meta.env.VITE_API_GATEWAY_URL || 'http://localhost:4000'}/api/v1`;

export { guestHeading };

export const NOT_AVAILABLE = 'This menu is not available right now.';

export interface GuestMenu {
  state: 'ready' | 'updating';
  house: { name: string | null };
  currency: string | null;
  sections: Array<{
    heading: string | null;
    lines: Array<{ name: string; nameAlt?: string | null; description: string | null; marks: string[]; prices?: Array<{ label: string | null; amount: number }>; soldOut?: boolean; options?: PrintedOption[] }>;
  }>;
}

type Read = { kind: 'loading' } | { kind: 'gone' } | { kind: 'failed' } | { kind: 'menu'; menu: GuestMenu };

export function sheetOf(menu: GuestMenu): SheetSection[] {
  return menu.sections.map((section, si) => ({
    heading: guestHeading(section.heading, menu.currency),
    lines: section.lines.map((line, li) => {
      const prices =
        menu.state === 'ready' && line.soldOut !== true
          ? (line.prices ?? []).map((p) => `${p.label ? `${p.label} ` : ''}${formatMoney(p.amount, menu.currency)}`)
          : [];
      return {
        key: `${si}-${li}`,
        name: line.name,
        nameAlt: line.nameAlt ?? null,
        marks: line.marks,
        // r112 menu-g1: a line sold out today stays on the menu and says so in place of its prices.
        soldOut: line.soldOut === true,
        prices,
        description: line.description,
        // r113 menu-g2b, r114: an option's delta is a price, so it shows only beside a price the
        // line shows (ADR 0403 item 5). Updating, sold out, or a line with no printed price: labels.
        options: optionsBeside(line.options, prices.length > 0, menu.currency),
      };
    }),
  }));
}

export function MenuGuestView({ token }: { token: string | undefined }) {
  const [read, setRead] = useState<Read>({ kind: 'loading' });
  const [chosen, setChosen] = useState<string[]>([]);

  useEffect(() => {
    let live = true;
    setRead({ kind: 'loading' });
    fetch(`${API}/public/menus/${encodeURIComponent(token ?? '')}`, { credentials: 'omit' })
      .then(async (res) => {
        if (!live) return;
        if (res.status === 404) return setRead({ kind: 'gone' });
        if (!res.ok) return setRead({ kind: 'failed' });
        setRead({ kind: 'menu', menu: (await res.json()) as GuestMenu });
      })
      .catch(() => live && setRead({ kind: 'failed' }));
    return () => {
      live = false;
    };
  }, [token]);

  return (
    <main className="mdv-menu-print-page" data-testid="menu-guest">
      {read.kind === 'loading' ? (
        <p role="status" className="cl-said">Getting the menu…</p>
      ) : read.kind === 'gone' ? (
        <p role="alert" className="cl-said" data-testid="menu-guest-gone">{NOT_AVAILABLE}</p>
      ) : read.kind === 'failed' ? (
        <p role="alert" className="cl-said" data-testid="menu-guest-failed">
          The menu could not be reached just now. Try again in a moment.
        </p>
      ) : (
        <GuestSheet menu={read.menu} chosen={chosen} onChoose={setChosen} />
      )}
    </main>
  );
}

/** The foot a guest reads under the live menu. A preview passes its own, which never says "current". */
export function currentFoot(house: string | null): string {
  return `Menu of ${house ?? 'this house'}. It is the house's current menu.`;
}

/**
 * The sheet a guest reads. `note` is a sticky line at the top (r115 menu-g2: the
 * preview says it is one); `foot` replaces the live foot. No motion added.
 */
export function GuestSheet({
  menu,
  chosen,
  onChoose,
  foot,
  note,
}: {
  menu: GuestMenu;
  chosen: string[];
  onChoose: (c: string[]) => void;
  foot?: string;
  note?: string;
}) {
  const all = sheetOf(menu);
  const choices = markChoices(all);
  // A choice the menu no longer offers is dropped, never left filtering out of sight.
  const live = chosen.filter((k) => choices.some((c) => c.key === k));
  // r115 menu-g3: the find narrows first, the marks then narrow what it left (AND).
  const [query, setQuery] = useState('');
  const canFind = linesOnMenu(all) >= FIND_MIN_LINES;
  const q = canFind ? query : '';
  const found = findLines(all, q);
  const sections = linesMarked(found, live);
  const shown = linesOnMenu(sections);
  return (
    <>
      {note ? (
        <p
          role="note"
          className="cl-said"
          style={{ position: 'sticky', top: 0, zIndex: 1, margin: 0, padding: '10px 0', background: 'var(--paper-0, #fff)' }}
          data-testid="menu-guest-note"
        >
          {note}
        </p>
      ) : null}
      {menu.house.name ? <h1 className="mdv-menu-print__heading">{menu.house.name}</h1> : null}
      {menu.state === 'updating' ? (
        <p role="status" className="cl-said" data-testid="menu-guest-updating">
          The menu is being updated, so prices are not shown just now. Ask your server for a price.
        </p>
      ) : null}
      {canFind ? (
        <MenuGuestFind query={query} onChange={setQuery} said={findSentence(q, shown, linesOnMenu(found))} />
      ) : null}
      <MenuGuestMarks
        choices={choices}
        chosen={live}
        shown={shown}
        onChange={onChoose}
      />
      <MenuGuestBar headings={sections.map((s) => s.heading)} prefix={ANCHOR} />
      <MenuSheetLayout
        anchorPrefix={ANCHOR}
        label="The menu"
        sections={sections}
        foot={foot ?? currentFoot(menu.house.name)}
      />
    </>
  );
}
