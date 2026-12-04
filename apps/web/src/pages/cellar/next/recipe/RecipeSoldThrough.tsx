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
 */
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../../../contexts/AuthContext';
import { dishesApi, type SoldThrough } from '../../../../services/api/recipes';

export const NOT_ON_MENU = 'Not on a current menu';
export const NO_CURRENT_MENU = 'The house has no current menu.';
export const MENU_UNREAD = 'Which menus list it could not be read. This is unread, not none.';
export const NO_TILL_BUTTON = 'No till button sells it.';
export const TILL_UNREAD = 'Which till buttons sell it could not be read. This is unread, not none.';
export const COMPONENT_NO_BLOCK = 'It is made in the house. Which recipes draw it is not on this sheet yet.';

type OnMenu = SoldThrough['onMenu'];
type AtTill = SoldThrough['atTill'];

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

function TillPart({ atTill }: { atTill: AtTill }) {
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
          </span>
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
  const q = useQuery({
    queryKey: ['recipes', activeRestaurantId ?? null, side, id, 'sold-through'] as const,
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
        <TillPart atTill={q.data.atTill} />
      )}
      {q.data?.drawnBy ? <DrawnByPointer /> : null}
    </section>
  );
}
