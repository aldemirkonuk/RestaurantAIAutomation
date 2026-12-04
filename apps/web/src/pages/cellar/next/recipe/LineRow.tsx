/**
 * One line of a drink's recipe: what it pours from, how much, and whether the
 * shelf counts it (proposal §2a).
 *
 * A counted line points at a thing on the house's shelf (F2). A line that is
 * not counted (garnish, ice, water, a top of soda) keeps its words and never
 * takes stock or costs anything. Choosing "Not counted" keeps the link in the draft,
 * dimmed, so one tap back (or the Undo) restores it; the save and the cost
 * preview send no item for an uncounted line (the table forbids one).
 * The amount and unit rules live in `units.ts`.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { ArrowDown, ArrowUp, Link2, Trash2 } from 'lucide-react';
import { inventoryHref } from '../../../../services/api/itemDishes';

import type { RecipeLineRole, RecipeLineStatus, ShelfItem, StatedWeights, WeighedBy, WeightNeeded } from '../../../../services/api/recipes';
import { amountWithUnit, qtyText, readQty, unitChoices, unitWord, type RecipeUnit } from './units';
import ShelfPicker, { kindWords } from './ShelfPicker';
import { recipeWords, type RecipeKind, type RecipeWords } from './recipeWords';
import WeighBox, { plainGrams, type SayGrams } from './WeighBox';
import { PIECE_SAID, pieceAmount, readPieceN } from './pieceShare';

export interface DraftRow {
  key: string;
  role: RecipeLineRole;
  inventoryId: string | null;
  /** A made line: the house-made component it draws, kept so a save sends it back. */
  componentId?: string | null;
  componentName?: string | null;
  itemName: string | null;
  itemKind: string | null;
  /** How the shelf counts the linked item; used to say why a line has no price. */
  itemUom?: string | null;
  /** The linked item was archived or deleted since the line was saved. */
  itemGone?: 'archived' | 'deleted' | null;
  label: string;
  qtyText: string;
  /**
   * The number the server holds for this line, kept until the amount is
   * typed in. `qtyText` prints at most three decimals ("1.125"), which
   * `readQty` would refuse as "1125 or 1.125"; an amount the person did not
   * touch is never refused. Typing in the box drops it.
   */
  storedQty?: number | null;
  /**
   * A share of a piece as typed, the N of "1 of N from one Orange" (r112 drinks-g2): set while the line
   * is in that form, so a half-typed N keeps the form; the amount itself is stored as 1/N.
   */
  pieceText?: string;
  unit: RecipeUnit | '';
  /** A stocked line's usable share, 1 to 100 (45: lime juice from whole limes); null is all of it. Undefined only on an older kept draft. */
  usablePct?: number | null;
  /** What is typed in the Usable % box, once it is touched. */
  usableText?: string;
  /** What the server last said about this line; dropped once it is edited. */
  saved: {
    status: RecipeLineStatus;
    costPerServe: number | null;
    /** The same cost at six places, so a line under half a cent is not said as free. */
    costPerServeExact?: number | null;
    costBasis: string | null;
    /** The weight the house can state so this line is priced (r28 gap 7). */
    needs?: WeightNeeded | null;
    /** The stated weight this line's price went through, if any. */
    weighed?: WeighedBy | null;
    /** With costBasis "last_known_lot_cost": when the lot it was priced from came in. */
    boughtAt?: string | null;
  } | null;
}

/** The weight a saved line waits for, when its good can take one and the person can act on it. */
export function weightNeeded(row: DraftRow): WeightNeeded | null {
  if (row.role !== 'stocked' || !row.inventoryId || row.itemGone || !row.saved) return null;
  if (row.saved.costBasis !== 'unit_mismatch' || row.saved.costPerServe != null) return null;
  return row.saved.needs ?? null;
}

/**
 * The stated weight a saved, priced line went through, when the person can
 * change it: a line edited since the read has no `saved`, so a weight is never
 * shown beside a price it no longer makes.
 */
export function weighedBy(row: DraftRow): WeighedBy | null {
  if (row.role !== 'stocked' || !row.inventoryId || row.itemGone || !row.saved) return null;
  if (row.saved.costPerServe == null) return null;
  const w = row.saved.weighed;
  return w && Number.isFinite(w.grams) && w.grams > 0 ? w : null;
}

