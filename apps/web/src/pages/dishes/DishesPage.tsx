/**
 * /dishes (ADR 0366): the house's dishes, each with a recipe on the drinks'
 * recipe engine. One row per dish; opening one mounts the same RecipeSheet the
 * cocktails use. Owner and manager see money and may add a dish; staff read
 * the list and the recipes with no money (the gateway sends them none).
 *
 * A failed read says why and never "No dishes yet." (ADR 0020).
 * `?open=<id>` opens that dish (the inventory drawer links here); the query
 * follows the open row with `replace`, so Back leaves the page.
 *
 * An editor changes an open dish's name, section and price, or takes it off
 * the list (its recipe versions are kept), in the open row above its sheet.
 * A price is typed as text: "12,50" and "12.50" both read as 12.5, and a
 * price that cannot be read is said, never dropped (a number field read
 * "12,50" as empty and saved the dish with no price).
 *
 * A cost a plate priced partly from stock without a verified invoice says so
 * under the figure ("partly invoiced"), as the dish's own cost card does; the
 * food cost share is written in the house's form ("%33,3" in a lira house),
 * as the inventory drawer writes it (r28 recipes audit, gaps 13 and 15).
 *
 * A "Menu" column beside the price shows what the house's current menu gives
 * a line of the dish's name, and "differs" when the two disagree (gap 2).
 * Only while a menu is current; an unread menu is said once above the list.
 *
 * The page opens on the list. What the menu and the list disagree about waits
 * in one fold above it ("Your menu: 5 to add, 3 prices differ"), the form
 * behind "Add a dish", and the checks behind "Filters"; each opens in place.
 *
 * In that fold, an owner or manager is offered the current menu's
 * dishes that are not on the list yet, all in one step (MenuDishesOffer;
 * r28 onboarding audit, gap 1, slice 3).
 *
 * Every role sees an Allergens column, and can check one allergen: the rows
 * that state it free are hidden, every other row stays (ListAllergens; r36
 * recipes audit, gap 8).
 *
 * The names and the figures are two reads (r41 recipes audit, gaps 2 and 3),
 * as on /cocktails: the list shows as soon as the names are read, its cost
 * cells say "…" while the figures are read, and a failed figures read blanks
 * only the figures and says so once above the list, never the names.
 * The opened dish offers to take the menu's price, after a confirm.
 *
 * Also there, the dishes whose price the menu states differently are
 * counted, shown, and taken all at once after one confirm (TakeMenuPrices);
 * so are the dishes the current menu prints no line of, which can be taken
 * off the list together (TakeOffMenu).
 */
import { useOneMoved } from '../inventory/next/useOneMoved';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../contexts/AuthContext';
import RecipeSheet from '../cellar/next/recipe/RecipeSheet';
import { ShareBasisCaption, ShareFigure, pourCostShare } from '../cellar/next/recipe/DrinkCards';
import { useListTax } from '../cellar/next/recipe/useListTax';
import type { ListTax } from '../cellar/next/recipe/listTax';
import { PRICE_UNREAD, priceText, readPrice } from '../cellar/next/recipe/price-text';
import { useHousePercent, type SayPercent } from '../cellar/next/recipe/useHousePercent';
import type { TakeOffMenuAnswer } from '../../services/api/recipes';
import { menuPricesKey, reason, useCanEditRecipe, useCreateDish, useDishFigures, useDishes, useHouseMoney, useMenuPrices, useRemoveDish, useTakeMenuPrices, useTakeOffMenu, useUpdateDish } from '../cellar/next/recipe/useRecipe';
import { MENU_PRICES_UNREAD, MenuPriceCell } from '../cellar/next/recipe/MenuPriceCell';
import { Collapse } from '../../components/mudavym/Collapse';
import { PageHead } from '../../components/mudavym/PageHead';
import { Why } from '../../components/mudavym/Why';
import MenuDishesOffer, { useMenuDishesOffer } from './MenuDishesOffer';
import { dishMatches, sectionsOf } from './fold';
import { ActButton, Arriving, SkeletonRows, useAct } from '@/components/mudavym';
import { useIsPhone } from '../../hooks/useIsPhone';
import { AllergenCell, AllergenCheck, allergenLine, keptFor } from '../cellar/next/recipe/ListAllergens';
import AllergenChartButton from '../cellar/next/recipe/AllergenChart';
import { CostWaits, NoRecipeYet } from '../cellar/next/recipe/ListCostWaits';
import UseMenuPrice, { menuPriceOffer } from '../cellar/next/recipe/UseMenuPrice';
import TakeMenuPrices, { type Takeable } from './TakeMenuPrices';
import type { DishFigureRow, DishListRow, MenuPrice } from '../../services/api/recipes';
import { EM, SANS } from '../cellar/next/cellar-format';
import '../cellar/next/cellar-next.css';
import './dishes.css';

