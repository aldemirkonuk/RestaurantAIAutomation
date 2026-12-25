/**
 * Cocktails — the one register of this cellar a house can actually write.
 *
 * WHY THIS ONE AND NOT THE OTHERS. `public.cocktails` carries a `restaurant_id`
 * (20260817090000_cocktails.sql:28). `public.beverages` does not
 * (20260817070000_beverages_table.sql:217). So a house can own a cocktail and
 * cannot own a catalogue row, and this is the only register with an add button
 * — everywhere else the absence of one is the honest answer rather than an
 * oversight.
 *
 * THE RECIPE. A drink's recipe is its own sheet (`recipe/RecipeSheet.tsx`,
 * ADR 0360): each ingredient linked to something on the house's shelf, a cost
 * a serve at today's prices, and every save a new version. It replaced a text
 * box whose lines a regex split into words that linked to nothing and cost
 * nothing.
 *
 * TWO BOOKS, NOT ONE. The house's cocktail list is `public.cocktails`. What the
 * house's OTHER books say about cocktails — menu lines, till lines — is the
 * ledger, and it is shown apart rather than merged. The menu reaches the list
 * in two ways, both matched by name on the server: the Menu column gives a
 * listed drink its menu price, and MenuDrinksOffer puts a menu cocktail not
 * listed yet onto the list (r36 recipes audit, gap 3).
 *
 * NO SEAL HERE. The house ceremony is rationed to one act on this page: the
 * hold that sends a real purchase order to a vendor. Retiring a cocktail is
 * deliberate and reversible-by-re-adding, so it gets the same die pressed dry —
 * a two-step confirm, no wax (MOTIONS.md, "Deliberate non-motions").
 */

import { ActButton } from '@/components/mudavym';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useSortFlip } from './useSortFlip';
import { foldDishText } from '../../dishes/fold';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, Copy, GlassWater, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { PageHead } from '@/components/mudavym/PageHead';
import { Why } from '@/components/mudavym/Why';
import { lazyWithRefresh } from '../../../lib/lazyWithRefresh';
import { LoadBoundary } from '../../inventory/next/LazyPanels';
import {
  BOOK_LABEL,
  BOOK_ORDER,
  EM,
  count,
  shortDate,
  type HouseBookId,
} from './cellar-format';
import Sift from './Sift';
import RecipeSheet from './recipe/RecipeSheet';
import RecipeBook from './recipe/RecipeBook';
import LearnSpecs from './recipe/LearnSpecs';
import PlanPrep from './recipe/PlanPrep';
import SpendByGood from './recipe/SpendByGood';
import { COPY_CANNOT_CARRY, COPY_RECIPE_FAILED, copyFields, copyRefused, copySaid, type CopySource } from './recipe/copyDrink';
import MenuDrinksOffer from './MenuDrinksOffer';
import MenuClassCard from './recipe/MenuClassCard';
import LooseLines from './recipe/LooseLines';
import ListKpiCards from './recipe/ListKpiCards';
import PouredVsCounted from './recipe/PouredVsCounted';
import SwapGood from './recipe/SwapGood';
import { goneIn, sayGone } from './recipe/goneGoods';
import ImportBinder from './recipe/ImportBinder';
import { readingRowCount } from './readingRows';
import { PRICE_UNREAD, priceText, readPrice } from './recipe/price-text';
import { ShareBasisCaption, ShareFigure, marginPerServe, pourCostShare } from './recipe/DrinkCards';
import { ExportMenu } from '../../../components/ui/ExportMenu';
import { exportTable, type TableExportFormat } from '../../../lib/tableExport';
import { FIRST_DIR, drinkNumbers, exportColumns, sortDrinks, type SortDir, type SortKey } from './registerFigures';
import { useListTax } from './recipe/useListTax';
import type { ListTax } from './recipe/listTax';
import { useCanEditRecipe, useDrinkFigures, useHouseMoney, useMenuPrices } from './recipe/useRecipe';
import { AllergenCell, AllergenCheck, keptFor } from './recipe/ListAllergens';
import AllergenChartButton from './recipe/AllergenChart';
import { CostWaits, NoCostYet, NoPriceYet, NoRecipeYet, costNotKnown } from './recipe/ListCostWaits';
import { LIST_PRICE_PER_SERVE, NOT_COUNTED_LIST, costedWithoutPrice, earnedFor, leftOutReason, soldBySeveral, type Earned, type LeftOutReason } from './recipe/listKpi';
import { useListSold } from './recipe/listSold';
import { useSayServes } from './recipe/DrinkSold';
import { MENU_PRICES_UNREAD, MenuPriceCell } from './recipe/MenuPriceCell';
import UseMenuPrice from './recipe/UseMenuPrice';
import { useHousePercent, type SayPercent } from './recipe/useHousePercent';
import type { DrinkFigureRow, MenuPrice } from '../../../services/api/recipes';
import { SHEET_HOLD_ROOM } from './recipe/holdRoom';
import {
  useCocktailManages,
  useCocktailRegister,
  useCocktailWrites,
  type CocktailInput,
  type RegisterVM,
} from './useCellarNextData';
import { failureWords } from '../../../lib/unreachable';

// "At the bar" (r114 drinks-g2): its code is fetched the first time it is pressed, not with the list.
const AtTheBar = lazyWithRefresh(() => import('./recipe/AtTheBar'));
export const BAR_LOAD_FAILED = 'The bar view could not be opened. Reload the page and try again.';
const LEFT_WORDS: Record<LeftOutReason, string> = { noCost: 'No cost', noPrice: 'No price', unread: 'Unread lines' };

interface Draft extends Omit<CocktailInput, 'price'> {
  name?: string;
  /**
   * The price box as typed. A number field read "12,50" as empty and saved the
   * drink unpriced without a word; the text is read by `readPrice` on save.
   */
  priceText?: string;
}