/** "Priced from one piece of Eggs at 60 g." / "Priced from one ml of Flour at 0,53 g." */
export function weighedWords(w: WeighedBy, item: string, sayGrams: SayGrams = plainGrams): string {
  return `Priced from one ${w.by === 'piece_grams' ? 'piece' : 'ml'} of ${item} at ${sayGrams(w.grams)} g.`;
}

/** The line's amount: the stored number while the box is as loaded, else what was typed. */
export function rowQty(row: DraftRow): number | null {
  if (row.storedQty != null && row.storedQty > 0 && row.qtyText === qtyText(row.storedQty)) return row.storedQty;
  return readQty(row.qtyText, row.unit);
}

export const USABLE_BAD = 'Usable share is a percent from 1 to 100.';

/** A share as typed ("45", "45,5"): empty is null (all of it); 1 to 100 with two decimals at most; else 'bad'. */
export function readUsable(text: string): number | null | 'bad' {
  const s = text.trim();
  if (!s) return null;
  if (!/^\d{1,3}(?:[.,]\d{1,2})?$/.test(s)) return 'bad';
  const n = Number(s.replace(',', '.'));
  return n >= 1 && n <= 100 ? n : 'bad';
}

/** The line's usable share: what is typed once touched, else what was saved. Only a stocked line has one. */
export function rowUsable(row: DraftRow): number | null | 'bad' {
  if (row.role !== 'stocked') return null;
  if (row.usableText !== undefined) return readUsable(row.usableText);
  return row.usablePct ?? null;
}

/** The box's text for a saved share: "45", "45.5"; empty for all of it. */
const usableBox = (n: number | null | undefined) => (n == null ? '' : String(n));

/** "45% usable" in the house's percent form; null when the line takes all of what is bought. */
export function usableWords(row: DraftRow, sayPct?: (points: number) => string): string | null {
  const u = rowUsable(row);
  if (typeof u !== 'number' || u >= 100) return null;
  return `${sayPct ? sayPct(u) : `${u}%`} usable`;
}

export function rowName(row: DraftRow): string {
  return row.label.trim() || row.itemName || 'this line';
}

/** "bottle" -> "by the bottle", "kg" -> "in kg". */
function countedHow(uom: string | null | undefined): string {
  const u = String(uom ?? '').toLowerCase();
  if (['bottle', 'keg', 'case', 'pack', 'glass', 'shot'].includes(u)) return `by the ${u}`;
  if (u === 'each') return 'by the piece';
  return u ? `in ${u}` : 'another way';
}

/** "ml" -> "measured by volume". */
function measuredHow(unit: DraftRow['unit']): string {
  if (unit === 'g' || unit === 'kg') return 'weighed';
  if (unit === 'each') return 'counted by the piece';
  return 'measured by volume';
}

/**
 * A line's cost in words. Each line is rounded to the cent on its own, so a
 * good that costs 0.004 a serve rounds to 0.00; it is said as under a cent,
 * never as free and never as a cent it does not cost.
 */
function costWords(saved: NonNullable<DraftRow['saved']>, say: (n: number) => string): string {
  const cents = saved.costPerServe as number;
  const exact = saved.costPerServeExact;
  return cents === 0 && exact != null && exact > 0 ? `Under ${say(0.01)}` : say(cents);
}