type Say = (n: number | null | undefined) => string;

/** Said under a cost some of whose lines are priced from part of the stock only. */
const PARTLY_INVOICED = 'partly invoiced';

/** Said once above the list when its costs could not be read; the names stay. */
export const DISH_COSTS_UNREAD = 'The dishes’ costs could not be read just now, so none is shown.';

/** Said once above the list, to every role, when the figures that carry the allergens could not be read. */
export const DISH_ALLERGENS_UNREAD = 'The dishes’ allergens could not be read just now, so none is shown.';

/** Where the figures stand: being read, read, or not readable just now. */
export type FiguresState = 'reading' | 'read' | 'unread';

function cells(d: DishListRow, f: DishFigureRow | undefined, state: FiguresState, say: Say, sayPct: SayPercent, tax: ListTax) {
  const dim = <span className="cl-dim">{EM}</span>;
  const price = d.price != null ? say(d.price) : 'No price';
  // While the figures are read the cell says so; "—" is a dish with no recipe.
  if (state === 'reading') {
    const reading = (cell: 'cost' | 'share') => (
      <span className="cl-dim" title="Reading the costs" data-testid={`dish-${cell}-reading-${d.id}`}>
        …
      </span>
    );
    return { price, cost: reading('cost'), share: reading('share') };
  }
  if (state === 'unread' || !f || !f.hasRecipe) return { price, cost: dim, share: dim };
  const share = pourCostShare(f.cost, d.price, tax);
  const per = f.cost?.complete ? f.cost.perServe : null;
  // `partial` counts priced lines whose invoice cost covers only part of the
  // stock (bought another way, invoiced at 0, or not yet verified).
  const part = f.cost?.partial ?? 0;
  return {
    price,
    cost:
      per == null ? (
        <>
          Not known
          <CostWaits id={d.id} cost={f.cost} />
        </>
      ) : part > 0 ? (
        <>
          {say(per)}
          <span className="cl-dim" style={{ display: 'block' }} data-testid={`dish-partly-${d.id}`}>
            {PARTLY_INVOICED}
          </span>
        </>
      ) : (
        say(per)
      ),
    share: 'pct' in share ? <ShareFigure text={sayPct(share.pct)} tax={tax} /> : 'Not known',
  };
}

function SectionList({ id, sections }: { id: string; sections: string[] }) {
  return (
    <datalist id={id}>
      {sections.map((s) => (
        <option key={s} value={s} />
      ))}
    </datalist>
  );
}

/**
 * The row an opened dish's sheet sits in. It draws closed, then (after a forced style flush, so
 * the change is seen as one) opens with the cocktail leaf's own settle (`.cl-stand`: the room is
 * taken at once and the content settles 8 px into place, 320 ms, the house curve; none under reduced motion). `tr > td[colspan] > div` so
 * the table stays valid. Switching from one open dish to another does not settle again, as the
 * cocktail leaf does not; closing removes the row at once, as the cocktail leaf's content goes
 * at once (the empty track under it has nothing to show).
 */
function DishLeafRow({ id, cols, settle, children }: { id: string; cols: number; settle: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(!settle);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (open) return;
    ref.current?.getBoundingClientRect();
    setOpen(true);
  }, [open]);
  return (
    <tr data-testid={`dish-leaf-${id}`}>
      <td colSpan={cols} className="ds-leaf-cell">
        <div ref={ref} className="cl-stand" data-open={open ? 'true' : 'false'}>
          <div className="ds-leaf">{children}</div>
        </div>
      </td>
    </tr>
  );
}

