/**
 * Where it is sold (r112 inventory g1): the recipe side of the good drawer's
 * "Used in". The current menus that list the drink or dish (menu and
 * section), the till buttons that sell it, and for a house-made component a
 * pointer to its Drawn by block. Every role reads it; the menu's price is
 * shown only when the gateway sent it (a role that sees money), so staff see
 * names and sections and never a price.
 *
 * "Not on a current menu" is said only when the menu was read: an unread
 * group says unread, never none. No animation: "Reading…" holds one row's
 * height, like Drawn by.
 *
 * Each till button says how many serves one sale of it is (r115 drinks-g1):
 * "1 sale = 4 serves" for a pitcher, to every role. An owner or a manager
 * gets the number in a box (0.25 to 50, in quarters) that saves when it
 * loses focus, and a sentence saying from which day it applies: a sale the
 * till sent before then kept what it counted then. Saved text swaps in with
 * no motion (DD-r106-31).
 */
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../../../contexts/AuthContext';
import { dishesApi, type SoldThrough } from '../../../../services/api/recipes';
import { setServesPerSale } from '../../../../services/api/posHub';
import { reason, useCanEditRecipe } from './useRecipe';
import { useHouseDate } from './useHouseDate';

export const NOT_ON_MENU = 'Not on a current menu';
export const NO_CURRENT_MENU = 'The house has no current menu.';
export const MENU_UNREAD = 'Which menus list it could not be read. This is unread, not none.';
export const NO_TILL_BUTTON = 'No till button sells it.';
export const TILL_UNREAD = 'Which till buttons sell it could not be read. This is unread, not none.';
export const COMPONENT_NO_BLOCK = 'It is made in the house. Which recipes draw it is not on this sheet yet.';

type OnMenu = SoldThrough['onMenu'];
type AtTill = SoldThrough['atTill'];
type TillLine = Extract<AtTill, { readable: true }>['lines'][number];

export const SERVES_MIN = 0.25;
export const SERVES_MAX = 50;
export const SERVES_REFUSED = `A number of serves from ${SERVES_MIN} to ${SERVES_MAX}, in quarters (0.25, 0.5, 0.75).`;

/** "1 sale = 4 serves"; a button with no number set is 1. */
export function saleSaid(n: number | null | undefined): string {
  const v = n ?? 1;
  return `1 sale = ${v} ${v === 1 ? 'serve' : 'serves'}`;
}

/** The box's text as serves: a number in the band in quarter steps, null for an empty box (1), or 'bad'. */
export function readServes(text: string): number | null | 'bad' {
  const t = text.trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < SERVES_MIN || n > SERVES_MAX || !Number.isInteger(n * 4)) return 'bad';
  return n;
}

/** Owner or manager: the number in a box that saves on blur, and from which day it applies. */
function ServesBox({ line, queryKey }: { line: TillLine; queryKey: readonly unknown[] }) {
  const qc = useQueryClient();
  const sayDate = useHouseDate();
  const saved = line.servesPerSale ?? null;
  const [text, setText] = useState(saved == null ? '' : String(saved));
  const [refused, setRefused] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (v: number | null) => setServesPerSale(line.id, v),
    onSuccess: () => {
      setRefused(null);
      void qc.invalidateQueries({ queryKey });
    },
  });
  const from = sayDate(line.servesPerSaleFrom ?? null);
  const name = line.itemName || 'this button';
  return (
    <span className="cl-rcp-serves">
      <label>
        <span className="cl-note"> · serves a sale </span>
        <input
          className="cl-field cl-focus cl-num"
          type="number"
          inputMode="decimal"
          min={SERVES_MIN}
          max={SERVES_MAX}
          step={0.25}
          placeholder="1"
          aria-label={`Serves of the recipe in one sale of ${name}`}
          aria-invalid={refused !== null}
          value={text}
          disabled={save.isPending}
          data-testid={`till-serves-box-${line.id}`}
          onChange={(e) => setText(e.target.value)}
          onBlur={(e) => {
            // A number box hands over '' for text it cannot read ('-', '4e'),
            // which would save as "no number": ask the box, never guess.
            const v = e.target.validity.badInput ? 'bad' : readServes(text);
            if (v === 'bad') {
              setRefused(SERVES_REFUSED);
              return;
            }
            setRefused(null);
            if (v === saved) return;
            save.mutate(v);
          }}
        />
      </label>
      {refused ? (
        <span className="cl-note" role="alert" data-testid={`till-serves-refused-${line.id}`}>
          {' '}
          {refused}
        </span>
      ) : save.isError ? (
        <span className="cl-note" role="alert" data-testid={`till-serves-refused-${line.id}`}>
          {' '}
          Not saved: {reason(save.error)}
        </span>
      ) : null}
      <span className="cl-note" data-testid={`till-serves-from-${line.id}`} style={{ display: 'block' }}>
        {saved != null && from
          ? `Counts from ${from}. A sale the till sent before then kept what it counted then (1 serve each before any number was set).`
          : from
            ? `Counts 1 serve from ${from}. A sale the till sent before then kept what it counted then.`
            : 'Each sale counts 1 serve until a number is set. A number counts from the day it is saved; earlier sales keep 1 serve each.'}
      </span>
    </span>
  );
}

