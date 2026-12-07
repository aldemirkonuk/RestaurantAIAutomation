/**
 * The guest's menu (r111 menu-g1, ADR 0403): what a QR on a table opens. Outside the app
 * shell and with no sign-in: it reads `GET /public/menus/:token` with a plain fetch that
 * sends no cookie and no token, and shows the house's current menu through the same layout
 * the printed menu uses. While the house is still carrying prices the gateway sends none,
 * and the page says the menu is being updated. No motion.
 */
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { formatMoney } from '@/lib/currency';
import { MenuSheetLayout, type SheetSection } from './MenuSheetLayout';
import { optionsWords } from './printed-options-words';
import type { PrintedOption } from '../../../services/api/menus';

const API = `${import.meta.env.VITE_API_GATEWAY_URL || 'http://localhost:4000'}/api/v1`;

export const NOT_AVAILABLE = 'This menu is not available right now.';

interface GuestMenu {
  state: 'ready' | 'updating';
  house: { name: string | null };
  currency: string | null;
  sections: Array<{
    heading: string | null;
    lines: Array<{ name: string; nameAlt?: string | null; description: string | null; marks: string[]; prices?: Array<{ label: string | null; amount: number }>; soldOut?: boolean; options?: PrintedOption[] }>;
  }>;
}

type Read = { kind: 'loading' } | { kind: 'gone' } | { kind: 'failed' } | { kind: 'menu'; menu: GuestMenu };

const KNOWN_HEADINGS: Record<string, string> = {
  red: 'Red wine',
  white: 'White wine',
  rose: 'Rosé',
  sparkling: 'Sparkling wine',
  spirit: 'Spirits',
  'soft drink': 'Soft drinks',
};

/**
 * r112 menu-r112-8: a section heading typed in lowercase ("red") prints as the owner's own
 * sheet says it ("Red wine"). Same names as the owner's drinks page (HouseMenu `sectionName`);
 * any other all-lowercase heading gets each word's first letter raised. Written for any
 * alphabet (the owner's `\b\w` rule splits "çorba"); a heading with a capital in it is
 * printed as typed ("BBQ", "Çorbalar"). The letter is raised in the house's alphabet, never
 * the guest's browser locale: Turkish and Azeri raise "i" to "İ", so a word with a Turkish
 * letter in it, or a heading of a house whose money is the lira or the manat, is raised
 * with that rule; every other heading is raised the English way, on any phone.
 */
const DOTTED_I_MONEY = new Set(['TRY', 'AZN']);
const TURKISH_LETTER = /[çğıöşüÇĞİÖŞÜ]/;

export function guestHeading(heading: string | null, currency: string | null = null): string | null {
  const typed = heading?.trim();
  if (!typed) return heading;
  const known = KNOWN_HEADINGS[typed];
  if (known) return known;
  if (typed !== typed.toLocaleLowerCase()) return typed;
  const houseDotted = currency !== null && DOTTED_I_MONEY.has(currency.toUpperCase());
  return typed.replace(/(^|[\s/&-])(\p{L}[^\s/&-]*)/gu, (_, gap: string, word: string) => {
    const locale = houseDotted || TURKISH_LETTER.test(word) ? 'tr' : 'en';
    return gap + word.charAt(0).toLocaleUpperCase(locale) + word.slice(1);
  });
}

export function sheetOf(menu: GuestMenu): SheetSection[] {
  return menu.sections.map((section, si) => ({
    heading: guestHeading(section.heading, menu.currency),
    lines: section.lines.map((line, li) => ({
      key: `${si}-${li}`,
      name: line.name,
      nameAlt: line.nameAlt ?? null,
      marks: line.marks,
      // r112 menu-g1: a line sold out today stays on the menu and says so in place of its prices.
      soldOut: line.soldOut === true,
      prices:
        menu.state === 'ready' && line.soldOut !== true
          ? (line.prices ?? []).map((p) => `${p.label ? `${p.label} ` : ''}${formatMoney(p.amount, menu.currency)}`)
          : [],
      description: line.description,
      // r113 menu-g2b: the gateway sends a delta only while the line's prices go; say none otherwise too.
      options: optionsWords(
        menu.state === 'ready' && line.soldOut !== true ? line.options : line.options?.map((o) => ({ ...o, delta_minor: null })),
        menu.currency,
      ),
    })),
  }));
}

export default function MenuGuest() {
  const { token } = useParams<{ token: string }>();
  const [read, setRead] = useState<Read>({ kind: 'loading' });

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
        <>
          {read.menu.house.name ? <h1 className="mdv-menu-print__heading">{read.menu.house.name}</h1> : null}
          {read.menu.state === 'updating' ? (
            <p role="status" className="cl-said" data-testid="menu-guest-updating">
              The menu is being updated, so prices are not shown just now. Ask your server for a price.
            </p>
          ) : null}
          <MenuSheetLayout
            label="The menu"
            sections={sheetOf(read.menu)}
            foot={`Menu of ${read.menu.house.name ?? 'this house'}. It is the house's current menu.`}
          />
        </>
      )}
    </main>
  );
}