function AddDish({ onAdded, sections, main }: { onAdded: (id: string) => void; sections: string[]; main: boolean }) {
  const create = useCreateDish();
  const [name, setName] = useState('');
  const [section, setSection] = useState('');
  const [price, setPrice] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  // Each field names itself by `for`/`id`, not only by sitting inside its label:
  // some readers and voice-control tools name a wrapped input as a bare "textbox".
  const id = useId();
  const read = readPrice(price);
  const priceNum = read.price ?? undefined;
  const priceBad = read.bad;
  const blocked = name.trim() === '' || priceBad;

  const act = useAct(async () => {
    setSaid(null);
    setAdded(null);
    try {
      const made = await create.mutateAsync({
        name: name.trim(),
        ...(section.trim() ? { section: section.trim() } : {}),
        ...(priceNum !== undefined ? { price: priceNum } : {}),
      });
      setName('');
      setSection('');
      setPrice('');
      setAdded(name.trim());
      onAdded(made.id);
    } catch (e) {
      setSaid(`Nothing was written: ${reason(e)}`);
      throw e;
    }
  });

  return (
    <form
      className="ds-form"
      data-testid="dish-add"
      aria-label="Add a dish"
      onSubmit={(e) => {
        e.preventDefault();
        if (!blocked) void act.go();
      }}
    >
      <label htmlFor={`${id}-name`}>
        Dish name
        <input id={`${id}-name`} className="cl-field cl-focus" aria-required="true" value={name} maxLength={200} onChange={(e) => { setName(e.target.value); setSaid(null); }} />
      </label>
      <label htmlFor={`${id}-section`}>
        Section
        <input id={`${id}-section`} className="cl-field cl-focus" list={sections.length ? `${id}-sections` : undefined} value={section} maxLength={100} onChange={(e) => { setSection(e.target.value); setSaid(null); }} />
        {sections.length ? <SectionList id={`${id}-sections`} sections={sections} /> : null}
      </label>
      <label htmlFor={`${id}-price`}>
        Price
        <input
          id={`${id}-price`}
          className="cl-field cl-focus cl-num"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={price}
          aria-invalid={priceBad}
          aria-describedby={priceBad ? `${id}-price-said` : undefined}
          onChange={(e) => { setPrice(e.target.value); setSaid(null); }}
        />
      </label>
      {priceBad ? (
        <p id={`${id}-price-said`} className="cl-note ds-form__wide">
          {PRICE_UNREAD}
        </p>
      ) : null}
      <ActButton type="submit" tone="none" className="cl-btn cl-focus" data-main={main} state={act.state} busyLabel="Adding…" doneLabel="Added" disabled={blocked && (act.state === 'idle' || act.state === 'failed')}>
        Add dish
      </ActButton>
      {said ? (
        <p className="cl-note ds-form__wide" role="alert">
          {said}
        </p>
      ) : added && name === '' ? (
        <p className="cl-note ds-form__wide" role="status">
          {added} is on your list, open below. Add its recipe there.
        </p>
      ) : null}
    </form>
  );
}

/**
 * The open dish's own name, section and price, and taking it off the list.
 * Mounted with `key={dish.id}`, so one dish's draft never saves into another.
 */