/** "1 Nov", or "1 Nov 2025" outside this year; null when there is no readable date. */
export function boughtDay(iso: string | null | undefined, now: Date = new Date()): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString('en-GB', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * The sentence under a line an editor is working on, or null. Money sentences
 * only when `say` is given. Staff never get one: nothing in it is theirs to
 * act on (round 17, D7).
 */
export function rowNote(
  row: DraftRow,
  say: ((n: number) => string) | null,
  words: RecipeWords = recipeWords('cocktail'),
): { tone: 'warn' | 'ink'; text: string } | null {
  if (row.role === 'made') {
    const mix = row.componentName ?? rowName(row);
    if (!say || !row.saved) return null;
    return row.saved.costPerServe != null
      ? { tone: 'ink', text: `${costWords(row.saved, say)} a ${words.unit}, from ${mix}.` }
      : { tone: 'warn', text: `No price yet: ${mix} is not fully priced, so this line is not either.` };
  }
  if (row.role !== 'stocked') return null;
  if (!row.inventoryId) {
    return {
      tone: 'warn',
      text: `This ${words.thing} won't take stock until '${rowName(row)}' is linked to something on your shelf.`,
    };
  }
  if (row.itemGone) {
    return {
      tone: 'warn',
      text: `'${row.itemName ?? rowName(row)}' was ${row.itemGone === 'deleted' ? 'deleted' : 'archived'} from your shelf. Link this line to something still on it, or mark it not counted, before saving.`,
    };
  }
  if (!say || !row.saved) return null;
  const basis = row.saved.costBasis;
  if (row.saved.costPerServe != null) {
    const cost = costWords(row.saved, say);
    if (basis === 'last_known_lot_cost') {
      // Nothing on hand is priced (sold out, or only estimated stock): the
      // price is what it was last bought at, and how old that is (r36 gap 1).
      const day = boughtDay(row.saved.boughtAt);
      return {
        tone: 'ink',
        text: `${cost} a ${words.unit}, at what ${row.itemName ?? rowName(row)} last cost${day ? ` (bought ${day})` : ''}; nothing on hand has a price.`,
      };
    }
    return basis === 'invoice_lot_wac_partial'
      ? { tone: 'ink', text: `${cost} a ${words.unit}, from the ${words.stockWord} that have an invoice; some on hand have none yet.` }
      : { tone: 'ink', text: `${cost} a ${words.unit}` };
  }
  const item = row.itemName ?? rowName(row);
  if (basis === 'size_not_known') {
    return { tone: 'warn', text: `No price yet: your shelf doesn't say how much one ${row.itemUom ?? words.container} of ${item} holds.` };
  }
  if (basis === 'pack_size_not_known') {
    // The gateway names this for a volume line and for a weighed one. A
    // weighed line has no bottle to pour from: its way to a price is a good
    // the shelf counts by weight.
    const fix =
      row.unit === 'g' || row.unit === 'kg'
        ? 'Link the line to something your shelf counts by weight, in g or kg.'
        : `Link the line to ${words.pourFrom}.`;
    return {
      tone: 'warn',
      text: `No price: ${item} is counted ${countedHow(row.itemUom)}, and your shelf doesn't say what one holds. ${fix}`,
    };
  }
  const needs = weightNeeded(row);
  if (needs) {
    return {
      tone: 'warn',
      text: `No price yet: this line is ${measuredHow(row.unit)}, but ${item} is counted ${countedHow(row.itemUom)}. Say what ${needs === 'piece_grams' ? 'one weighs' : 'one ml of it weighs'}, and every ${words.thing} with ${item} is priced from that.`,
    };
  }
  if (basis === 'unit_mismatch') {
    return {
      tone: 'warn',
      text: `No price: this line is ${measuredHow(row.unit)}, but ${item} is counted ${countedHow(row.itemUom)}. Change the unit, or link the item it ${words.comesFrom}.`,
    };
  }
  // A delivery checked in at the door is costed only once it is verified
  // with its invoice or a price agreed with the supplier (r36 gap 12).
  return {
    tone: 'warn',
    text: `No price yet: nothing says what ${item} cost. It is priced once a delivery of it is verified with its invoice or an agreed price.`,
  };
}

function Note({ note }: { note: { tone: 'warn' | 'ink'; text: string } | null }) {
  if (!note) return null;
  return (
    <p className={`cl-rcp-note${note.tone === 'warn' ? ' cl-rcp-note-warn' : ''}`} data-tone={note.tone}>
      {note.text}
    </p>
  );
}

/**
 * A counted line in `each` in share form: its N as typed. Only `pieceText` puts a line there (fromServer seeds it
 * for a stored 1/N with no usable share; "Cost it" and the N box set it), never the live amount: the Amount box
 * sets only qtyText, so typing 0.25 can pass through 0.2 without the box turning into "1 of 5" under the cursor.
 */
export function shareOf(row: DraftRow): { text: string; n: number | null } | null {
  if (row.role !== 'stocked' || row.unit !== 'each') return null;
  return row.pieceText != null ? { text: row.pieceText, n: readPieceN(row.pieceText) } : null;
}

function amountWords(row: DraftRow): string {
  const q = rowQty(row);
  if (q === null) return '';
  // A share of a piece: "1 of 12 from one", the good's name beside it.
  const share = shareOf(row) ? pieceAmount(q) : null;
  if (share) return share;
  return amountWithUnit(q, row.unit);
}

/** Where a shelf item opens: its drawer on /inventory, with its cards and what is in it. */
export const goodHref = (inventoryId: string) => `/inventory?open=${encodeURIComponent(inventoryId)}`;

/**
 * A linked line leads to its good (founder /goal 2026-11-07: a drink, or a
 * dish, and its recipe lead to the goods in it, each with its cards and its
 * nutrition card). A router link, so an unsaved draft is kept (drafts.ts); a
 * plain link outside a router (a bare mount). A good that was archived or
 * deleted has no drawer to open, so it has no link.
 */
export function GoodLink({ row }: { row: DraftRow }) {
  const routed = useInRouterContext();
  if (row.role !== 'stocked' || !row.inventoryId || row.itemGone) return null;
  const to = goodHref(row.inventoryId);
  const label = `Open ${row.itemName ?? row.label} in inventory`;
  const props = { className: 'cl-rcp-good cl-focus', 'aria-label': label, 'data-testid': 'recipe-line-good' };
  return routed ? (
    <Link to={to} {...props}>
      Open in inventory
    </Link>
  ) : (
    <a href={to} {...props}>
      Open in inventory
    </a>
  );
}

/** A line as a staff member reads it: no inputs, no money, and no warning that is not theirs to act on. */
export function LineRowRead({ row, sayPct }: { row: DraftRow; sayPct?: (points: number) => string }) {
  const usable = usableWords(row, sayPct);
  return (
    <li className="cl-rcp-line" data-role={row.role} data-testid="recipe-line">
      <div className="cl-rcp-read">
        <span className="cl-num cl-rcp-amt">{amountWords(row)}</span>
        <span>
          {row.itemName ?? row.label}
          {row.itemName && row.label && row.label !== row.itemName ? (
            <span className="cl-dim"> · {row.label}</span>
          ) : null}
          {row.role === 'untracked' ? <span className="cl-dim"> · not counted</span> : null}
          {row.role === 'made' ? <span className="cl-dim"> · made in the house</span> : null}
          {usable ? <span className="cl-dim" data-testid="recipe-line-usable"> · {usable}</span> : null}
        </span>
        <GoodLink row={row} />
      </div>
    </li>
  );
}

/**
 * The weight a priced line went through, said under its price, with a way to
 * change it (r28 gap 7): a mistyped weight (600 g for one egg) otherwise shows
 * only as a price that looks wrong. The weight belongs to the good, so the
 * box says that every recipe with it is priced again.
 */
function WeighedNote({
  row,
  w,
  sayGrams,
  open,
  setOpen,
  onWeighed,
  thing,
}: {
  row: DraftRow;
  w: WeighedBy;
  sayGrams: SayGrams;
  open: boolean;
  setOpen: (open: boolean) => void;
  onWeighed?: (itemId: string, weights: StatedWeights) => void | Promise<void>;
  thing: string;
}) {
  const item = row.itemName ?? rowName(row);
  return (
    <>
      <p className="cl-rcp-note" data-testid="recipe-line-weighed">
        {weighedWords(w, item, sayGrams)}{' '}
        {open ? null : (
          <button
            type="button"
            className="cl-btn cl-focus"
            aria-label={`Change what one ${w.by === 'piece_grams' ? 'piece' : 'ml'} of ${item} weighs`}
            onClick={() => setOpen(true)}
          >
            Change
          </button>
        )}
      </p>
      {open ? (
        <>
          <p className="cl-rcp-note">{`A new weight prices every ${thing} with ${item} again.`}</p>
          <WeighBox
            itemId={row.inventoryId as string}
            item={item}
            needs={w.by}
            now={sayGrams(w.grams)}
            onCancel={() => setOpen(false)}
            onWeighed={async (itemId, weights) => {
              await onWeighed?.(itemId, weights);
              setOpen(false);
            }}
          />
        </>
      ) : null}
    </>
  );
}

/**
 * Where an editable line sits in the build order and how it moves (r111 drinks-g1):
 * a bartender puts the lines in the order they are poured. Move up and Move down
 * stay focusable at the ends (aria-disabled, not disabled), so focus is never
 * dropped when a line reaches the first or last place.
 */
export interface LineOrder {
  index: number;
  of: number;
  onMove: (by: -1 | 1) => void;
}

export default function LineRow({
  row,
  say,
  onChange,
  onRemove,
  order,
  kind,
  onWeighed,
  sayGrams = plainGrams,
  fresh = false,
}: {
  row: DraftRow;
  say: ((n: number) => string) | null;
  onChange: (patch: Partial<DraftRow>) => void;
  onRemove: () => void;
  /** The line's place in the build order; absent, no move controls are drawn. */
  order?: LineOrder;
  /** What the recipe is for; a dish's notes and examples say plate, not serve. */
  kind?: RecipeKind;
  /** Told when a weight this line waited for, or one it was priced through, is kept. */
  onWeighed?: (itemId: string, weights: StatedWeights) => void | Promise<void>;
  /** Writes a stated weight in the house's form. */
  sayGrams?: SayGrams;
  /** Just added by "Cost it": it enters (opacity and a 4 px rise), opens the shelf and takes focus on its N. */
  fresh?: boolean;
}) {
  const words = recipeWords(kind);
  const id = useId();
  const [picking, setPicking] = useState(fresh);
  const routed = useInRouterContext();

  // What the line cost a serve just before it was switched off, for 3 s, so the one tap can be undone.
  // After the 3 s the row keeps its room, unseen, until the line is edited again, so its going shifts nothing (r103 need 4).
  const [undo, setUndo] = useState<{ cost: number | null; saved: DraftRow['saved']; spent: boolean } | null>(null);
  const undoOpen = undo !== null && !undo.spent;
  useEffect(() => {
    if (!undoOpen) return;
    const t = setTimeout(() => setUndo((u) => (u ? { ...u, spent: true } : u)), 3000);
    return () => clearTimeout(t);
  }, [undoOpen]);
  const [reweighing, setReweighing] = useState(false);
  // An edit to the line itself (not the switch) ends the undo and its room.
  const edit = (patch: Partial<DraftRow>) => {
    setUndo(null);
    onChange(patch);
  };
  // The kept `saved` figure is for the amount the line had when it was switched off: once the amount, unit or link changes it is stale, and Undo would put back a cost for a different line.
  useEffect(() => setUndo(null), [row.qtyText, row.unit, row.inventoryId]);
  const stocked = row.role === 'stocked';
  // A made line draws a house-made mix: its amount and unit are edited here, what it is made from is not.
  const made = row.role === 'made';
  const qty = rowQty(row);
  const usableBad = stocked && rowUsable(row) === 'bad';
  const share = shareOf(row);
  // A fresh line takes focus on its N once it is drawn, after the shelf it opens has taken its own.
  const pieceRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (fresh) pieceRef.current?.focus();
  }, [fresh]);
  // Only a line that points at a good still on the shelf can open it. Only
  // house managers get this editable row; staff read `LineRowRead`, which
  // has no link, so a recipe line never offers staff the drawer. (Staff CAN open it
  // by `?open=`; the drawer withholds cost from them. Only the offer is gated.)
  const openHref = stocked && row.inventoryId && !row.itemGone ? inventoryHref(row.inventoryId) : null;

  const [added, setAdded] = useState<string | null>(null);
  const pick = (item: ShelfItem, said?: string) => {
    setAdded(said ?? null);
    onChange({
      inventoryId: item.id,
      itemName: item.name,
      itemKind: item.kind,
      itemUom: item.uom,
      itemGone: null,
      // Another good has its own usable share: the old good's does not follow the line, typed or held.
      usablePct: null,
      usableText: undefined,
      label: row.label.trim() ? row.label : item.name,
      saved: null,
    });
    setPicking(false);
  };

  const first = !order || order.index === 0;
  const last = !order || order.index === order.of - 1;
  const move = (by: -1 | 1) => {
    if (!order || (by < 0 ? first : last)) return;
    order.onMove(by);
  };
  // Alt+ArrowUp/Down moves the line while focus is anywhere in it, except a unit
  // select, where Alt+ArrowDown opens the list on Windows.
  const onKeyDown = (e: KeyboardEvent<HTMLLIElement>) => {
    if (!order || !e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    if ((e.target as HTMLElement).tagName === 'SELECT') return;
    e.preventDefault();
    move(e.key === 'ArrowUp' ? -1 : 1);
  };

  return (
    <li className={fresh ? 'cl-rcp-line cl-rcp-line--in' : 'cl-rcp-line'} data-role={row.role} data-testid="recipe-line" data-row={row.key} onKeyDown={onKeyDown}>
      <div className="cl-rcp-edit">
        <div className="cl-rcp-what">
          {stocked ? (
            <button
              type="button"
              className="cl-rcp-link cl-focus"
              data-linked={row.inventoryId ? 'true' : 'false'}
              onClick={() => setPicking((p) => !p)}
              aria-expanded={picking}
            >
              <Link2 size={12} aria-hidden />
              {row.inventoryId ? (
                <span>
                  {row.itemName ?? row.label}
                  <span className="cl-dim"> · {kindWords(row.itemKind)}</span>
                </span>
              ) : (
                <span>
                  {row.label.trim() ? `${row.label} · ` : ''}
                  <span style={{ textDecoration: 'underline' }}>link it to your shelf</span>
                </span>
              )}
            </button>
          ) : null}
          {made ? (
            <span className="cl-dim" data-testid="made-from">
              Made in the house: {row.componentName ?? row.label}
            </span>
          ) : stocked ? <GoodLink row={row} /> : (
            <>
              <label htmlFor={`${id}-label`} className="cl-sr">What it is</label>
              <input
                id={`${id}-label`}
                className="cl-field cl-focus"
                value={row.label}
                placeholder={words.notCountedPlaceholder}
                onChange={(e) => edit({ label: e.target.value })}
                style={{ width: '100%' }}
              />
              {row.inventoryId ? (
                <span className="cl-dim cl-rcp-kept" data-testid="kept-link">
                  Linked to {row.itemName ?? 'a shelf item'} until you save; saving a line that is not counted drops its link.
                </span>
              ) : null}
            </>
          )}
          {share ? (
            <span className="cl-rcp-piece" data-testid="recipe-piece">
              <label htmlFor={`${id}-piece`}>1 of</label>
              <input
                id={`${id}-piece`}
                className="cl-field cl-focus cl-num cl-rcp-qty"
                inputMode="numeric"
                value={share.text}
                placeholder="12"
                ref={pieceRef}
                aria-invalid={share.n === null}
                aria-describedby={share.n === null ? `${id}-piece-said` : undefined}
                onChange={(e) => {
                  const n = readPieceN(e.target.value);
                  edit({ pieceText: e.target.value, qtyText: n ? qtyText(1 / n) : '', storedQty: n ? 1 / n : null, saved: null });
                }}
              />
              <span>from one {row.itemName ?? 'piece'}</span>
              {share.n === null ? (
                <span id={`${id}-piece-said`} className="cl-sr">{PIECE_SAID}</span>
              ) : null}
            </span>
          ) : null}
          {openHref ? (
            routed ? (
              <Link to={openHref} className="cl-rcp-open cl-focus">Open in Inventory</Link>
            ) : (
              <a href={openHref} className="cl-rcp-open cl-focus">Open in Inventory</a>
            )

          ) : null}
        </div>

        {share ? null : (
          <>
            <label htmlFor={`${id}-qty`} className="cl-sr">Amount</label>
            <input
              id={`${id}-qty`}
              className="cl-field cl-focus cl-num cl-rcp-qty"
              inputMode="decimal"
              value={row.qtyText}
              placeholder="30"
              aria-invalid={qty === null}
              onChange={(e) => edit({ qtyText: e.target.value, storedQty: null, saved: null })}
            />
          </>
        )}

        <label htmlFor={`${id}-unit`} className="cl-sr">Unit</label>
        <select
          id={`${id}-unit`}
          className="cl-field cl-focus cl-rcp-unit"
          value={row.unit}
          aria-invalid={row.unit === ''}
          onChange={(e) => edit({ unit: e.target.value as RecipeUnit | '', saved: null })}
        >
          <option value="">unit</option>
          {unitChoices(words.units, row.unit).map((u) => (
            <option key={u} value={u}>{unitWord(u, rowQty(row))}</option>
          ))}
        </select>

        <button
          type="button"
          role="switch"
          aria-checked={stocked || made}
          disabled={made}
          className="cl-btn cl-focus cl-rcp-switch"
          data-on={stocked}
          onClick={() => {
            if (stocked) {
              setUndo({ cost: row.saved?.costPerServe ?? null, saved: row.saved, spent: false });
              onChange({ role: 'untracked', saved: null });
            } else {
              setUndo(null);
              onChange({ role: 'stocked', saved: null });
            }
          }}
        >
          {made ? 'Counted from the mix' : stocked ? 'Counted from the shelf' : 'Not counted'}
        </button>

        {order ? (
          <span className="cl-rcp-order">
            <button
              type="button"
              className="cl-btn cl-focus cl-rcp-move"
              data-move="up"
              aria-label={`Move ${rowName(row)} up`}
              aria-keyshortcuts="Alt+ArrowUp"
              aria-disabled={first}
              onClick={() => move(-1)}
            >
              <ArrowUp size={13} aria-hidden />
            </button>
            <button
              type="button"
              className="cl-btn cl-focus cl-rcp-move"
              data-move="down"
              aria-label={`Move ${rowName(row)} down`}
              aria-keyshortcuts="Alt+ArrowDown"
              aria-disabled={last}
              onClick={() => move(1)}
            >
              <ArrowDown size={13} aria-hidden />
            </button>
          </span>
        ) : null}

        <button
          type="button"
          className="cl-btn cl-focus cl-rcp-remove"
          aria-label={`Remove ${rowName(row)}`}
          onClick={onRemove}
        >
          <Trash2 size={13} aria-hidden />
        </button>
      </div>
      {stocked ? (
        <div className="cl-rcp-usable" data-testid="recipe-line-usable-box">
          <label htmlFor={`${id}-usable`}>Usable %</label>
          <input
            id={`${id}-usable`}
            className="cl-field cl-focus cl-num cl-rcp-usable-in"
            inputMode="decimal"
            value={row.usableText ?? usableBox(row.usablePct)}
            placeholder="all"
            aria-invalid={usableBad}
            aria-describedby={`${id}-usable-said`}
            onChange={(e) => edit({ usableText: e.target.value, saved: null })}
          />
          {/* One slot for the hint and the refusal, so a bad keystroke moves nothing below it. */}
          <span id={`${id}-usable-said`} aria-live="polite" className={usableBad ? 'cl-rcp-usable-bad' : 'cl-dim'}>
            {usableBad ? USABLE_BAD : 'Empty is all of it.'}
          </span>
        </div>
      ) : null}
      {picking ? (
        <ShelfPicker
          initial={row.inventoryId ? '' : row.label}
          onPick={pick}
          onClose={() => setPicking(false)}
          addFor={{ unit: row.unit, kind: kind ?? 'cocktail' }}
        />
      ) : null}
      {added ? (
        <p className="cl-rcp-note" role="status" data-testid="shelf-added">
          {added}
        </p>
      ) : null}
      <Note note={rowNote(row, say, words)} />
      {say && weightNeeded(row) && row.inventoryId ? (
        <WeighBox
          itemId={row.inventoryId}
          item={row.itemName ?? rowName(row)}
          needs={weightNeeded(row) as WeightNeeded}
          onWeighed={onWeighed}
        />
      ) : null}
      {say && weighedBy(row) && row.inventoryId ? (
        <WeighedNote
          row={row}
          w={weighedBy(row) as WeighedBy}
          sayGrams={sayGrams}
          open={reweighing}
          setOpen={setReweighing}
          onWeighed={onWeighed}
          thing={words.thing}
        />
      ) : null}
      {undo && !stocked ? (
        <p
          className="cl-rcp-undo"
          role="status"
          data-testid={undo.spent ? 'not-counted-undo-room' : 'not-counted-undo'}
          data-spent={undo.spent}
          aria-hidden={undo.spent}
        >
          {say && undo.cost != null
            ? `Not counted now: the cost drops by ${say(undo.cost)} a ${words.unit}.`
            : 'Not counted now: the cost no longer includes this line.'}{' '}
          <button
            type="button"
            className="cl-rcp-undo-btn cl-focus"
            tabIndex={undo.spent ? -1 : undefined}
            disabled={undo.spent}
            onClick={() => {
              onChange({ role: 'stocked', saved: undo.saved });
              setUndo(null);
            }}
          >
            Undo
          </button>
        </p>
      ) : null}
    </li>
  );
}