function MenuPart({ onMenu, sayMoney }: { onMenu: OnMenu; sayMoney: (n: number) => string }) {
  if (!onMenu.readable) return <p className="cl-note" data-testid="sold-menu-note">{MENU_UNREAD}</p>;
  if (onMenu.currentMenus === 0) return <p className="cl-note" data-testid="sold-menu-note">{NO_CURRENT_MENU}</p>;
  if (onMenu.lines.length === 0) return <p className="cl-note" data-testid="sold-menu-note">{NOT_ON_MENU}.</p>;
  const price = onMenu.price;
  return (
    <>
      <ul className="cl-rcp-sold-list" data-testid="sold-menu-lines">
        {onMenu.lines.map((l, i) => (
          <li key={`${l.menuId}:${i}`}>
            {l.menuName ?? 'A current menu'}
            {l.section ? <span className="cl-note"> · {l.section}</span> : null}
            {l.lineName ? <span className="cl-note"> · as “{l.lineName}”</span> : null}
          </li>
        ))}
      </ul>
      {price?.found === 'one' && price.prices.length > 0 ? (
        <p className="cl-note" data-testid="sold-menu-price">
          The menu asks {price.prices.map(sayMoney).join(' or ')}.
        </p>
      ) : price?.found === 'several' ? (
        <p className="cl-note" data-testid="sold-menu-price">
          The current menus state {price.lines} different prices for it.
        </p>
      ) : null}
    </>
  );
}

function TillPart({ atTill, queryKey }: { atTill: AtTill; queryKey: readonly unknown[] }) {
  const mayEdit = useCanEditRecipe();
  if (!atTill.readable) return <p className="cl-note" data-testid="sold-till-note">{TILL_UNREAD}</p>;
  if (atTill.why) return <p className="cl-note" data-testid="sold-till-note">{atTill.why}.</p>;
  if (atTill.lines.length === 0) return <p className="cl-note" data-testid="sold-till-note">{NO_TILL_BUTTON}</p>;
  return (
    <ul className="cl-rcp-sold-list" data-testid="sold-till-lines">
      {atTill.lines.map((b) => (
        <li key={b.id}>
          {b.itemName || 'A button with no name'}
          <span className="cl-note">
            {' '}
            · {b.source === '*' ? 'any till' : b.source}
            {b.category ? ` · ${b.category}` : ''}
            {' · '}
            <span data-testid={`till-serves-${b.id}`}>{saleSaid(b.servesPerSale)}</span>
          </span>
          {mayEdit ? <ServesBox key={`${b.id}:${b.servesPerSale ?? ''}`} line={b} queryKey={queryKey} /> : null}
        </li>
      ))}
    </ul>
  );
}

/** The sheet's own Drawn by block, when it is on the page (it lands with the component's sheet, #2765). */
function DrawnByPointer() {
  const here = useRef<HTMLParagraphElement>(null);
  const [block, setBlock] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const sheet = here.current?.closest('[data-testid="recipe-sheet"]') ?? document;
    setBlock(sheet.querySelector<HTMLElement>('[data-testid="drawn-by"]'));
  }, []);
  return (
    <p className="cl-note" ref={here} data-testid="sold-drawn-by">
      {block ? (
        <>
          It is made in the house; the recipes that draw it are under{' '}
          <button
            type="button"
            className="cl-focus cl-linkish"
            onClick={() => {
              const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
              block.scrollIntoView({ behavior: reduce ? 'instant' : 'smooth', block: 'start' });
            }}
          >
            Drawn by
          </button>
          .
        </>
      ) : (
        COMPONENT_NO_BLOCK
      )}
    </p>
  );
}

export default function RecipeSoldThrough({
  kind,
  id,
  sayMoney,
}: {
  kind: 'cocktail' | 'dish';
  id: string;
  sayMoney: (n: number) => string;
}) {
  const { activeRestaurantId } = useAuth();
  const side = kind === 'dish' ? 'dish' : 'drink';
  const queryKey = ['recipes', activeRestaurantId ?? null, side, id, 'sold-through'] as const;
  const q = useQuery({
    queryKey,
    queryFn: () => dishesApi.soldThrough(activeRestaurantId as string, side, id),
    enabled: !!activeRestaurantId,
    staleTime: 30_000,
    retry: false,
  });
  return (
    <section className="cl-rcp-sold" data-testid="sold-through" aria-label="Where it is sold">
      <h4 className="cl-sec" style={{ margin: 0 }}>
        On the menu
      </h4>
      {q.isPending ? (
        <p className="cl-note" style={{ minHeight: '1.5em' }} data-testid="sold-reading">
          Reading…
        </p>
      ) : q.isError ? (
        <p className="cl-note" data-testid="sold-menu-note">
          {MENU_UNREAD}
        </p>
      ) : (
        <MenuPart onMenu={q.data.onMenu} sayMoney={sayMoney} />
      )}
      <h4 className="cl-sec" style={{ margin: 0 }}>
        At the till
      </h4>
      {q.isPending ? (
        <p className="cl-note" style={{ minHeight: '1.5em' }}>
          Reading…
        </p>
      ) : q.isError ? (
        <p className="cl-note" data-testid="sold-till-note">
          {TILL_UNREAD}
        </p>
      ) : (
        <TillPart atTill={q.data.atTill} queryKey={queryKey} />
      )}
      {q.data?.drawnBy ? <DrawnByPointer /> : null}
    </section>
  );
}