function Field({
  id, label, value, onChange, placeholder, type = 'text', inputMode, invalid, describedBy,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  inputMode?: 'decimal';
  invalid?: boolean;
  describedBy?: string;
}) {
  return (
    <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <label htmlFor={id} className="cl-dim" style={{ fontSize: 12, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
        {label}
      </label>
      <input
        id={id}
        className="cl-field cl-focus"
        type={type}
        inputMode={inputMode}
        autoComplete={inputMode ? 'off' : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </span>
  );
}

const menuDiffers = (m: MenuPrice | undefined) => m?.found === 'one' && m.agrees === false;
/** Figures a desk shows only when asked: they explain the price and the pour cost beside them. */
const QUIET_FIGURES: SortKey[] = ['cost', 'margin', 'earned'];

/** Said under a cost some of whose lines are priced from part of the stock only. */
const PARTLY_INVOICED = 'partly invoiced';

/** Said above the list when its costs could not be read. */
const DRINK_COSTS_UNREAD = 'The drinks’ costs could not be read just now, so none is shown.';

/** Said above the list, to every role, when the figures that carry the allergens could not be read. */
export const DRINK_ALLERGENS_UNREAD = 'The drinks’ allergens could not be read just now, so none is shown.';

/** Said under a drink's name when the search found it by a good: it pours it, or reaches it through a made line. */
export function sayPour(found: Array<{ name: string; via: string | null }>): string {
  const own = found.find((g) => !g.via);
  if (own) return `pours ${own.name}`;
  const g = found[0];
  return `pours ${g.name} through ${g.via}`;
}

/**
 * A drink's cost a serve and pour cost cells (r28 recipes audit, gap 9), as
 * the dish list writes a dish's: an incomplete cost is "Not known", never a
 * smaller figure; a cost priced from part of the stock says so under it.
 * Unread figures are said once above the list, and the cells stay blank.
 */
function drinkCells(
  id: string,
  price: number | null,
  f: DrinkFigureRow | undefined,
  read: boolean,
  say: (n: number | null | undefined) => string,
  sayPct: SayPercent,
  tax: ListTax,
) {
  const dim = <span className="cl-dim">{EM}</span>;
  if (!read || !f || !f.hasRecipe) return { cost: dim, share: dim, margin: dim };
  const per = f.cost?.complete ? f.cost.perServe : null;
  const part = f.cost?.partial ?? 0;
  const share = pourCostShare(f.cost, price, tax);
  const m = marginPerServe(f.cost, price, tax);
  return {
    cost:
      per == null ? (
        <>
          Not known
          <CostWaits id={id} cost={f.cost} />
        </>
      ) : part > 0 ? (
        <>
          {say(per)}
          <span className="cl-dim" style={{ display: 'block', fontSize: 12 }} data-testid={`drink-partly-${id}`}>
            {PARTLY_INVOICED}
          </span>
        </>
      ) : (
        say(per)
      ),
    share: 'pct' in share ? <ShareFigure text={sayPct(share.pct)} tax={tax} /> : 'Not known',
    margin: 'margin' in m ? (m.margin < 0 ? `\u2212${say(-m.margin)}` : say(m.margin)) : 'Not known',
  };
}

/** Room below an opened recipe's top edge for its heading and first line, in px. */
export const LEAF_HEAD_ROOM = 160;

/**
 * Scrolls an opened recipe to the top of the screen when its heading would
 * not be seen: above the screen, or below `innerHeight - LEAF_HEAD_ROOM`. A
 * recipe already in view does not move the page. Measured on its top edge,
 * not its height: it is still opening (0 tall) when this runs.
 */
export function bringIntoView(el: HTMLElement | null) {
  if (!el) return;
  const top = el.getBoundingClientRect().top;
  if (top >= 0 && top <= window.innerHeight - LEAF_HEAD_ROOM) return;
  const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView?.({ block: 'start', behavior: still ? 'auto' : 'smooth' });
}

/* ── the register ───────────────────────────────────────────────────────── */

export default function CocktailRegister({
  register,
  registerLoading,
}: {
  /** The ledger side: what this house's OTHER books say about cocktails. */
  register: RegisterVM | null;
  registerLoading: boolean;
}) {
  const { data, loading, error } = useCocktailRegister(true);
  const { create, amend, retire, copy } = useCocktailWrites();
  // Recording, amending and retiring a cocktail are an owner's or a manager's;
  // the gateway refuses them to staff with 403, so staff are not offered them.
  const manages = useCocktailManages();
  // The house's money, as the drink's own cards print it: the cellar's
  // `money()` wrote $ for every house, so a lira list read "$14.00" beside
  // cards that read "₺14.00" (r7 browser check, 2026-11-12).
  const money = useHouseMoney();
  // Cost and pour cost are the house's money: shown, and read, only for a
  // role that may change a recipe (the same rule as the dish list).
  const seesCost = useCanEditRecipe();
  // Read for every role: the figures carry each drink's allergens, which are
  // not money (the gateway sends staff no price and no cost).
  const figures = useDrinkFigures(true);
  // The current menu's price beside the drink's own (r28 recipes audit, gap 2).
  const menu = useMenuPrices('drink', seesCost);
  const showMenu = Boolean(seesCost && menu.byId && (menu.currentMenus ?? 0) > 0);
  const sayPct = useHousePercent();
  const tax = useListTax();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  // The drink the open form is a copy of: nothing is written until Save.
  const [copyOf, setCopyOf] = useState<CopySource | null>(null);
  // /cocktails?open=<id> opens that drink: the inventory drawer's "used in"
  // lines link here, so a good leads to the drink that uses it, and the drink
  // opens on its cards and its nutrition card.
  const [params, setParams] = useSearchParams();
  const openParam = params.get('open');
  const [openId, setOpenId] = useState<string | null>(openParam);
  // A second link followed while already on /cocktails changes only the search:
  // the page stays mounted, so the drink it names is opened here, not at mount alone.
  useEffect(() => {
    if (openParam) setOpenId(openParam);
  }, [openParam]);
  // Closing the linked drink, or opening another, takes `open` out of the
  // address. Left in, the address would name a drink that is not open, and the
  // same link followed again would change nothing and open nothing.
  const toggleOpen = (id: string) => {
    const next = openId === id ? null : id;
    setOpenId(next);
    if (openParam && next !== openParam) {
      setParams((prev) => {
        const kept = new URLSearchParams(prev);
        kept.delete('open');
        return kept;
      }, { replace: true });
    }
  };
  const leafRef = useRef<HTMLDivElement | null>(null);
  const findRef = useRef<HTMLDivElement | null>(null);
  const [confirmRetire, setConfirmRetire] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  // A line about the last save or refusal is about the form as it was; opening,
  // typing in or leaving the form again takes it away (as /dishes does).
  const changeDraft = (next: Draft | null) => {
    setSaid(null);
    setDraft(next);
  };
  const [query, setQuery] = useState('');
  const [allergen, setAllergen] = useState('');
  const [barOpen, setBarOpen] = useState(false);
  const barMounted = useRef(false);
  if (barOpen) barMounted.current = true;
  const [onlyBare, setOnlyBare] = useState(false);
  const [onlyUncosted, setOnlyUncosted] = useState(false);
  const [onlyNoPrice, setOnlyNoPrice] = useState(false);

  // A link to a drink this house's list does not hold is said, not ignored.
  const linkedRow = openParam ? (data?.rows ?? []).find((c) => c.id === openParam) ?? null : null;
  const linkedMissing = Boolean(openParam && data && !linkedRow);

  // Find by a good: "campari" also finds every drink that pours it, for any role (the goods carry no money).
  const folded = foldDishText(query.trim());
  const goodsOf = (id: string) => figures.byId?.get(id)?.goods ?? [];
  const matchedGoods = (id: string) => (folded ? goodsOf(id).filter((g) => foldDishText(g.name).includes(folded)) : []);
  const searched = (data?.rows ?? []).filter((c) => {
    if (!folded) return true;
    return foldDishText([c.name, c.display_name, c.menu_section, c.method, c.glass].filter(Boolean).join(' ')).includes(folded)
      || matchedGoods(c.id).length > 0;
  });
  // /cocktails?good=<inventoryId>: only the drinks that pour that good (the same count as the good's Used in).
  const goodParam = params.get('good');
  const goodsRead = Boolean(figures.byId) && !figures.goodsUnread;
  const pouring = goodParam && goodsRead ? (data?.rows ?? []).filter((c) => goodsOf(c.id).some((g) => g.inventoryId === goodParam)) : [];
  const goodName = goodParam ? ((data?.rows ?? []).flatMap((c) => goodsOf(c.id)).find((g) => g.inventoryId === goodParam)?.name ?? null) : null;
  const byGood = goodParam ? searched.filter((c) => pouring.some((p) => p.id === c.id)) : searched;
  // /cocktails?gone=1 (r112 drinks-g1), owners and managers: only the drinks that pour a good /inventory has archived or
  // deleted, on their own lines or through a made line. With none left the filter lets go, so the list never empties on it.
  const goneIds = goodsRead ? (data?.rows ?? []).filter((c) => goneIn(goodsOf(c.id)).length > 0).map((c) => c.id) : [];
  // Filters only on a read answer: while the goods are loading or could not be read the list shows every drink and says why.
  const goneAsked = manages && params.get('gone') === '1';
  const goneOn = goneAsked && goodsRead && goneIds.length > 0;
  const byGone = goneOn ? byGood.filter((c) => goneIds.includes(c.id)) : byGood;
  const byAllergen = byGone.filter((c) => keptFor(figures.byId?.get(c.id)?.allergens, allergen));
  // Which drinks have no recipe: known only once the figures are read.
  const bareIds = figures.byId ? (data?.rows ?? []).filter((c) => !figures.byId?.get(c.id)?.hasRecipe).map((c) => c.id) : [];
  // Drinks with a recipe whose cost is not known (a line has no price). Said only once the figures are read.
  const uncostedIds =
    figures.byId && !figures.costsUnread
      ? (data?.rows ?? []).filter((c) => {
          const f = figures.byId?.get(c.id);
          return Boolean(f?.hasRecipe) && costNotKnown(f?.cost);
        }).map((c) => c.id)
      : [];
  // A switch narrows the list only while what it narrows by is read: unread, the list stays whole and the switch says so.
  const listFiguresRead = Boolean(figures.byId);
  const costsRead = listFiguresRead && !figures.costsUnread;
  // Costed but no usable list price: said only once the costs are read.
  const unpricedIds = costsRead ? (data?.rows ?? []).filter((c) => costedWithoutPrice({ id: c.id, price: c.price ?? null }, figures.byId?.get(c.id), tax)).map((c) => c.id) : [];
  // /cocktails?left=1, owners and managers: only the drinks the pour-cost card leaves serves out of, each with its reason. Unread, the list stays whole.
  // The one till read behind that list and the Sold and Earned columns (r114 drinks g3); staff read Sold too.
  const sold = useListSold(true);
  const sayServes = useSayServes();
  const leftAsked = seesCost && params.get('left') === '1';
  const leftRead = costsRead && sold.status === 'read';
  const leftReasons = new Map<string, { why: LeftOutReason; serves: number }>();
  if (leftAsked && leftRead && figures.byId && sold.status === 'read') {
    for (const c of data?.rows ?? []) {
      const why = leftOutReason({ id: c.id, price: c.price ?? null }, figures.byId, sold.data.drinks, tax);
      if (why) leftReasons.set(c.id, { why, serves: sold.data.drinks[c.id].sold });
    }
  }
  const leftOn = leftAsked && leftRead;
  const byLeft = leftOn ? byAllergen.filter((c) => leftReasons.has(c.id)) : byAllergen;
  const rows = !seesCost
    ? byAllergen
    : onlyBare && listFiguresRead
      ? byLeft.filter((c) => bareIds.includes(c.id))
      : onlyUncosted && !onlyBare && costsRead
        ? byLeft.filter((c) => uncostedIds.includes(c.id))
        : onlyNoPrice && !onlyBare && !onlyUncosted && costsRead
          ? byLeft.filter((c) => unpricedIds.includes(c.id))
          : byLeft;
  const figuresRead = Boolean(figures.byId) && !figures.costsUnread;
  const soldOf = (cid: string) => (sold.status === 'read' ? sold.data.drinks[cid] : undefined);
  const earnedOf = (c: { id: string; price?: number | null }): Earned | null =>
    sold.status === 'read' && figuresRead ? earnedFor({ id: c.id, price: c.price ?? null }, figures.byId?.get(c.id), soldOf(c.id), tax) : null;
  const countedSold = (cid: string): number | null => {
    const s = soldOf(cid);
    if (!s || (s.buttons === 0 && s.sold === 0 && s.given === 0 && s.unreadLines === 0)) return null;
    // Unread lines and nothing readable above zero: "0 sold" would be a guess (listKpi earnedFor).
    return s.sold <= 0 && s.unreadLines > 0 ? null : s.sold;
  };
  const numbersOf = (c: (typeof rows)[number]) => {
    const e = seesCost ? earnedOf(c) : null;
    return {
      ...drinkNumbers(c.price ?? null, figures.byId?.get(c.id), figuresRead, tax),
      sold: countedSold(c.id),
      unread: (soldOf(c.id)?.unreadLines ?? 0) > 0 ? (soldOf(c.id)?.unreadLines as number) : null,
      earned: e && e.kind === 'known' ? e.earned : null,
    };
  };
  const LEFT_WHY = { noCost: 'the cost is not complete', noPrice: 'no usable price', unread: 'a till line could not be read' } as const;
  const soldCell = (cid: string) => {
    if (sold.status === 'reading') return <span className="cl-dim">Reading…</span>;
    if (sold.status === 'unread') return <span className="cl-dim" title={sold.reason}>Not read</span>;
    const s = soldOf(cid);
    if (!s) return <span className="cl-dim">Not read</span>;
    if (s.sold <= 0 && s.unreadLines > 0) {
      return (
        <>
          <span className="cl-dim" data-testid={`drink-sold-unread-${cid}`}>Not known</span>
          <span className="cl-dim cl-sub">{s.unreadLines} {s.unreadLines === 1 ? 'line' : 'lines'} unread</span>
        </>
      );
    }
    if (countedSold(cid) === null) return <span className="cl-dim" title={NOT_COUNTED_LIST} data-testid={`drink-not-counted-${cid}`}>Not counted</span>;
    return (
      <>
        {sayServes(s.sold)}
        {/* Readable serves with unread lines beside them: the figure is a floor, and the cell says so (r114 drinks). */}
        {s.unreadLines > 0 ? <span className="cl-dim cl-sub" data-testid={`drink-sold-partial-${cid}`}>{s.unreadLines} {s.unreadLines === 1 ? 'line' : 'lines'} unread</span> : null}
        {s.given > 0 ? <span className="cl-dim cl-sub">+{sayServes(s.given)} given</span> : null}
      </>
    );
  };
  const earnedCell = (c: { id: string; price?: number | null }) => {
    if (sold.status === 'unread') return <span className="cl-dim" title={sold.reason}>Not read</span>;
    if (figures.error || figures.costsUnread) return <span className="cl-dim">Not read</span>;
    const e = earnedOf(c);
    if (!e) return <span className="cl-dim">Reading…</span>;
    if (e.kind === 'notCounted') return <span className="cl-dim" title={NOT_COUNTED_LIST}>Not counted</span>;
    if (e.kind === 'left') return <><span className="cl-dim">Not known</span><span className="cl-dim cl-sub">{LEFT_WHY[e.why]}</span></>;
    // Rounded only here, at display.
    const v = Math.round(e.earned * 100) / 100;
    return v < 0 ? `−${money(-v)}` : money(v);
  };
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir } | null>(null);
  const bodyRef = useRef<HTMLTableSectionElement | null>(null);
  // Rows that stay slide when a filter or the search changes the row set, as they do for a sort (r108 DD-r108-33):
  // `before()` runs in the change, and the set's ids join the key so the layout effect runs once the new rows are drawn.
  const flip = useSortFlip(bodyRef, `${sort?.key ?? ''}:${sort?.dir ?? ''}:${rows.map((c) => c.id).join(',')}`);
  const slid = <T,>(set: (v: T) => void) => (v: T) => { flip.before(); set(v); };
  const pressSort = (key: SortKey) => {
    flip.before();
    setSort((cur) => {
      if (!cur || cur.key !== key) return { key, dir: FIRST_DIR[key] };
      if (cur.dir === FIRST_DIR[key]) return { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' };
      return null;
    });
  };
  // Opened from the card, the list runs from the most serves left out down until a sort is chosen.
  const shown = leftOn && !sort ? [...rows].sort((a, b) => (leftReasons.get(b.id)?.serves ?? 0) - (leftReasons.get(a.id)?.serves ?? 0)) : sortDrinks(rows, sort?.key ?? null, sort?.dir ?? 'asc', numbersOf);
  // The figures that explain the others wait behind one press; a sort by one of them brings them out.
  const [everyFigure, setEveryFigure] = useState(false);
  const allFigures = everyFigure || (sort != null && QUIET_FIGURES.includes(sort.key));
  const sortHead = (key: SortKey, label: string) => (
    <th scope="col" className={QUIET_FIGURES.includes(key) ? 'cl-quiet' : undefined} style={{ textAlign: 'right' }} aria-sort={sort?.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="cl-sort cl-focus" onClick={() => pressSort(key)} data-testid={`sort-${key}`}>
        {label}
        <span aria-hidden className="cl-sort-mark">{sort?.key === key ? (sort.dir === 'asc' ? '\u2191' : '\u2193') : ''}</span>
      </button>
    </th>
  );
  const exportList = (format: TableExportFormat) =>
    exportTable({
      format,
      rows: shown.map((c) => ({ ...c, numbers: numbersOf(c) })),
      columns: exportColumns(seesCost),
      filename: 'cocktails',
      title: 'Cocktails',
    });
  const openShown = Boolean(openId && rows.some((x) => x.id === openId));
  // A drink a link named opens only once the table under it has laid out: the
  // stand first draws closed, then (after a forced style flush, so the change is
  // seen as a change) opens with its own settle. The page then reads as one
  // entrance, table then leaf, not a table and a leaf in the same frame. A click
  // is the person's own act and opens at once. `steady` is the settle done (340 ms: the 320 ms settle token, plus a frame or two); the
  // books below the leaf stay unseen until then, so they are not seen to move.
  const [linked] = useState(Boolean(openParam));
  const [laid, setLaid] = useState(!linked);
  const [steady, setSteady] = useState(!linked);
  const standRef = useRef<HTMLDivElement | null>(null);
  const listed = !loading && Boolean(data);
  useEffect(() => {
    if (laid || !listed) return;
    standRef.current?.getBoundingClientRect();
    setLaid(true);
  }, [laid, listed]);
  useEffect(() => {
    if (!laid || steady) return;
    const t = setTimeout(() => setSteady(true), 340);
    return () => clearTimeout(t);
  }, [laid, steady]);
  // The books below the list (and, by data-settling, the signature) also wait
  // for the menu-and-till read: it lands after the list, and the ledger grows
  // from its one-line "Reading..." to the sentence and table, which pushed the
  // signature down as a shift (CLS 0.235 at 375, perf-p8-4). Unseen they hold
  // their room, so the growth is out of sight; a failed read is not "loading",
  // so it still says it failed.
  const settling = loading || registerLoading || (linked && listed && !steady);
  // The recipe opens below the whole list, so a drink opened by a click (or a
  // link) is brought into view whenever its heading would land off the screen;
  // otherwise a click on a top row of a long list seemed to do nothing
  // (r41 recipes audit, gap 7). Once per drink opened, not on every render.
  const shownId = openShown ? openId : null;
  useEffect(() => {
    if (shownId) bringIntoView(leafRef.current);
  }, [shownId]);

  const priceRead = readPrice(draft?.priceText ?? '');

  const submit = async () => {
    if (!draft?.name?.trim() || priceRead.bad) return;
    const { priceText: _typed, ...fields } = draft;
    if (copyOf) return saveCopy(copyOf, priceRead.price == null ? fields : { ...fields, price: priceRead.price });
    try {
      if (editId) {
        // An amend sends the price it reads, null included: a cleared box
        // takes the price off (undefined was dropped from the body, so the
        // old price stayed while the form said it was amended).
        await amend.mutateAsync({ id: editId, input: { ...fields, price: priceRead.price } });
        setSaid(`“${draft.name.trim()}” was amended on this house’s list.`);
      } else {
        // A new drink with no price sends none: unpriced, never 0.
        await create.mutateAsync(priceRead.price == null ? fields : { ...fields, price: priceRead.price });
        setSaid(`“${draft.name.trim()}” is on this house’s list.`);
      }
      setDraft(null);
      setEditId(null);
    } catch (e) {
      setSaid(
        `Nothing was written${e instanceof Error ? ` — ${failureWords(e, '')}` : ''}. The list is unchanged.`,
      );
    }
  };

  // Copy: the form opens first, on the copy's own name ("Gimlet copy") with the
  // source's section, glass, method and garnish and no price. Nothing is written
  // until Save; Leave it writes nothing (r107 drinks walk F6: writing first left
  // a stray "Gimlet copy" behind a Leave it).
  const doCopy = (c: (typeof rows)[number]) => {
    setEditId(null);
    setCopyOf(c);
    changeDraft({ ...copyFields(c), priceText: '' });
  };

  // Save on a copy: the new drink, then its recipe (two writes). A refused
  // first write leaves the form open and the list unchanged; a refused recipe
  // keeps the drink and says so.
  const saveCopy = async (src: CopySource, input: CocktailInput) => {
    const from = src.display_name ?? src.name;
    try {
      const out = await copy.mutateAsync({ src, input });
      setDraft(null);
      setCopyOf(null);
      if (out.state === 'cannot') return setSaid(COPY_CANNOT_CARRY);
      setSaid(out.state === 'recipe_failed' ? COPY_RECIPE_FAILED : copySaid((input.name ?? '').trim(), from));
      setOpenId(out.id);
    } catch (e) {
      setSaid(copyRefused(e instanceof Error ? e.message : null));
    }
  };

  const doRetire = async (id: string, name: string) => {
    try {
      await retire.mutateAsync(id);
      setSaid(
        `“${name}” is off the list. The row was dated, not deleted — a cocktail that came off in September is a fact about the season.`,
      );
    } catch (e) {
      setSaid(`“${name}” was NOT retired${e instanceof Error ? ` — ${failureWords(e, '')}` : ''}.`);
    } finally {
      setConfirmRetire(null);
    }
  };

  // The act that starts the list: in the head, and again in an empty list where the eye already is.
  const addButton = (
    <button
      type="button"
      className="cl-btn cl-focus"
      data-on={draft !== null && editId === null && copyOf === null}
      onClick={() => {
        changeDraft(draft && editId === null && copyOf === null ? null : {});
        setEditId(null);
        setCopyOf(null);
      }}
      data-main="true"
          >
      <Plus size={13} aria-hidden />
      Add a cocktail
          </button>
  );
  const toFinish = new Set([...bareIds, ...uncostedIds, ...unpricedIds, ...goneIds]).size;
  // The fold is shut, so its line stands in for what is inside: no count while part of it is unread.
  const finishSaid = figures.error ? 'not read'
    : !listFiguresRead || !data ? ''
    : figures.costsUnread ? 'costs not read'
    : figures.goodsUnread ? 'goods not read'
    : toFinish === 0 ? 'nothing on these drinks' : `${toFinish} of ${data.rows.length} drinks`;

  return (
    <div className="cl-cocktails cl-touch" data-testid="cocktail-register" data-settling={settling ? 'true' : undefined}>
      <PageHead
        title="Cocktails"
        status={loading ? 'Reading the list…' : error || !data ? 'Not read just now.' : data.rows.length === 0 ? 'None on your list yet.' : <><b>{count(data.rows.length)}</b> on your list</>}
        more={
          <>
            {/* Here, not in a fold: the chart does its own read, so every role reaches it while the list loads or when its read fails. */}
            <AllergenChartButton />
            <button type="button" className="cl-btn cl-focus" onClick={() => setBarOpen(true)} data-testid="bar-open">
              <GlassWater size={13} aria-hidden />
              At the bar
            </button>
          </>
        }
        action={manages && (loading || !data || data.rows.length > 0) ? addButton : undefined}
      />
      {said ? <p className="cl-said" style={{ marginBottom: 12 }} role="status" data-testid="cocktail-said">{said}</p> : null}

      {draft && manages ? (
        <div className="cl-panel" style={{ marginBottom: 16 }} data-testid="cocktail-draft">
          <h3 className="cl-h2">
            {editId
              ? 'Amend this cocktail'
              : copyOf
                ? `A copy of “${copyOf.display_name ?? copyOf.name}”`
                : 'A cocktail on this house’s list'}
          </h3>
          <div
            style={{
              display: 'grid', gap: 12, marginTop: 12,
              gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            }}
          >
            <Field id="ck-name" label="Name" value={draft.name ?? ''} onChange={(v) => changeDraft({ ...draft, name: v })} placeholder="Negroni" />
            <Field id="ck-section" label="Section" value={draft.menuSection ?? ''} onChange={(v) => changeDraft({ ...draft, menuSection: v })} placeholder="Aperitivo" />
            <Field id="ck-method" label="Method" value={draft.method ?? ''} onChange={(v) => changeDraft({ ...draft, method: v })} placeholder="Stirred" />
            <Field id="ck-glass" label="Glass" value={draft.glass ?? ''} onChange={(v) => changeDraft({ ...draft, glass: v })} placeholder="Rocks" />
            <Field id="ck-garnish" label="Garnish" value={draft.garnish ?? ''} onChange={(v) => changeDraft({ ...draft, garnish: v })} placeholder="Orange peel" />
            <Field
              id="ck-price" label="Price" inputMode="decimal"
              value={draft.priceText ?? ''}
              onChange={(v) => changeDraft({ ...draft, priceText: v })}
              placeholder="leave blank if unpriced"
              invalid={priceRead.bad}
              describedBy={priceRead.bad ? 'ck-price-said' : undefined}
            />
          </div>
          {priceRead.bad ? (
            <p id="ck-price-said" className="cl-note" role="alert">{PRICE_UNREAD}</p>
          ) : null}
          <p className="cl-note">
            A blank price is unpriced — it is never recorded as zero, which on a
            list reads as “free”.
          </p>
          <span style={{ display: 'inline-flex', gap: 8, marginTop: 12 }}>
            <ActButton
              tone="none"
              className="cl-btn cl-focus"
              state={create.isPending || amend.isPending || copy?.isPending ? 'busy' : 'idle'}
              busyLabel="Recording…"
              onClick={submit}
              disabled={!draft.name?.trim() || priceRead.bad}
            >
              {editId ? 'Record the amendment' : copyOf ? 'Make the copy' : 'Put it on the list'}
            </ActButton>
            <button
              type="button"
              className="cl-btn cl-focus"
              onClick={() => { changeDraft(null); setEditId(null); setCopyOf(null); }}
            >
              <X size={13} aria-hidden />
              Leave it
            </button>
          </span>
        </div>
      ) : null}

      <div ref={findRef} className="cl-find" style={{ marginBottom: 12 }}>
        <label htmlFor="cl-ck-search" className="cl-sr">Search this house’s cocktails</label>
        <span className="cl-find__search">
          <Search size={16} aria-hidden />
        <input
          id="cl-ck-search"
          className="cl-field cl-focus"
          type="search"
          placeholder="Find a cocktail or what is in it"
          value={query}
          onChange={(e) => { flip.before(); setQuery(e.target.value); }}
        />
        </span>
        {data && data.rows.length > 0 ? (
          <AllergenCheck value={allergen} onChange={slid(setAllergen)} hidden={byGone.length - byAllergen.length} noun="drinks" />
        ) : null}
        {/* On a phone the column heads are not drawn, so ordering the list is asked here. */}
        {data && data.rows.length > 1 ? (
          <span className="cl-phone-only">
            <Sift
              id="cl-ck-sort"
              label="Sort by"
              value={sort?.key ?? 'list'}
              onChange={(v) => { flip.before(); setSort(v === 'list' ? null : { key: v as SortKey, dir: FIRST_DIR[v as SortKey] }); }}
              options={[{ value: 'list', label: 'List order' }, { value: 'price', label: 'Price' }, { value: 'sold', label: 'Sold, 30 days' },
                ...(seesCost ? [{ value: 'cost', label: 'Cost per serve' }, { value: 'share', label: 'Pour cost' }, { value: 'margin', label: 'Margin' }, { value: 'earned', label: 'Earned, 30 days' }] : [])]}
            />
          </span>
        ) : null}
      </div>
      {/* "At the bar" (r114 drinks-g2): mounted, from its own file, the first time it is pressed; it stays mounted and closed after. */}
      {barOpen || barMounted.current ? (
        <LoadBoundary onFail={BAR_LOAD_FAILED}>
          <Suspense fallback={null}>
            <AtTheBar open={barOpen} onClose={() => setBarOpen(false)} shownIds={shown.map((c) => c.id)} openId={shownId} />
          </Suspense>
        </LoadBoundary>
      ) : null}
      {loading ? (
        <>
          {manages ? <div aria-hidden="true" className="cl-fold cl-fold--finish"><div className="cl-foldroom" /></div> : null}
          {/* The list's own frame, head and as many empty rows as the page already knows it to have,
              so nothing moves when it lands (readingRows.ts). */}
          <div
            aria-hidden="true"
            data-testid="cocktails-reading-room"
            className="cl-frame"
          >
            <table className="cl-table cl-rows cl-table--drinks">
              <thead>
                <tr>
                  <th scope="col">Cocktail</th>
                  <th scope="col" style={{ textAlign: 'right' }}>Price</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: readingRowCount(figures.byId?.size) }, (_, i) => i).map((i) => (
                  <tr key={i} style={{ cursor: 'default' }}>
                    <td>
                      <span className="cl-name">&nbsp;</span>
                      <span className="cl-sub">&nbsp;</span>
                    </td>
                    <td />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {openParam ? (
            // A link names a drink: its panel opens under the list the moment
            // the list lands, so its room is held from the first paint too.
            <div aria-hidden="true" style={{ marginTop: 14, minHeight: SHEET_HOLD_ROOM }} />
          ) : null}
        </>
      ) : error || !data ? (
        <p className="cl-said" role="alert" style={{ marginTop: 12 }} data-testid="cocktails-unread">
          <AlertTriangle size={13} aria-hidden style={{ verticalAlign: '-2px', marginRight: 5 }} />
          The cocktail list could not be read{error ? ` (${error})` : ''}. This is
          unread, not empty.
        </p>
      ) : (
        <>
          {linkedMissing ? (
            <p className="cl-said" role="status" style={{ margin: '12px 0' }} data-testid="cocktails-link-missing">
              The drink that link names is not on this house’s list. It may have been taken off it.
            </p>
          ) : null}

          {seesCost && menu.error ? (
            <p className="cl-said" role="status" style={{ margin: '12px 0' }} data-testid="cocktails-menu-unread">
              {MENU_PRICES_UNREAD}
            </p>
          ) : null}

          {seesCost && (figures.error || figures.costsUnread) ? (
            <p className="cl-said" role="status" style={{ margin: '12px 0' }} data-testid="cocktails-costs-unread">
              {DRINK_COSTS_UNREAD}
            </p>
          ) : null}

          {figures.error ? (
            <p className="cl-said" role="status" style={{ margin: '12px 0' }} data-testid="cocktails-allergens-unread">
              {DRINK_ALLERGENS_UNREAD}
            </p>
          ) : null}

          {seesCost && data.rows.length > 0 ? (
            <details className="cl-fold cl-fold--finish" data-testid="cocktails-to-finish">
              <summary className="cl-focus">
                To finish <small data-testid="cocktails-to-finish-said">{finishSaid}</small>
              </summary>
              <div className="cl-stack">
              {seesCost ? (
                // The line lands when the figures do (about 225 ms in), so its room is held from the first paint:
                // empty while they load and for a house where every drink has a recipe, never given back (r104 FAIL 14).
                <div className="cl-said cl-norecipe-room" data-testid="no-recipe-room">
                  <NoRecipeYet bare={bareIds.length} of={data.rows.length} noun="drinks" only={onlyBare} read={listFiguresRead} onOnly={(v) => { flip.before(); setOnlyBare(v); if (v) { setOnlyUncosted(false); setOnlyNoPrice(false); } }} />
                </div>
              ) : null}
              {seesCost ? (
                // Lands with the figures like the no-recipe line, so its room is held the same way (r107 walk F2: 31 px table shift at 1440).
                <div className="cl-norecipe-room" data-testid="no-cost-room">
                  <NoCostYet unknown={uncostedIds.length} of={data.rows.length} noun="drinks" only={onlyUncosted} read={costsRead} onOnly={(v) => { flip.before(); setOnlyUncosted(v); if (v) { setOnlyBare(false); setOnlyNoPrice(false); } }} />
                </div>
              ) : null}
              {seesCost ? (
                <div className="cl-norecipe-room" data-testid="no-price-room">
                  <NoPriceYet unpriced={unpricedIds.length} of={data.rows.length} only={onlyNoPrice} read={costsRead} onOnly={(v) => { flip.before(); setOnlyNoPrice(v); if (v) { setOnlyBare(false); setOnlyUncosted(false); } }} />
                </div>
              ) : null}
              {manages && goneIds.length > 0 ? (
                <button
                  type="button"
                  className="cl-btn cl-focus"
                  data-testid="cocktails-gone-chip"
                  aria-pressed={goneOn}
                  onClick={() => {
                    flip.before();
                    setParams((prev) => {
                      const kept = new URLSearchParams(prev);
                      if (goneOn) kept.delete('gone');
                      else kept.set('gone', '1');
                      return kept;
                    }, { replace: true });
                  }}
                >
                  Pours a good off the shelf ({goneIds.length})
                </button>
              ) : null}
      <MenuDrinksOffer />
      {/* Every drink's lines with no shelf good, in one queue (r108 drinks-g9); owners and managers. */}
      <LooseLines manages={manages} />
              </div>
            </details>
          ) : null}

          {folded && !goodParam ? (
            // Room is held as soon as something is typed, so the sentence never moves the rows (CLS 0).
            <p className="cl-said" style={{ margin: '8px 0', minHeight: '1.5em' }} data-testid="cocktails-search-goods-unread">
              {figures.goodsUnread ? 'Goods were not read, so drinks are matched by name only.' : ''}
            </p>
          ) : null}

          {goodParam ? (
            <div className="cl-said" style={{ margin: '12px 0', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }} data-testid="cocktails-good">
              {(goodsRead && goodName) || figures.goodsUnread || figures.error ? (
                <button
                  type="button"
                  className="cl-btn cl-focus"
                  data-testid="cocktails-good-chip"
                  aria-label={`Remove the filter: pours ${goodName ?? 'this good'}`}
                  onClick={() => {
                    flip.before();
                    setParams((prev) => {
                      const kept = new URLSearchParams(prev);
                      kept.delete('good');
                      return kept;
                    }, { replace: true });
                  }}
                >
                  Pours {goodName ?? 'this good'} ×
                </button>
              ) : null}
              <span data-testid="cocktails-good-note">
                {figures.error || figures.goodsUnread
                  ? 'Which drinks pour this good could not be read just now, so none is shown.'
                  : !goodsRead
                    ? 'Reading which drinks pour this good.'
                    : !goodName
                      ? 'That good is in no drink here.'
                      : ''}
              </span>
            </div>
          ) : null}

          {leftAsked ? (
            <div className="cl-said" style={{ margin: '12px 0', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }} data-testid="cocktails-left">
              <button
                type="button"
                className="cl-btn cl-focus"
                style={{ minHeight: 44 }}
                data-testid="cocktails-left-clear"
                aria-label="Remove the filter: drinks with serves left out of the pour cost"
                onClick={() => {
                  flip.before();
                  setParams((prev) => {
                    const kept = new URLSearchParams(prev);
                    kept.delete('left');
                    return kept;
                  });
                }}
              >
                Clear
              </button>
              <span data-testid="cocktails-left-note">
                {!leftRead
                  ? sold.status === 'reading' || (!figures.byId && !figures.error)
                    ? 'Reading which drinks are left out.'
                    : 'Which drinks are left out of the pour cost could not be read just now, so every drink is shown.'
                  : leftReasons.size === 0
                    ? 'No serves are left out of the pour cost.'
                    : `${leftReasons.size} ${leftReasons.size === 1 ? 'drink has' : 'drinks have'} serves left out of the pour cost, the most first.`}
              </span>
            </div>
          ) : null}

          {goneAsked && !goodsRead ? (
            <div className="cl-said" style={{ margin: '12px 0', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }} data-testid="cocktails-gone">
              <button
                type="button"
                className="cl-btn cl-focus"
                data-testid="cocktails-gone-clear"
                aria-label="Remove the filter: pours a good off the shelf"
                onClick={() => {
                  setParams((prev) => {
                    const kept = new URLSearchParams(prev);
                    kept.delete('gone');
                    return kept;
                  }, { replace: true });
                }}
              >
                Pours a good off the shelf ×
              </button>
              <span data-testid="cocktails-gone-note">
                {figures.error || figures.goodsUnread
                  ? 'Which drinks pour a good off the shelf could not be read just now, so every drink is shown.'
                  : 'Reading which drinks pour a good off the shelf.'}
              </span>
            </div>
          ) : null}

          {rows.length === 0 ? (
            <div className="cl-start">
            <p style={{ margin: 0 }} data-testid="cocktails-empty">
              {data.rows.length === 0
                ? manages
                  ? 'This house has recorded no cocktails. The list is empty, not unread.'
                  : 'This house has recorded no cocktails. The list is empty, not unread.'
                : 'No cocktail matches this reading.'}
            </p>
            {data.rows.length === 0 && manages ? addButton : null}
            {/* A menu that already names cocktails is the quickest start there is. */}
            {data.rows.length === 0 && seesCost ? <MenuDrinksOffer /> : null}
            </div>
          ) : (
            <>
            <div className="cl-frame">
              <table className="cl-table cl-rows cl-table--drinks" data-every={allFigures ? 'true' : 'false'} data-allergen={allergen ? 'true' : undefined}>
                <thead>
                  <tr>
                    <th scope="col">Cocktail</th>
                    {sortHead('price', 'Price')}
                    {showMenu ? <th scope="col" className="cl-quiet" style={{ textAlign: 'right' }}>Menu</th> : null}
                    {sortHead('sold', 'Sold, 30 days')}
                    {seesCost ? sortHead('cost', 'Cost per serve') : null}
                    {seesCost ? sortHead('share', 'Pour cost') : null}
                    {seesCost ? sortHead('margin', 'Margin') : null}
                    {seesCost ? sortHead('earned', 'Earned, 30 days') : null}
                    <th scope="col" className="cl-col-allergens">Allergens</th>
                  </tr>
                </thead>
                <tbody ref={bodyRef}>
                  {shown.map((c) => {
                    const fc = seesCost
                      ? drinkCells(c.id, c.price ?? null, figures.byId?.get(c.id), figuresRead, money, sayPct, tax)
                      : null;
                    return (
                    <tr
                      key={c.id}
                      data-row={c.id}
                      data-selected={c.id === openId}
                      tabIndex={0}
                      onClick={() => toggleOpen(c.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          toggleOpen(c.id);
                        }
                      }}
                    >
                      <td>
                        <span className="cl-name">{c.display_name ?? c.name}</span>
                        <span className="cl-sub">
                          {[c.menu_section, c.glass].filter(Boolean).join(', ') || 'No section or glass yet'}
                        </span>
                        {matchedGoods(c.id)[0] ? (
                          <span className="cl-sub" data-testid={`drink-good-${c.id}`}>
                            {sayPour(matchedGoods(c.id))}
                          </span>
                        ) : null}
                        {leftReasons.get(c.id) ? (
                          <span className="cl-sub" data-testid={`drink-left-${c.id}`}>
                            {LEFT_WORDS[leftReasons.get(c.id)!.why]}
                            {/* Only unread lines: how many serves is not known, so no "0 serves". */}
                            {leftReasons.get(c.id)!.serves > 0 ? <> · {sayServes(leftReasons.get(c.id)!.serves)} {leftReasons.get(c.id)!.serves === 1 ? 'serve' : 'serves'}</> : null}
                          </span>
                        ) : null}
                        {goneOn && goneIn(goodsOf(c.id)).length ? (
                          <span className="cl-sub" data-testid={`drink-gone-${c.id}`}>
                            {sayGone(goneIn(goodsOf(c.id)))}
                          </span>
                        ) : null}
                      </td>
                      <td className="cl-num" data-key="true" style={{ textAlign: 'right' }}>{money(c.price)}
                        {showMenu && menuDiffers(menu.byId?.get(c.id)) ? <span className="cl-sub cl-low cl-menu-off">menu differs</span> : null}
                      </td>
                      {showMenu ? (
                        <td className="cl-num cl-quiet" style={{ textAlign: 'right' }} data-testid={`drink-menu-${c.id}`}>
                          <MenuPriceCell id={c.id} menu={menu.byId?.get(c.id)} say={money} />
                        </td>
                      ) : null}
                      <td className="cl-num cl-col-sold" data-say="Sold" style={{ textAlign: 'right' }} data-testid={`drink-sold-${c.id}`}>{soldCell(c.id)}</td>
                      {fc ? (
                        <td className="cl-num cl-quiet" style={{ textAlign: 'right' }} data-testid={`drink-cost-${c.id}`}>{fc.cost}</td>
                      ) : null}
                      {fc ? (
                        <td className="cl-num cl-col-share" data-say="Pour cost" style={{ textAlign: 'right' }} data-testid={`drink-share-${c.id}`}>{fc.share}</td>
                      ) : null}
                      {fc ? (
                        <td className="cl-num cl-quiet" style={{ textAlign: 'right' }} data-testid={`drink-margin-${c.id}`}>{fc.margin}</td>
                      ) : null}
                      {fc ? (
                        <td className="cl-num cl-col-earned cl-quiet" style={{ textAlign: 'right' }} data-testid={`drink-earned-${c.id}`}>{earnedCell(c)}</td>
                      ) : null}
                      <AllergenCell id={c.id} a={figures.byId?.get(c.id)?.allergens} />
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {showMenu || seesCost ? (
              <button type="button" className="cl-btn cl-focus cl-desk-only" style={{ marginTop: 12 }} aria-pressed={allFigures} onClick={() => setEveryFigure((v) => !v)}>
                {allFigures ? 'Fewer figures' : `Show ${[showMenu ? 'menu price' : null, seesCost ? 'cost, margin and earned' : null].filter(Boolean).join(', ')}`}
              </button>
            ) : null}
            {seesCost ? <ShareBasisCaption tax={tax} /> : null}
            {seesCost && figuresRead && sold.status === 'read' && soldBySeveral(data.rows, sold.data.drinks) ? (
              <p className="cl-note" data-testid="earned-per-serve">Earned is counted {LIST_PRICE_PER_SERVE}</p>
            ) : null}
            </>
          )}

          {/* the leaf: recipe + the two acts a house can take on its own row */}
          {/* Only a drink the list shows opens: an id from a link or a filtered-out row leaves no empty panel. */}
          <div ref={standRef} className="cl-stand" data-open={openShown && laid ? 'true' : 'false'} style={{ marginTop: openShown && laid ? 16 : 0 }}>
            <div>
              {openShown ? (
                <div className="cl-panel" data-testid="cocktail-leaf" ref={leafRef}>
                  {(() => {
                    const c = rows.find((x) => x.id === openId);
                    if (!c) return null;
                    return (
                      <>
                        {/* The title keeps a reading width (12rem) before the acts sit
                            beside it: on a phone the acts wrap under the title instead of
                            squeezing it to two letters (B2 verify, 375px). */}
                        <div data-testid="cocktail-leaf-head" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' }}>
                          <div style={{ flex: '1 1 12rem', minWidth: 0 }}>
                            <h3 className="cl-h2" style={{ overflowWrap: 'anywhere' }}>{c.display_name ?? c.name}</h3>
                            <p className="cl-sub" style={{ margin: '4px 0 0' }}>On the list since {shortDate((c as { created_at?: string }).created_at)}</p>
                            {c.description ? (
                              <p className="cl-said" style={{ marginTop: 4 }}>{c.description}</p>
                            ) : null}
                            {c.method ? (
                              <p className="cl-said" style={{ marginTop: 4 }} data-testid="cocktail-method">Method: {c.method}</p>
                            ) : null}
                          </div>
                          {manages ? (
                          <span data-testid="cocktail-leaf-acts" style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 8 }}>
                            <button
                              type="button"
                              className="cl-btn cl-focus"
                              onClick={() => {
                                setEditId(c.id);
                                setCopyOf(null);
                                changeDraft({
                                  name: c.name,
                                  displayName: c.display_name ?? undefined,
                                  menuSection: c.menu_section ?? undefined,
                                  method: c.method ?? undefined,
                                  glass: c.glass ?? undefined,
                                  garnish: c.garnish ?? undefined,
                                  priceText: priceText(c.price),
                                });
                              }}
                            >
                              <Pencil size={13} aria-hidden />
                              Amend
                            </button>
                            {seesCost ? (
                              <button
                                type="button"
                                className="cl-btn cl-focus"
                                data-testid="cocktail-copy"
                                disabled={copy?.isPending}
                                onClick={() => doCopy(c)}
                              >
                                <Copy size={13} aria-hidden />
                                Copy
                              </button>
                            ) : null}
                            {/* Two-step, not a seal: the house ceremony is
                                rationed to the one act that spends money. */}
                            <button
                              type="button"
                              className="cl-btn cl-focus"
                              data-on={confirmRetire === c.id}
                              onClick={() =>
                                confirmRetire === c.id
                                  ? void doRetire(c.id, c.display_name ?? c.name)
                                  : setConfirmRetire(c.id)
                              }
                              onBlur={() => setConfirmRetire(null)}
                            >
                              <Trash2 size={13} aria-hidden />
                              {confirmRetire === c.id ? 'Take it off — confirm' : 'Take it off the list'}
                            </button>
                          </span>
                          ) : null}
                        </div>
                        {/* The menu's price, offered while the drink differs from it (gap 2,
                            slice 2). Not while the drink's own form is open: a price taken
                            here would leave the form's box saying the old one. */}
                        {showMenu && editId !== c.id ? (
                          <div style={{ marginTop: 12 }}>
                            <UseMenuPrice
                              key={c.id}
                              name={c.display_name ?? c.name}
                              own={c.price ?? null}
                              menu={menu.byId?.get(c.id)}
                              say={money}
                              share="pour cost"
                              onUse={async (p) => {
                                await amend.mutateAsync({ id: c.id, input: { price: p } });
                              }}
                            />
                          </div>
                        ) : null}
                        {/* The sheet keys its own draft by drink (RecipeSheet's default export), so typed lines never cross drinks. */}
                        <RecipeSheet cocktailId={c.id} saidMethod={c.method} holdRoom={c.id === openParam} />
                      </>
                    );
                  })()}
                </div>
              ) : null}
            </div>
          </div>

          <div className="cl-folds">
            <details className="cl-fold">
              <summary className="cl-focus">The list in figures</summary>
              <div className="cl-stack">
      {loading || (data && !error) ? (
        // The list in figures (r113 drinks-g1), in place of the strip's sentence: the same cards from the first paint,
        // reading until the list, its figures and its sales land, so nothing below them moves. Over the whole list,
        // never only the drinks a search or a filter shows.
        <ListKpiCards
          drinks={data ? data.rows.map((c) => ({ id: c.id, price: c.price ?? null })) : null}
          truncated={Boolean(data?.truncated)}
          figures={figures}
          tax={tax}
          seesMoney={seesCost}
          sayPct={sayPct}
          sayMoney={money}
          onLeftOut={seesCost ? () => { flip.before(); bringIntoView(findRef.current); setParams((prev) => { const next = new URLSearchParams(prev); next.set('left', '1'); return next; }); } : undefined}
          leftOn={leftOn}
        />
      ) : null}

      {/* Star, Plowhorse, Puzzle, Dog from the till's 30 days (DD-r114-52); owners and managers. */}
      <MenuClassCard seesCost={seesCost} />
              </div>
            </details>
            <details className="cl-fold">
              <summary className="cl-focus">Print, plan and tidy</summary>
              <div className="cl-tools" data-testid="cocktails-strip">
              <ExportMenu variant="soft" size="sm" label="Export" count={rows.length} onExport={exportList} title="Export the drinks shown, in the order shown" />
              <RecipeBook />
              <LearnSpecs />
              <SpendByGood />
              <PlanPrep />
      {/* What the drinks poured against what was counted, per good (r114 drinks-r114-1); owners and managers. */}
      <PouredVsCounted manages={manages} />
      {/* Swap one good for another in every drink (r108 drinks-g10); owners and managers. */}
      <SwapGood manages={manages} figures={figures.byId && !figures.goodsUnread ? [...figures.byId.values()] : null} />
      {/* A whole spec binder pasted at once (r111 drinks-g4); owners and managers. */}
      <ImportBinder
        manages={manages}
        onList={(data?.rows ?? []).flatMap((c) => [c.name, c.display_name ?? ''].filter(Boolean))}
        listComplete={Boolean(data && !data.truncated)}
      />

              </div>
            </details>
          </div>
          <Why label="What this list leaves out">
          <p>
            {data.scopeNote}{' '}
            {data.referenceRows === null
              ? 'The count of unattributed reference cocktails could not be read.'
              : `${count(data.referenceRows)} unattributed reference cocktails from the demo corpus exist and are deliberately not listed as this house’s.`}
          </p>

          </Why>
        </>
      )}

      {manages ? null : (
        <p className="cl-note" data-testid="cocktail-who-writes" style={{ marginBottom: 16 }}>
          An owner or a manager keeps this list: adding, amending or taking a
          cocktail off, and writing its recipe, are theirs.
        </p>
      )}

      {/* ── the other books ──────────────────────────────────────────────── */}
      <details className="cl-fold" style={{ visibility: settling ? 'hidden' : undefined }} data-testid="cocktail-ledger">
        <summary className="cl-focus">Cocktails on your menu and till <small>{register?.house.readable ? count(register.counts.houseRows) : ''}</small></summary>
      <section>
        <h2 className="cl-sr">What the rest of this house’s books say</h2>
        {registerLoading ? (
          <p className="cl-said" role="status">Reading the menu and the till…</p>
        ) : !register ? (
          <p className="cl-said" role="alert">
            The menu and till record could not be read. It is unread, not empty.
          </p>
        ) : !register.house.readable ? (
          <p className="cl-said" role="alert" data-testid="cocktail-ledger-unread">
            <AlertTriangle size={13} aria-hidden style={{ verticalAlign: '-2px', marginRight: 5 }} />
            {register.house.reason}
          </p>
        ) : register.counts.houseRows === 0 ? (
          <p className="cl-said">
            No menu line and no till line in this house names a cocktail. The list
            above is the whole of what this house records.
          </p>
        ) : (
          <>
            <p className="cl-said">
              {count(register.counts.houseRows)} cocktail{' '}
              {register.counts.houseRows === 1 ? 'line' : 'lines'} appear in this
              house’s menu and till. They are shown as those books name them,
              beside the list above rather than joined to a row of it.
            </p>
            <div className="cl-frame" style={{ margin: '12px 0' }}>
              <table className="cl-table">
                <thead>
                  <tr>
                    <th scope="col">Named</th>
                    <th scope="col">In</th>
                    <th scope="col" style={{ textAlign: 'right' }}>On the list at</th>
                    <th scope="col" style={{ textAlign: 'right' }}>Sold</th>
                    <th scope="col" style={{ textAlign: 'right' }}>Taken</th>
                  </tr>
                </thead>
                <tbody>
                  {register.rows
                    .filter((r) => r.house !== null)
                    .map((r) => (
                      <tr key={r.key}>
                        <td>{r.name}</td>
                        <td className="cl-dim" style={{ fontSize: 12 }}>
                          {(r.house?.books ?? [])
                            .map((b) => BOOK_LABEL[b as HouseBookId])
                            .join(', ') || EM}
                        </td>
                        <td className="cl-num" style={{ textAlign: 'right' }}>
                          {money(r.house?.onMenu?.bottlePrice ?? r.house?.onMenu?.glassPrice)}
                        </td>
                        <td className="cl-num" style={{ textAlign: 'right' }}>
                          {count(r.house?.poured?.qty ?? null)}
                        </td>
                        <td className="cl-num" style={{ textAlign: 'right' }}>
                          {money(r.house?.poured?.revenue)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <p className="cl-note">
              Read from {BOOK_ORDER.map((b) => BOOK_LABEL[b]).join(' · ')}.{' '}
              {register.stocking.reason}
            </p>
          </>
        )}
      </section>
      </details>
    </div>
  );
}