function DishDetails({
  dish,
  onRemoved,
  sections,
  menu,
  say,
}: {
  dish: DishListRow;
  onRemoved: () => void;
  sections: string[];
  /** What the current menu says for this dish, while a menu is current and read. */
  menu?: MenuPrice;
  say?: ((n: number | null | undefined) => string) | null;
}) {
  const update = useUpdateDish(dish.id);
  const remove = useRemoveDish(dish.id);
  const [name, setName] = useState(dish.name);
  const [section, setSection] = useState(dish.section ?? '');
  const [price, setPrice] = useState(priceText(dish.price));
  const [said, setSaid] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const id = useId();

  const read = readPrice(price);
  const change: { name?: string; section?: string | null; price?: number | null } = {};
  const nameT = name.trim().replace(/\s+/g, ' ');
  if (nameT !== dish.name) change.name = nameT;
  const sectionT = section.trim() || null;
  if (sectionT !== (dish.section ?? null)) change.section = sectionT;
  if (!read.bad && read.price !== dish.price) change.price = read.price;
  const changed = Object.keys(change).length > 0;
  const blocked = nameT === '' || read.bad || !changed;

  const save = useAct(async () => {
    setSaid(null);
    try {
      await update.mutateAsync(change);
      setSaid('Saved.');
    } catch (e) {
      setSaid(`Nothing was changed: ${reason(e)}`);
      throw e;
    }
  });
  const takeOff = useAct(async () => {
    setSaid(null);
    try {
      await remove.mutateAsync();
      onRemoved();
    } catch (e) {
      setSaid(`It is still on your list: ${reason(e)}`);
      throw e;
    }
  });

  return (
    <form
      className="ds-form ds-details"
      data-testid={`dish-details-${dish.id}`}
      aria-label={`Change ${dish.name}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!blocked) void save.go();
      }}
    >
      <label htmlFor={`${id}-name`}>
        Dish name
        <input id={`${id}-name`} className="cl-field cl-focus" aria-required="true" value={name} maxLength={200} onChange={(e) => { setName(e.target.value); setSaid(null); }} />
      </label>
      <label htmlFor={`${id}-section`}>
        Section
        <input id={`${id}-section`} className="cl-field cl-focus" list={sections.length ? `${id}-sections` : undefined} value={section} maxLength={100} onChange={(e) => { setSection(e.target.value); setSaid(null); }} />
        {sections.length ? <SectionList id={`${id}-sections`} sections={sections} /> : null}
      </label>
      <label htmlFor={`${id}-price`}>
        Price
        <input
          id={`${id}-price`}
          className="cl-field cl-focus cl-num"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={price}
          aria-invalid={read.bad}
          onChange={(e) => { setPrice(e.target.value); setSaid(null); }}
        />
      </label>
      <ActButton type="submit" tone="none" className="cl-btn cl-focus" state={save.state} busyLabel="Saving…" doneLabel="Saved" disabled={blocked && (save.state === 'idle' || save.state === 'failed')}>
        Save changes
      </ActButton>
      {read.bad ? (
        <p className="cl-note ds-form__wide">{PRICE_UNREAD}</p>
      ) : price.trim() === '' && dish.price != null ? (
        <p className="cl-note ds-form__wide">A blank price saves the dish with no price.</p>
      ) : null}
      {menu && say ? (
        <div className="ds-form__wide">
          <UseMenuPrice
            name={dish.name}
            own={dish.price}
            menu={menu}
            say={say}
            share="food cost"
            onUse={async (p) => {
              await update.mutateAsync({ price: p });
              // The box shows the price now kept, so Save has nothing left to send.
              setPrice(priceText(p));
            }}
          />
        </div>
      ) : null}
      {said ? (
        <p className="cl-note ds-form__wide" role={said === 'Saved.' ? 'status' : 'alert'}>
          {said}
        </p>
      ) : null}
      <div className="ds-form__wide" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {asking ? (
          <>
            <span className="cl-said">Take {dish.name} off your list? Its recipe history is kept.</span>
            <ActButton tone="none" className="cl-btn cl-focus" state={takeOff.state} busyLabel="Taking off…" doneLabel="Off" onClick={() => void takeOff.go()}>
              Yes, take it off
            </ActButton>
            <button type="button" className="cl-btn cl-focus" onClick={() => setAsking(false)}>
              Keep it
            </button>
          </>
        ) : (
          <button type="button" className="cl-btn cl-focus" onClick={() => setAsking(true)}>
            Take off the list
          </button>
        )}
      </div>
    </form>
  );
}

/**
 * The dishes the current menu no longer prints are counted, shown, and
 * taken off the list together after one confirm (g2 menu gap). A re-uploaded
 * menu left every dish it dropped live on the list with nothing saying so.
 *
 * One line says how many; the sheet lists each by name, and one button takes
 * them all off. Nothing is written before that button; the gateway reads the
 * menu again and names every dish it leaves, which is said here in words. A
 * failed take-off says nothing came off. A dish taken off keeps its recipe's
 * saved versions.
 */
export interface OffMenu {
  id: string;
  name: string;
  section: string | null;
}

const dishCount = (n: number) => `${n} ${n === 1 ? 'dish' : 'dishes'}`;

function TakeOffMenu({
  items,
  showing,
  onShowing,
  onTakeOff,
}: {
  items: OffMenu[];
  showing: boolean;
  onShowing: (v: boolean) => void;
  onTakeOff: (ids: string[]) => Promise<TakeOffMenuAnswer>;
}) {
  const [said, setSaid] = useState<{ ok: boolean; text: string; left: string[] } | null>(null);

  const act = useAct(async () => {
    setSaid(null);
    try {
      const out = await onTakeOff(items.map((i) => i.id));
      onShowing(false);
      setSaid({
        ok: true,
        text: out.removed.length > 0 ? `${dishCount(out.removed.length)} ${out.removed.length === 1 ? 'is' : 'are'} off your list.` : 'No dish was taken off.',
        left: out.skipped.map((s) => `${s.name} was left on the list: ${s.why}`),
      });
      return out.removed.length > 0;
    } catch (e) {
      setSaid({ ok: false, text: `Nothing was taken off: ${reason(e)}`, left: [] });
      throw e;
    }
  });
  const busy = act.state === 'busy';

  const result = said ? (
    <div data-testid="take-off-menu-said" role={said.ok ? 'status' : 'alert'} style={{ marginTop: 8 }}>
      <p className="cl-said">{said.text}</p>
      {said.left.map((l) => (
        <p key={l} className="cl-note">{l}</p>
      ))}
    </div>
  ) : null;

  if (items.length === 0) return result;

  return (
    <div className="ds-ask" data-testid="take-off-menu">
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className="cl-said">
          {dishCount(items.length)} {items.length === 1 ? 'is' : 'are'} not on the current menu.
        </span>
        <button type="button" className="cl-btn cl-focus" aria-pressed={showing} onClick={() => onShowing(!showing)}>
          {showing ? 'Show all dishes' : 'Show them'}
        </button>
      </div>
      {showing ? (
        <div role="group" aria-label="Dishes the current menu does not print" data-testid="take-off-menu-sheet" style={{ display: 'grid', gap: 8 }}>
          <div style={{ overflowX: 'auto' }}>
            <table className="cl-table">
              <thead>
                <tr>
                  <th scope="col">Dish</th>
                  <th scope="col">Section</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id} data-testid={`take-off-menu-row-${i.id}`}>
                    <td>{i.name}</td>
                    <td>{i.section ?? 'No section'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="cl-note">
            The current menu has no line of these names. Nothing comes off until you take them off. A dish taken off keeps its recipe’s saved versions. If a dish is on the menu under another name, keep it and rename it.
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <ActButton tone="none" className="cl-btn cl-focus" state={act.state} busyLabel="Taking off…" doneLabel="Off" onClick={() => void act.go()}>
              {`Take ${items.length === 1 ? 'it' : 'them'} off the list`}
            </ActButton>
            <button type="button" className="cl-btn cl-focus" disabled={busy} onClick={() => onShowing(false)}>
              Keep them
            </button>
          </div>
        </div>
      ) : null}
      {result}
    </div>
  );
}


export default function DishesPage() {
  const dishes = useDishes();
  const figures = useDishFigures();
  const canEdit = useCanEditRecipe();
  const sayMoney = useHouseMoney();
  const sayPct = useHousePercent();
  const tax = useListTax();
  const say = canEdit ? sayMoney : null;
  const menu = useMenuPrices('dish', canEdit);
  const showMenu = Boolean(say && menu.byId && (menu.currentMenus ?? 0) > 0);
  const [params, setParams] = useSearchParams();
  const asked = params.get('open');
  // The dish a link named when the page opened (the inventory drawer's "used in"
  // lines): its sheet holds room while its recipe is read. A dish opened by a
  // click holds none, the person's own act is not a layout shift.
  const [fromLink] = useState(asked);
  const [allergen, setAllergen] = useState('');
  const [query, setQuery] = useState('');
  const all = dishes.data ?? [];
  const sections = sectionsOf(all);
  const [onlyBare, setOnlyBare] = useState(false);
  const [onlyDiffering, setOnlyDiffering] = useState(false);
  const take = useTakeMenuPrices();
  const takeOff = useTakeOffMenu();
  const [onlyOff, setOnlyOff] = useState(false);
  const fig = (id: string) => figures.byId?.get(id);
  const phone = useIsPhone();
  const figState: FiguresState = figures.loading ? 'reading' : !figures.byId || figures.costsUnread ? 'unread' : 'read';
  const searched = all.filter((d) => dishMatches(d, query));
  const byAllergen = searched.filter((d) => keptFor(fig(d.id)?.allergens, allergen));
  // Which dishes have no recipe is known only once the figures are read.
  const bareIds = figures.byId ? all.filter((d) => !fig(d.id)?.hasRecipe).map((d) => d.id) : [];
  // The dishes the menu prices apart from the list: one line, one price, and it differs.
  const takeable: Takeable[] = [];
  if (showMenu && say) {
    for (const d of all) {
      const offer = menuPriceOffer(menu.byId?.get(d.id), d.price);
      if (offer.length !== 1) continue;
      const cost = fig(d.id)?.cost ?? null;
      const shareText = (price: number | null) => {
        const sh = pourCostShare(cost, price, tax);
        return 'pct' in sh ? sayPct(sh.pct) : figState === 'reading' ? 'being read' : 'not known';
      };
      takeable.push({ id: d.id, name: d.name, from: d.price, to: offer[0], shareNow: shareText(d.price), shareMenu: shareText(offer[0]) });
    }
  }
  // The dishes the current menu prints no line of (g2 menu gap): only when the menu was read and one is current.
  const offMenu: OffMenu[] = showMenu ? all.filter((d) => menu.byId?.get(d.id)?.found === 'none').map((d) => ({ id: d.id, name: d.name, section: d.section })) : [];
  const offIds = new Set(offMenu.map((o) => o.id));
  const takeIds = new Set(takeable.map((t) => t.id));
  const filtered = canEdit && onlyBare ? byAllergen.filter((d) => bareIds.includes(d.id)) : byAllergen;
  const byDiffering = onlyDiffering && takeable.length > 0 ? filtered.filter((d) => takeIds.has(d.id)) : filtered;
  const rows = onlyOff && offMenu.length > 0 ? byDiffering.filter((d) => offIds.has(d.id)) : byDiffering;
  const body = useOneMoved<HTMLTableSectionElement>(rows.map((d) => d.id));
  const openId = rows.some((d) => d.id === asked) ? asked : null;
  // Whether a dish was open on the render before this one: a dish opened from none settles open;
  // one opened while another was open takes its place with no second settle (the cocktail leaf's way).
  // The dish a link named when the page opened draws open at once: its growth is not the person's act,
  // so a tween would count as layout shift (Caesar at 1440: 0.0588 tweened, 0.0349 at once).
  const lastOpen = useRef<string | null>(null);
  const wasOpen = lastOpen.current !== null;
  useEffect(() => {
    lastOpen.current = openId;
  });
  // A link (the inventory drawer's "used in" lines) to a dish that opens nothing
  // says why, as /cocktails does: it is not on the list, or the search or a check hides it.
  const linkNote =
    asked && dishes.data
      ? !all.some((d) => d.id === asked)
        ? 'missing'
        : openId === null
          ? 'hidden'
          : null
      : null;

  const open = (id: string | null) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (id) next.set('open', id);
        else next.delete('open');
        return next;
      },
      { replace: true },
    );
  const toggle = (id: string) => open(id === openId ? null : id);
  const cols = (say ? 6 : 3) + (showMenu ? 1 : 0);

  const { activeRestaurantId: rid } = useAuth();
  const qc = useQueryClient();
  const offer = useMenuDishesOffer(canEdit);
  const toAdd = offer.data?.dishes?.length ?? 0;
  const [menuOpen, setMenuOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const empty = Boolean(dishes.data) && all.length === 0;
  // The prices were asked for and have not answered yet; answered without its lists is unread, not reading.
  const pricesReading = !menu.byId && !menu.error && qc.getQueryState(menuPricesKey(rid, 'dish'))?.status !== 'success';
  // Every dish is in one of these, or the menu's price is its own: "in step" is what is left when none has any.
  const apart = { several: 0, both: 0, noPrice: 0, unread: 0 };
  if (showMenu) {
    for (const d of all) {
      const m = menu.byId?.get(d.id);
      if (m?.found === 'none' || (m?.found === 'one' && m.agrees === true) || takeIds.has(d.id)) continue;
      if (m?.found === 'several') apart.several += 1;
      else if (m?.found === 'one' && m.prices.length > 1) apart.both += 1;
      else if (m?.found === 'one' && m.prices.length === 0) apart.noPrice += 1;
      else apart.unread += 1;
    }
  }
  const menuSays = [
    toAdd > 0 ? `${toAdd} to add` : null,
    takeable.length > 0 ? `${takeable.length} ${takeable.length === 1 ? 'price differs' : 'prices differ'}` : null,
    apart.both > 0 ? `${apart.both} ${apart.both === 1 ? 'differs' : 'differ'} from both menu prices` : null,
    apart.several > 0 ? `${apart.several} with more than one price` : null,
    apart.noPrice > 0 ? `${apart.noPrice} with no menu price` : null,
    offMenu.length > 0 ? `${offMenu.length} not on it` : null,
    apart.unread > 0 ? `${apart.unread} not compared` : null,
    offer.isError || menu.currentMenus === null ? 'part of it could not be read' : null,
  ].filter(Boolean);
  const menuLine =
    offer.isPending || pricesReading
      ? 'reading…'
      : menuSays.length > 0
        ? menuSays.join(', ')
        : !showMenu
          ? 'none is current yet'
          : 'in step with this list';
  useEffect(() => {
    if (empty) setMenuOpen(true);
  }, [empty]);
  // The list is narrowed from inside the fold, so the fold stays open while it is.
  const menuShown = menuOpen || (onlyDiffering && takeable.length > 0) || (onlyOff && offMenu.length > 0);
  const filtersOn = (allergen ? 1 : 0) + (canEdit && onlyBare ? 1 : 0);

  const status = dishes.loading ? (
    <span role="status">Reading the dishes…</span>
  ) : !dishes.data ? (
    'Not read just now'
  ) : empty ? (
    'None on the list'
  ) : (
    [dishCount(all.length), canEdit && figState === 'read' && bareIds.length > 0 ? `${bareIds.length} without a recipe` : null].filter(Boolean).join(' · ')
  );

  return (
    <div className="mudavym min-h-full cl-touch" style={{ background: 'var(--paper-0)', color: 'var(--ink-1)', fontFamily: SANS }}>
      <div className="ds-page" data-testid="dishes-page">
        <PageHead
          title="Dishes"
          status={status}
          // Every role: the house's allergens on one printable sheet, dishes and drinks (r112 inventory-g5).
          more={<AllergenChartButton />}
          action={
            canEdit && !empty ? (
              <button type="button" className="cl-btn cl-focus" data-main={dishes.loading || Boolean(dishes.data)} aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
                {adding ? 'Close the form' : 'Add a dish'}
              </button>
            ) : null
          }
        />

        {empty ? (
          <div className="ds-empty">
            <h2 data-testid="dishes-empty">No dishes yet.</h2>
            <p>{canEdit ? 'Bring them in from your menu, or type the first one here.' : 'An owner or manager adds them.'}</p>
            {canEdit && offer.data?.currentMenus === 0 ? (
              <Link to="/menu" className="cl-btn cl-focus" data-main="true">
                Open your menu
              </Link>
            ) : null}
          </div>
        ) : null}

        {/* One place, empty list or not, so what an add said is still there when the list fills. */}
        {canEdit && dishes.data ? (
          <section className={empty ? 'ds-first' : 'ds-fold'} data-testid="dishes-menu">
            {empty ? null : <button type="button" className="ds-fold__head cl-focus" aria-expanded={menuShown} onClick={() => { setMenuOpen(!menuShown); if (menuShown) { setOnlyDiffering(false); setOnlyOff(false); } }}>
              <span>Your menu: {menuLine}</span>
              <span className="ds-turn" data-open={menuShown} aria-hidden="true" />
            </button>}
            <Collapse open={menuShown || empty}>
              <div className="ds-fold__body">
                <MenuDishesOffer offer={offer} linked={empty} />
                {say && menu.error ? (
                  <p className="cl-said" role="status" data-testid="dishes-menu-unread">
                    {MENU_PRICES_UNREAD}
                  </p>
                ) : null}
                {say && showMenu ? (
                  <TakeMenuPrices
                    items={takeable}
                    say={say}
                    showing={onlyDiffering && takeable.length > 0}
                    onShowing={setOnlyDiffering}
                    onUse={(ids) => take.mutateAsync(ids)}
                  />
                ) : null}
                {say && showMenu ? (
                  <TakeOffMenu
                    items={offMenu}
                    showing={onlyOff && offMenu.length > 0}
                    onShowing={setOnlyOff}
                    onTakeOff={(ids) => takeOff.mutateAsync(ids)}
                  />
                ) : null}
              </div>
            </Collapse>
          </section>
        ) : null}

        {canEdit ? (
          <Collapse open={adding || empty}>
            <div className="ds-add">
              <AddDish onAdded={open} sections={sections} main={!empty} />
            </div>
          </Collapse>
        ) : null}


        {linkNote === 'missing' ? (
          <p className="cl-said" role="status" style={{ marginTop: 16 }} data-testid="dishes-link-missing">
            The dish that link names is not on this house’s list. It may have been taken off it.
          </p>
        ) : null}
        {linkNote === 'hidden' ? (
          <p className="cl-said" role="status" style={{ marginTop: 16 }} data-testid="dishes-link-hidden">
            The dish that link names is on your list, but the search or a check above hides it.
          </p>
        ) : null}

        {dishes.loading ? (
          <div className="ds-list" style={{ marginTop: 24 }} data-testid="dishes-held">
            <Arriving ready={false} label="Reading the list" shape={<SkeletonRows rows={8} rowHeight={64} />}>
              {null}
            </Arriving>
          </div>
        ) : empty ? null : !dishes.data ? (
          <div className="ds-ask" style={{ marginTop: 24, gap: 16 }} data-testid="dishes-unread">
            <p className="cl-said" role="alert">
              The dishes could not be read ({dishes.error ?? 'no reason given'}). They are unread, not absent.
            </p>
            <button type="button" className="cl-btn cl-focus" data-main="true" onClick={() => void dishes.refetch()}>
              Read again
            </button>
          </div>
        ) : (
          <>
          <div className="ds-tools">
            <label htmlFor="dishes-search" className="cl-sr">Search this house’s dishes</label>
            <input
              id="dishes-search"
              className="cl-field cl-focus"
              type="search"
              placeholder="Search dish or section"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button type="button" className="cl-btn cl-focus" data-on={filtersOn > 0} aria-expanded={filtersOpen} onClick={() => setFiltersOpen((v) => !v)}>
              {filtersOn > 0 ? `Filters, ${filtersOn} on` : 'Filters'}
              <span className="ds-turn" data-open={filtersOpen} aria-hidden="true" />
            </button>
          </div>
          <Collapse open={filtersOpen}>
            <div data-testid="dishes-filters">
              {canEdit && figState === 'read' && bareIds.length > 0 ? (
                <NoRecipeYet bare={bareIds.length} of={all.length} noun="dishes" only={onlyBare} onOnly={setOnlyBare} />
              ) : canEdit ? (
                // One line of room, held while the figures are read and kept after, so an open panel never jumps.
                <p
                  className="cl-said"
                  style={{ marginTop: 12, minHeight: '1lh' }}
                  aria-hidden={figState === 'read' ? undefined : 'true'}
                  data-testid={figState === 'read' ? 'every-dish-has-recipe' : 'no-recipe-yet-room'}
                >
                  {figState === 'read' ? 'Every dish has a recipe.' : null}
                </p>
              ) : null}
              <AllergenCheck value={allergen} onChange={setAllergen} hidden={searched.length - byAllergen.length} noun="dishes" />
            </div>
          </Collapse>
          {say && (figures.error || figures.costsUnread) ? (
            <p className="cl-said" role="status" style={{ marginTop: 16 }} data-testid="dishes-costs-unread">
              {DISH_COSTS_UNREAD}
            </p>
          ) : null}
          {figures.error ? (
            <p className="cl-said" role="status" style={{ marginTop: 16 }} data-testid="dishes-allergens-unread">
              {DISH_ALLERGENS_UNREAD}
            </p>
          ) : null}
          {query.trim() && searched.length === 0 ? (
            <p className="cl-said" role="status" style={{ marginTop: 16 }} data-testid="dishes-search-none">
              No dish matches “{query.trim()}”. {all.length} {all.length === 1 ? 'dish is' : 'dishes are'} on your list.
            </p>
          ) : null}
          <div className="ds-list">
            <table className="cl-table ds-table">
              <thead>
                <tr>
                  <th scope="col">Dish</th>
                  <th scope="col">Section</th>
                  {say ? <th scope="col" className="ds-num">Price</th> : null}
                  {showMenu ? <th scope="col" className="ds-num">Menu</th> : null}
                  {say ? <th scope="col" className="ds-num">Cost per plate</th> : null}
                  {say ? <th scope="col" className="ds-num">Food cost</th> : null}
                  <th scope="col">Allergens</th>
                </tr>
              </thead>
              <tbody ref={body}>
                {rows.map((d) => {
                  const f = fig(d.id);
                  const c = say ? cells(d, f, figState, say, sayPct, tax) : null;
                  return [
                    <tr
                      key={d.id}
                      data-key={d.id}
                      data-row
                      data-testid={`dish-row-${d.id}`}
                      data-selected={d.id === openId}
                      aria-expanded={d.id === openId}
                      tabIndex={0}
                      onClick={() => toggle(d.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          toggle(d.id);
                        }
                      }}
                    >
                      <td>
                        <span className="ds-name">{d.name}</span>
                        {/* The line's room is held on every row, said or not: the figures land
                            after the names, and a row that grew by this line then moved every
                            row under it (r97 register CLS). */}
                        <span className="cl-dim" data-testid="dish-sub" style={{ display: 'block', minHeight: '1lh' }}>
                          {figures.byId && !f?.hasRecipe ? 'No recipe yet' : null}
                        </span>
                      </td>
                      <td className="ds-section">{d.section ?? <span className="cl-dim">{EM}</span>}</td>
                      {c ? <td className="ds-num">{c.price}</td> : null}
                      {showMenu && say ? (
                        <td className="ds-num ds-menu" data-label="menu" data-testid={`dish-menu-${d.id}`}>
                          <MenuPriceCell id={d.id} menu={menu.byId?.get(d.id)} say={say} />
                        </td>
                      ) : null}
                      {c ? <td className="ds-num" data-label="costs">{c.cost}</td> : null}
                      {c ? <td className="ds-num ds-share">{c.share}</td> : null}
                      <AllergenCell
                        id={d.id}
                        a={f?.allergens}
                        line={!phone || d.id === openId ? undefined : figures.byId ? allergenLine(f?.allergens) : figures.loading ? '' : 'Allergens could not be read'}
                      />
                    </tr>,
                    d.id === openId ? (
                      <DishLeafRow key={`${d.id}-leaf`} id={d.id} cols={cols} settle={!wasOpen && d.id !== fromLink}>
                          {canEdit ? (
                            <DishDetails
                              key={d.id}
                              dish={d}
                              onRemoved={() => open(null)}
                              sections={sections}
                              menu={showMenu ? menu.byId?.get(d.id) : undefined}
                              say={say}
                            />
                          ) : null}
                          <RecipeSheet dishId={d.id} holdRoom={d.id === fromLink} />
                      </DishLeafRow>
                    ) : null,
                  ];
                })}
              </tbody>
            </table>
          </div>
          {canEdit ? <ShareBasisCaption tax={tax} /> : null}
          <div style={{ marginTop: 24 }}>
            <Why>
              <p>Each dish has a recipe, costed from your shelf the way a drink is.</p>
            </Why>
          </div>
          </>
        )}
      </div>
    </div>
  );
}
