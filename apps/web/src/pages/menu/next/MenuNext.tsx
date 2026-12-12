/**
 * `/menu` — ADR 0160 sec110 item 7: "a person can add and discard items."
 *
 * A new route, not a redesign of a shipping page, so it carries no
 * `mudavym_design_*` flag (App.tsx wires it directly — see that file's
 * comment on this route) and no `legacy` branch to preserve.
 *
 * WHAT THIS READS AND WRITES, both real, both wired in this build:
 *   GET   /menus/:restaurantId               the active menu and its lines
 *   PATCH /menus/:restaurantId/items/:id/discard   soft-remove one line
 *   PATCH /menus/items/:id                    change one line's glass or bottle
 *                                              price (owner or manager); on the
 *                                              current menu it moves the house's
 *                                              own price too, and the page says
 *                                              what happened (priceChangeNote)
 *   POST  /menus/items                        add one line (existing route;
 *                                              its tenant check was a real
 *                                              gap — see menus.service.ts —
 *                                              closed alongside this page).
 *                                              ADR 0193: a priced line also
 *                                              sets the linked wine's own
 *                                              price; the page says what
 *                                              happened (housePriceNote)
 *
 * MENUS KEPT (ADR 0193, menu versions, founder 2026-09-21): below the current
 * menu, every menu the house has read -- its source, its lines, when and by
 * whom -- with the current one and the last one used named, a form to read a
 * new one (optional cadence tag and date), and the owner's or manager's act
 * of making one current (`MenuVersions.tsx`). A blank price on a current
 * menu's line keeps the last known price and the line says so.
 *
 * LOCKED PRICES (ADR 0193 round 3, `LockedPrices.tsx`): every price the house
 * holds, grouped by whether its wine is on the current menu; choosing a menu
 * shows its plan first (`MenuPlan.tsx`), with a Keep switch on each price it
 * would change.
 *
 * WHAT THIS DOES NOT DO. `addMenuItem`'s DTO is the review-step shape
 * (name/producer/category/vintage/region/grape_variety/by_glass_price/
 * bottle_price) — the same fields the onboarding scanner's review screen
 * edits, so this form asks for exactly those and nothing invented. A house
 * with no active menu row (`menuId: null`) is told so, plainly, rather than
 * shown an empty add form that would 404 on submit.
 */

import { Fragment, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../../contexts/AuthContext';
import { addMenuItem, discardMenuItem, getMenu, listDiscardedMenuLines, restoreMenuItem, reviewMenuItem, setMenuLineSoldOut, getTillPrices, type ActiveMenu, type MenuLine, type TillPriceLine, type TillPrices } from '../../../services/api/menus';
import './menu-settle.css';
import { housePriceNote, priceChangeNote, type PriceChange } from './menu-price-note';
import { MenuSheetButton } from './MenuSheetButton';
import { MenuVersions, useKeptMenuName, useKeptMenuSource } from './MenuVersions';
import { MenuSourcePane } from './MenuSourcePane';
import { LockedPrices } from './LockedPrices';
import { MenuReprice } from './MenuReprice';
import { MenuTillCoverage } from './MenuTillCoverage';
import { MenuTillDraft } from './MenuTillDraft';
import { MenuEditDraft } from './MenuEditDraft';
import { useHouseCurrency } from './house-currency';
import { MenuChanges } from './MenuChanges';
import { formatMoney } from '@/lib/currency';
import { PrintedSizes } from './PrintedSizes';
import { optionsBeside } from './printed-options-words';
import { zoneUsable } from './menu-clock';
import { housePriceHint } from '@/lib/house-number';
import { Wordmark } from '@/components/mudavym';
import { isKitchenLine } from '../../../lib/firstProof';
import { lineStatusWords } from './menu-line-status';
import { CorrectBox, CorrectNote, correctDraftOf, planCorrection, type CorrectDraft } from './MenuLineCorrect';
import '../../cellar/next/cellar-next.css';
import './menu-rows.css';
import { MenuGuestLink } from './MenuGuestLink';

const EM = '—';

/** Where a line's marks come from, said plainly: a scan's marks were read, a file's were typed in the file. */
function marksNote(source: string | undefined): string {
  return source === 'scan' ? 'as read from the scan, check them on the menu' : 'as printed on the menu';
}

/**
 * Whether a line on the current menu is a dish (a kitchen line): the gateway's
 * own word when it sends one (menu-line-view.ts isKitchenLine), else the same
 * test here. A kitchen line stays on the menu and is carried nowhere (#1085);
 * the page sets it apart from the drinks instead of listing a dessert among
 * the wines (menu walk 2026-11-11).
 */
export function isKitchenMenuLine(line: MenuLine): boolean {
  if (typeof line.kitchen_line === 'boolean') return line.kitchen_line;
  return isKitchenLine({
    category: line.category,
    rawText: null,
    name: line.name,
    producer: line.producer,
    vintage: line.vintage,
    region: line.region,
    grapeVariety: line.grape_variety,
  });
}

/**
 * Money, in the HOUSE's own reporting currency — never a hardcoded `$`.
 *
 * Three production houses (Meyhouse, Kadikoy) bill in TRY, not dollars
 * (`check_money_states_its_currency.py`). `formatMoney` (lib/currency.ts) is
 * the same refusal-shaped formatter `rc2-format.ts`'s `fmtMoney` wraps for
 * receipts: a null/unrecorded currency prints the number with "(currency not
 * recorded)" rather than assuming one.
 */
/**
 * r112 menu-g3: "The till rang 220 on 14 of 15 sales since 19 Nov; the menu says 210".
 * Never "wrong": the till and the menu are both said, and nothing is written.
 */
export function tillWords(t: TillPrices | undefined, lineId: string): string | null {
  if (!t || t.exponent === null) return null;
  const hit: TillPriceLine | undefined = t.lines.find((l) => l.menuItemId === lineId);
  if (!hit) return null;
  const major = (minor: number) => formatMoney(minor / 10 ** (t.exponent as number), t.currency);
  // r113 menu-r113-7: the house's day, never the browser's; said when the device's clock had to stand in.
  const zone = zoneUsable(t.timezone) ? t.timezone : null;
  const since = `${new Date(hit.firstSale).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(zone ? { timeZone: zone } : {}) })}${zone ? '' : " on this device's clock"}`;
  const read = t.said ? ` (${t.said})` : '';
  return `The till rang ${major(hit.tillMinor)} on ${hit.sales} of ${hit.of} sales since ${since}${read}; the menu says ${major(hit.menuMinor)}.`;
}

function money(v: number | null, currency: string | null): string {
  if (v === null) return EM;
  return formatMoney(v, currency);
}


/**
 * The gateway's own sentence for a failed call (it throws typed errors that
 * carry words), or null when it sent none: a dropped connection or a bare 500
 * has no sentence of the gateway's, and the caller then says it its own way.
 */
function gatewaySaid(e: unknown): string | null {
  const said = (e as { response?: { data?: { message?: unknown } } } | null)?.response?.data?.message;
  if (typeof said !== 'string' || !said.trim() || said.trim() === 'Internal server error') return null;
  return said.trim();
}

/** A failed call's words for a sentence: the gateway's, or "could not be reached" for a dropped connection, never the transport's "Network Error". */
/** r112 menu-g1: a mark is live until its end; a past or missing end is no mark. */
export function soldOutNow(until: string | null | undefined, now: number = Date.now()): boolean {
  if (!until) return false;
  const t = Date.parse(until);
  return Number.isFinite(t) && t > now;
}

function failWords(e: unknown, none: string): string {
  const sent = e as { code?: unknown; response?: unknown; message?: unknown } | null;
  if (sent?.code === 'ERR_NETWORK' && !sent.response) return 'Mudavym could not be reached just now.';
  return e instanceof Error ? e.message : none;
}

function useActiveMenu(restaurantId: string | null) {
  const queryClient = useQueryClient();
  const key = ['menu', 'active', restaurantId] as const;

  const q = useQuery({
    queryKey: key,
    enabled: Boolean(restaurantId),
    queryFn: () => getMenu(restaurantId as string),
  });

  // A discarded line leaves at once, before the gateway answers (no exit hold, no wait):
  // the page's own copy drops it on click, the read confirms after, and a failure puts
  // the row back where it was (DD-r103-7, r110 menu-4).
  //
  // Two discards can be in flight at once (the row leaves at click, so the next is easy), and
  // react-query's per-call callbacks and `isError` follow only the latest `mutate`. So a failure
  // puts back only ITS line, at its old place in the current copy (never a whole earlier snapshot,
  // which would bring back a line another discard already took off), and is kept per line here
  // (r110 review R5).
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  const [failedDiscards, setFailedDiscards] = useState<ReadonlyMap<string, { name: string; error: unknown }>>(new Map());
  const discardKey = ['menu', 'discard', restaurantId] as const;
  const discard = useMutation({
    mutationKey: discardKey,
    mutationFn: (itemId: string) => discardMenuItem(restaurantId as string, itemId),
    onMutate: async (itemId: string) => {
      await queryClient.cancelQueries({ queryKey: key });
      const items = queryClient.getQueryData<ActiveMenu>(key)?.items ?? [];
      const at = items.findIndex((l) => l.id === itemId);
      const taken = at >= 0 ? items[at] : null;
      queryClient.setQueryData(key, (old: ActiveMenu | undefined) =>
        old ? { ...old, items: old.items.filter((l) => l.id !== itemId) } : old,
      );
      setPendingIds((p) => new Set(p).add(itemId));
      setFailedDiscards((f) => {
        const next = new Map(f);
        next.delete(itemId);
        return next;
      });
      return { taken, at };
    },
    onError: (err, itemId, ctx) => {
      const taken = ctx?.taken;
      if (taken) {
        queryClient.setQueryData(key, (old: ActiveMenu | undefined) => {
          if (!old || old.items.some((l) => l.id === itemId)) return old;
          const items = [...old.items];
          items.splice(Math.min(Math.max(ctx.at, 0), items.length), 0, taken);
          return { ...old, items };
        });
      }
      setFailedDiscards((f) => new Map(f).set(itemId, { name: taken?.name ?? 'That line', error: err }));
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['menu', 'discarded', restaurantId] });
      // The kept list counts this menu's lines too: it reads again, or it keeps saying the old count (r104 walk).
      void queryClient.invalidateQueries({ queryKey: ['menu', 'versions'] });
      // The till's sentences sit beside the menu's lines: a line that left takes its sentence with it.
      void queryClient.invalidateQueries({ queryKey: ['menu', 'till-prices', restaurantId] });
    },
    onSettled: async (_data, _err, itemId) => {
      setPendingIds((p) => {
        const next = new Set(p);
        next.delete(itemId);
        return next;
      });
      // The read confirms once, when the last discard has answered: an earlier read would bring back a
      // line whose own discard is still on its way. This one is still counted as in flight here.
      if (queryClient.isMutating({ mutationKey: discardKey }) <= 1) await queryClient.invalidateQueries({ queryKey: key });
    },
  });

  const add = useMutation({
    mutationFn: (fields: {
      name: string
      producer?: string
      category?: string
      vintage?: string
      region?: string
      grape_variety?: string
      by_glass_price?: number
      bottle_price?: number
    }) => {
      if (!q.data?.menuId) throw new Error('No active menu to add to');
      return addMenuItem(q.data.menuId, fields);
    },
    onSuccess: () => {
      // The kept list counts this menu's lines too: an added line moves its count, as a discard does.
      void queryClient.invalidateQueries({ queryKey: ['menu', 'versions'] });
      void queryClient.invalidateQueries({ queryKey: ['menu', 'till-prices', restaurantId] });
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });

  return { q, discard, add, pendingIds, failedDiscards };
}

function AddItemForm({ onAdd, adding, error, canPrice }: {
  // The reset callback fires only on a SUCCESSFUL add. Clearing the form at
  // submit time (the prior behaviour) threw the person's typed entry away on
  // a failed POST, with no way to recover it — "a draft is not sent" cuts
  // both ways: a failure must not erase it either.
  onAdd: (
    fields: { name: string; category?: string; by_glass_price?: number; bottle_price?: number },
    opts: { onSuccess: () => void },
  ) => void
  adding: boolean
  error: string | null
  /**
   * Whether this person may put a price on the menu. The gateway refuses a
   * priced add from staff ("Only managers and owners can put a price on the
   * current menu"), so staff are not handed boxes that can only be refused
   * (r21 production-build walk).
   */
  canPrice: boolean
}) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [byGlass, setByGlass] = useState('');
  const [bottle, setBottle] = useState('');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onAdd(
      {
        name: name.trim(),
        category: category.trim() || undefined,
        by_glass_price: canPrice && byGlass ? Number(byGlass) : undefined,
        bottle_price: canPrice && bottle ? Number(bottle) : undefined,
      },
      {
        onSuccess: () => {
          setName('');
          setCategory('');
          setByGlass('');
          setBottle('');
        },
      },
    );
  };

  return (
    <form onSubmit={submit} className="cl-row-controls" data-testid="menu-add-form">
      <label className="cl-dim" style={{ fontSize: 12 }} htmlFor="menu-add-name">
        Name
      </label>
      <input
        id="menu-add-name"
        className="cl-field cl-focus mdv-touch-field"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="What's on the menu"
        style={{ minWidth: 180 }}
      />
      <label className="cl-dim" style={{ fontSize: 12 }} htmlFor="menu-add-category">
        Section
      </label>
      <input
        id="menu-add-category"
        className="cl-field cl-focus mdv-touch-field"
        value={category}
        onChange={(e) => setCategory(e.target.value)}
        placeholder="e.g. Reds"
        style={{ width: 120 }}
      />
      {canPrice ? (
        <>
          <label className="cl-dim" style={{ fontSize: 12 }} htmlFor="menu-add-glass">
            Glass
          </label>
          <input
            id="menu-add-glass"
            className="cl-field cl-focus cl-num mdv-touch-field"
            type="number"
            min={0}
            step="0.01"
            value={byGlass}
            onChange={(e) => setByGlass(e.target.value)}
            style={{ width: 80 }}
          />
          <label className="cl-dim" style={{ fontSize: 12 }} htmlFor="menu-add-bottle">
            Bottle
          </label>
          <input
            id="menu-add-bottle"
            className="cl-field cl-focus cl-num mdv-touch-field"
            type="number"
            min={0}
            step="0.01"
            value={bottle}
            onChange={(e) => setBottle(e.target.value)}
            style={{ width: 80 }}
          />
        </>
      ) : null}
      <button type="submit" className="cl-btn cl-focus mdv-touch" disabled={adding || !name.trim()}>
        {adding ? 'Adding…' : 'Add to menu'}
      </button>
      {error ? (
        <span role="alert" className="cl-said" style={{ fontSize: 12 }}>
          {error}
        </span>
      ) : null}
      {canPrice ? null : (
        <span className="cl-said" data-testid="menu-add-unpriced" style={{ fontSize: 12 }}>
          A line added here stands on the menu with no price; an owner or a manager sets it.
        </span>
      )}
    </form>
  );
}

/**
 * A price as the edit box starts it: the number the line holds, in the house's
 * form ("45,50" in a lira house, which the gateway's parseMenuPrice reads), or
 * empty. It was `String(v)`, so a lira owner opened "45.5" (r23 walk).
 */
function priceText(v: number | null, currency: string | null): string {
  return v === null || v === undefined ? '' : housePriceHint(v, currency);
}

/**
 * Why an add was refused, in the gateway's words ("Only managers and owners
 * can put a price on the current menu…"), never "Request failed with status
 * code 403". Not refusalOf: its 403 line is about changing a price.
 */
function addRefusal(err: unknown): string {
  const m = (err as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  if (typeof m === 'string' && m) return m;
  if (Array.isArray(m) && m.length) return String(m[0]);
  return failWords(err, 'no reason given');
}

/** The gateway's own words for a refusal, never a bare status. */
function refusalOf(err: unknown): string {
  const e = err as { response?: { status?: number; data?: { message?: unknown } }; message?: string };
  if (e?.response?.status === 403) return 'only an owner or a manager can change a price';
  const m = e?.response?.data?.message;
  if (typeof m === 'string' && m) return m;
  if (Array.isArray(m) && m.length) return String(m[0]);
  return e?.message || 'no reason was given';
}

/** The glass and bottle boxes of a line being re-priced. Empty keeps the price. */
interface PriceDraft {
  glass: string
  bottle: string
}

function MenuRow({ line, currency, onDiscard, discarding, isNew = false, testId = 'menu-row', showSection = true, edit, correct, soldOut, till, tillPick }: {
  line: MenuLine
  /** False when a sub-heading above the rows already says the section: the Section column would repeat it (r111 menu-r111-7). */
  showSection?: boolean
  /** r112 menu-g3: the sentence of what the till rang, when it differs from every printed price. */
  till?: string | null
  /** r113 menu-g2: the tick that puts this line's till price into a new draft; absent for staff. */
  tillPick?: { checked: boolean; onToggle: () => void } | null
  /** The line was discarded and is fading out before it is removed. */
  /** The line arrived after the list was first shown: it inks in (160 ms, no wash). */
  isNew?: boolean
  currency: string | null
  testId?: string
  /** Absent for a member who may not discard (ADR 0358 D2: owner or manager only). */
  onDiscard?: () => void
  discarding: boolean
  /** Absent for a member who may not change a price (owner or manager only, as the gateway checks). */
  edit?: {
    open: boolean
    saving: boolean
    onOpen: () => void
    onCancel: () => void
    onSave: (draft: PriceDraft) => void
  }
  /**
   * r112 menu-g1: "Sold out today", for every role. `live` while the mark has not ended;
   * the row then dims (160 ms, the pending-discard dim's curve; instant under reduced motion).
   */
  soldOut?: { live: boolean; saving: boolean; onToggle: () => void }
  /** Absent for a member who may not correct a line (owner or manager only). Name and section, in the row. */
  correct?: {
    open: boolean
    saving: boolean
    onOpen: () => void
    onCancel: () => void
    onSave: (draft: CorrectDraft) => void
  }
}) {
  const [draft, setDraft] = useState<PriceDraft>({ glass: priceText(line.by_glass_price, currency), bottle: priceText(line.bottle_price, currency) });
  const editing = !!edit?.open;
  const [cdraft, setCdraft] = useState<CorrectDraft>(correctDraftOf(line));
  const correcting = !!correct?.open;
  const firstCorrect = useRef<HTMLInputElement>(null);
  const correctButton = useRef<HTMLButtonElement>(null);
  const wasCorrecting = useRef(correcting);
  // The same hand-back as the price boxes: the cursor goes in on open and returns to "Correct" on close.
  useEffect(() => {
    if (correcting && !wasCorrecting.current) firstCorrect.current?.focus();
    if (!correcting && wasCorrecting.current) {
      const lost = !document.activeElement || document.activeElement === document.body;
      if (lost) correctButton.current?.focus();
    }
    wasCorrecting.current = correcting;
  }, [correcting]);
  const cancelCorrect = () => {
    setCdraft(correctDraftOf(line));
    correct?.onCancel();
  };
  const onCorrectKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (correct && !correct.saving) correct.onSave(cdraft);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (!correct?.saving) cancelCorrect();
    }
  };
  const cplan = correcting ? planCorrection(line, cdraft, isKitchenMenuLine(line)) : null;
  // r115: the row shows a price in its Glass or Bottle cell, or in its printed sizes (two or more).
  const showsPrice =
    (line.by_glass_price !== null && line.by_glass_price !== undefined) ||
    (line.bottle_price !== null && line.bottle_price !== undefined) ||
    (line.printed_sizes?.length ?? 0) >= 2;
  const options = optionsBeside(line.printed_options, showsPrice, currency);
  const firstBox = useRef<HTMLInputElement>(null);
  const changeButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(editing);
  // r26: the boxes are not a <form> (they sit in two table cells), so Enter did
  // nothing (r24 walk). Opening puts the cursor in the first box; closing (saved,
  // cancelled, Escape) gives it back to "Change price" instead of dropping it on
  // the page, so a keyboard user stays on the line they were changing.
  useEffect(() => {
    if (editing && !wasEditing.current) firstBox.current?.focus();
    if (!editing && wasEditing.current) {
      const lost = !document.activeElement || document.activeElement === document.body;
      if (lost) changeButton.current?.focus();
    }
    wasEditing.current = editing;
  }, [editing]);
  const cancel = () => {
    setDraft({ glass: priceText(line.by_glass_price, currency), bottle: priceText(line.bottle_price, currency) });
    edit?.onCancel();
  };
  // Enter saves what both boxes hold, Escape puts both back and closes: the
  // same two keys as every other price box on /menu (the add form and the lock
  // forms submit on Enter; the lock forms close on Escape). A key pressed while
  // an input method is composing belongs to that method, not to the page.
  const onBoxKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (edit && !edit.saving) edit.onSave(draft);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (!edit?.saving) cancel();
    }
  };
  const box = (kind: 'glass' | 'bottle') => (
    <input
      ref={kind === 'glass' ? firstBox : undefined}
      className="cl-field cl-focus cl-num mdv-touch-field"
      inputMode="decimal"
      enterKeyHint="done"
      aria-label={`${kind === 'glass' ? 'Glass' : 'Bottle'} price of ${line.name}`}
      data-testid={`menu-price-${kind}`}
      value={draft[kind]}
      placeholder="keep"
      onChange={(e) => setDraft((d) => ({ ...d, [kind]: e.target.value }))}
      onKeyDown={onBoxKey}
      style={{ width: 80 }}
    />
  );
  return (
    <tr
      data-testid={testId}
      className="mdv-row"
      data-state={discarding ? 'pending' : undefined}
      data-new={isNew ? 'true' : undefined}
      data-sold-out={soldOut?.live ? 'true' : undefined}
    >
      <td>
        {correcting ? (
          <>
            <CorrectBox line={line} field="name" value={cdraft.name} onChange={(v) => setCdraft((d) => ({ ...d, name: v }))} onKeyDown={onCorrectKey} inputRef={firstCorrect} />
            {showSection ? null : (
              <CorrectBox line={line} field="category" value={cdraft.category} onChange={(v) => setCdraft((d) => ({ ...d, category: v }))} onKeyDown={onCorrectKey} />
            )}
            {cplan ? <CorrectNote plan={cplan} /> : null}
          </>
        ) : (
          <>
            {line.name}
            {till ? (
              <span className="cl-note mdv-line-desc mdv-settle" data-testid="menu-till-price">
                {till}
              </span>
            ) : null}
            {till && tillPick ? (
              <label className="cl-note" style={{ display: 'flex', gap: 6, alignItems: 'center', minHeight: 44, fontSize: 12 }}>
                <input type="checkbox" checked={tillPick.checked} onChange={tillPick.onToggle} data-testid="menu-till-pick" />
                Use the till&apos;s price in a new draft
              </label>
            ) : null}
            {/* r111 menu-g3: the name in the menu's second printed language, at 12 px. */}
            {line.printed_name_alt ? (
              <span className="cl-note mdv-line-desc" title={line.printed_name_alt} data-testid="menu-line-name-alt">
                {line.printed_name_alt}
              </span>
            ) : null}
        {/* r108 menu-g10: what the menu prints beside the line, in one line. */}
        {line.description ? (
          <span className="cl-note mdv-line-desc" title={line.description} data-testid="menu-line-description">
            {line.description}
          </span>
        ) : null}
        {/* r113 menu-g2b: the options the menu prints, read-only, in one line. r115: a delta only
            beside a price this row shows (ADR 0403 item 5), else the labels alone. */}
        {options ? (
          <span className="cl-note mdv-line-desc" data-testid="menu-line-options">
            {options}
          </span>
        ) : null}
        {line.printed_marks && line.printed_marks.length > 0 ? (
          // A scan's marks come from the same read as its line text, so nothing
          // outside the read checked them: say "as read", not "as printed".
          <span className="mdv-line-marks" aria-label={`Marks ${marksNote(line.source)}: ${line.printed_marks.join(', ')}`} data-testid="menu-line-marks">
            {line.printed_marks.map((m) => (
              <span key={m} className="cl-chip" title={marksNote(line.source)}>
                {m}
              </span>
            ))}
            <span className="cl-note">{marksNote(line.source)}</span>
          </span>
        ) : null}
          </>
        )}
        <PrintedSizes sizes={line.printed_sizes} currency={currency} />
      </td>
      {showSection ? (
        <td className="cl-dim">
          {correcting ? (
            <CorrectBox line={line} field="category" value={cdraft.category} onChange={(v) => setCdraft((d) => ({ ...d, category: v }))} onKeyDown={onCorrectKey} />
          ) : (
            (line.category ?? EM)
          )}
        </td>
      ) : null}
      <td className="cl-dim">{[line.producer, line.region].filter(Boolean).join(', ') || EM}</td>
      <td className="cl-num" data-label="Glass">{editing ? box('glass') : money(line.by_glass_price, currency)}</td>
      <td className="cl-num" data-label="Bottle">{editing ? box('bottle') : money(line.bottle_price, currency)}</td>
      <td>
        {(() => {
          const s = lineStatusWords(line);
          return (
            <>
              <span className="cl-chip" data-seal={s.sealed ? 'true' : 'false'} title={s.why ?? undefined} data-testid="menu-line-status">
                {s.words}
              </span>
              {s.noteShown && s.why ? (
                <span className="cl-note" style={{ display: 'block' }} data-testid="menu-line-status-why">
                  {s.why}
                </span>
              ) : null}
            </>
          );
        })()}
        {line.price_flag ? (
          <span className="cl-note" style={{ display: 'block' }} data-testid="menu-price-flag" title={line.price_flag_note ?? undefined}>
            {line.price_flag_note ?? 'A blank price kept the last known one.'}
          </span>
        ) : null}
      </td>
      <td className="mdv-acts" style={{ whiteSpace: 'nowrap' }}>
        {correct && correcting ? (
          <>
            <button
              type="button"
              className="cl-btn cl-focus"
              disabled={correct.saving}
              onClick={() => correct.onSave(cdraft)}
              data-testid="menu-correct-save"
            >
              {correct.saving ? 'Saving…' : 'Save'}
            </button>{' '}
            <button type="button" className="cl-btn cl-focus" disabled={correct.saving} onClick={cancelCorrect}>
              Cancel
            </button>
          </>
        ) : edit && editing ? (
          <>
            <button
              type="button"
              className="cl-btn cl-focus"
              disabled={edit.saving}
              onClick={() => edit.onSave(draft)}
              data-testid="menu-price-save"
            >
              {edit.saving ? 'Saving…' : 'Save price'}
            </button>{' '}
            <button
              type="button"
              className="cl-btn cl-focus"
              disabled={edit.saving}
              onClick={cancel}
            >
              Cancel
            </button>
          </>
        ) : edit ? (
          <>
            <button
              ref={changeButton}
              type="button"
              className="cl-btn cl-focus"
              onClick={() => {
                setDraft({ glass: priceText(line.by_glass_price, currency), bottle: priceText(line.bottle_price, currency) });
                edit.onOpen();
              }}
              aria-label={`Change the price of ${line.name}`}
              data-testid="menu-price-edit"
            >
              Change price
            </button>{' '}
          </>
        ) : null}
        {correct && !correcting && !editing ? (
          <>
            <button
              ref={correctButton}
              type="button"
              className="cl-btn cl-focus"
              onClick={() => {
                setCdraft(correctDraftOf(line));
                correct.onOpen();
              }}
              aria-label={`Correct the name or section of ${line.name}`}
              data-testid="menu-correct-open"
            >
              Correct
            </button>{' '}
          </>
        ) : null}
        {soldOut && !editing && !correcting ? (
          <>
            <button
              type="button"
              className="cl-btn cl-focus mdv-sold-out"
              aria-pressed={soldOut.live}
              disabled={soldOut.saving}
              onClick={soldOut.onToggle}
              aria-label={soldOut.live ? `Put ${line.name} back on today` : `Mark ${line.name} sold out today`}
              data-testid="menu-sold-out-toggle"
            >
              {soldOut.live ? 'Back on' : 'Sold out today'}
            </button>{' '}
          </>
        ) : null}
        {onDiscard && !editing && !correcting ? (
        <button
          type="button"
          className="cl-btn cl-focus"
          disabled={discarding}
          onClick={onDiscard}
          aria-label={`Discard ${line.name}`}
          data-testid="menu-discard-button"
        >
          {discarding ? 'Discarding…' : 'Discard'}
        </button>
        ) : null}
      </td>
    </tr>
  );
}

/**
 * The menu's lines under its own sections (r108 menu-g14): the gateway sends
 * them in the printed order, and each section is listed where it first
 * appears, its lines in that order. A line with no section is its own group,
 * "No section". Nothing is sorted by name.
 */
export function sectionGroups<T extends { category: string | null }>(lines: T[]): Array<{ section: string | null; lines: T[] }> {
  const groups: Array<{ section: string | null; lines: T[] }> = [];
  const at = new Map<string | null, number>();
  for (const l of lines) {
    const key = l.category && l.category.trim() ? l.category : null;
    let i = at.get(key);
    if (i === undefined) {
      i = groups.length;
      at.set(key, i);
      groups.push({ section: key, lines: [] });
    }
    groups[i].lines.push(l);
  }
  return groups;
}

export default function MenuNext() {
  const { activeRestaurantId, loading: authLoading, activeRole, user } = useAuth();
  // Choosing the current menu is an owner's or a manager's (ADR 0193); the
  // gateway refuses anyone else regardless of what this page offers.
  const role = (activeRole ?? user?.role ?? null) as string | null;
  const canManage = role === 'owner' || role === 'manager';
  const { q, discard, add, pendingIds, failedDiscards } = useActiveMenu(activeRestaurantId);
  // r112 menu-g3: read-only, an owner's or a manager's. What the till rang is the house's sales, which staff
  // do not see (ROLE_POLICY, reading-data-classes.ts), so staff do not ask; the gateway refuses them too.
  const tillQ = useQuery({
    queryKey: ['menu', 'till-prices', activeRestaurantId],
    queryFn: () => getTillPrices(activeRestaurantId as string),
    enabled: Boolean(activeRestaurantId) && canManage,
    staleTime: 10 * 60_000,
    retry: false,
  });
  const queryClient = useQueryClient();
  // r113 menu-g2: the lines ticked to take the till's price in a new draft. Nothing is pre-ticked.
  const [tillPicked, setTillPicked] = useState<Set<string>>(() => new Set());
  const toggleTillPick = (id: string) =>
    setTillPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // Lines already shown. A line that turns up later is new: it enters and
  // inks in, and stays marked so a later render does not cancel the animation.
  // The first list, and a change of house, animate nothing.
  const seen = useRef<{ house: string | null; ids: Set<string>; fresh: Set<string> } | null>(null);
  if (q.data) {
    if (!seen.current || seen.current.house !== activeRestaurantId) {
      seen.current = { house: activeRestaurantId, ids: new Set(q.data.items.map((l) => l.id)), fresh: new Set() };
    } else {
      for (const l of q.data.items) {
        if (!seen.current.ids.has(l.id)) {
          seen.current.ids.add(l.id);
          seen.current.fresh.add(l.id);
        }
      }
    }
  }
  const fresh = seen.current?.fresh ?? null;
  const currency = useHouseCurrency(activeRestaurantId);
  // The menu is named the way the kept list names it, not by the name the gateway stored (r104 menu-7, F4).
  const kept = useKeptMenuName(q.data?.menuId ?? null);
  const keptSource = useKeptMenuSource(q.data?.menuId ?? null);
  const [sourceOpen, setSourceOpen] = useState(false);
  // The line just taken off, until the next discard or a restore: its way back (r107 menu-4).
  // It carries the house it was taken off in: the page stays mounted across a house switch.
  const [offList, setOffList] = useState<{ id: string; name: string; house: string | null } | null>(null);
  const houseNow = useRef(activeRestaurantId);
  houseNow.current = activeRestaurantId;
  const offHere = offList && offList.house === activeRestaurantId ? offList : null;
  const [backSaid, setBackSaid] = useState<{ tone: 'alert' | 'said'; text: string } | null>(null);
  const [putting, setPutting] = useState(false);
  // On a phone the cards run long: the line taken off could be the fourth, and this sentence sits above
  // them, 500 px out of sight (r107 walk finding 2). It comes into view with an instant jump, never a
  // glide: nothing animates (ADR 0112), and no timer ends it.
  const offSaid = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    const el = offSaid.current;
    if (offList && el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, [offList]);
  // The lines taken off, read from the gateway: the way back after a reload (r110 menu-4).
  const taken = useQuery({
    queryKey: ['menu', 'discarded', activeRestaurantId],
    enabled: Boolean(activeRestaurantId) && canManage,
    queryFn: () => listDiscardedMenuLines(activeRestaurantId as string),
  });
  const putBack = async (off: { id: string; name: string; house: string | null }) => {
    setPutting(true);
    setBackSaid(null);
    // Only this line's way back is cleared when it settles: another line may have been taken off since.
    // And a sentence about a house is said only while that house is the one on the page.
    const here = () => houseNow.current === off.house;
    try {
      await restoreMenuItem(off.house as string, off.id);
      setOffList((cur) => (cur?.id === off.id ? null : cur));
      if (here()) setBackSaid({ tone: 'said', text: `${off.name} is back on the menu.` });
      void queryClient.invalidateQueries({ queryKey: ['menu', 'versions'] });
      void queryClient.invalidateQueries({ queryKey: ['menu', 'discarded', off.house] });
      await queryClient.invalidateQueries({ queryKey: ['menu', 'active', off.house] });
    } catch (err) {
      if (here()) setBackSaid({ tone: 'alert', text: gatewaySaid(err) ?? `${off.name} was not put back. Nothing was changed.` });
    } finally {
      setPutting(false);
    }
  };
  const [pricing, setPricing] = useState<{ id: string; saving: boolean } | null>(null);
  const [correcting, setCorrecting] = useState<{ id: string; saving: boolean } | null>(null);
  const [correctNote, setCorrectNote] = useState<{ lineId: string; tone: 'alert' | 'said'; text: string } | null>(null);
  const [priceNote, setPriceNote] = useState<{ lineId: string; tone: 'alert' | 'said'; text: string } | null>(null);
  // r112 menu-g1: the line being marked or put back, and what the gateway said about it.
  const [soldSaving, setSoldSaving] = useState<string | null>(null);
  const [soldNote, setSoldNote] = useState<{ lineId: string; tone: 'alert' | 'said'; text: string } | null>(null);
  const toggleSoldOut = async (line: MenuLine, live: boolean) => {
    if (!activeRestaurantId) return;
    setSoldSaving(line.id);
    setSoldNote(null);
    try {
      const r = await setMenuLineSoldOut(activeRestaurantId, line.id, !live);
      setSoldNote({ lineId: line.id, tone: 'said', text: `${line.name}: ${r.said}` });
      await queryClient.invalidateQueries({ queryKey: ['menu', 'active', activeRestaurantId] });
    } catch (err) {
      setSoldNote({ lineId: line.id, tone: 'alert', text: `${line.name} was not changed (${failWords(err, 'no reason given')}).` });
    } finally {
      setSoldSaving(null);
    }
  };
  const lines = q.data?.items ?? [];
  // One price changed at a time, field by field (the gateway corrects one field
  // per call), and the menu is read again after, so the row shows what was stored.
  const savePrices = async (line: MenuLine, draft: PriceDraft) => {
    setPricing({ id: line.id, saving: true });
    const changes: PriceChange[] = [];
    const fields = [
      { kind: 'bottle' as const, field: 'bottle_price' as const, typed: draft.bottle.trim(), had: priceText(line.bottle_price, currency) },
      { kind: 'glass' as const, field: 'by_glass_price' as const, typed: draft.glass.trim(), had: priceText(line.by_glass_price, currency) },
    ];
    for (const f of fields) {
      if (f.typed === '' || f.typed === f.had) continue;
      try {
        const r = await reviewMenuItem(line.id, f.field, f.typed);
        const stored = Number(r.newValue);
        changes.push({ kind: f.kind, shown: Number.isFinite(stored) ? money(stored, currency) : r.newValue, result: r });
      } catch (err) {
        changes.push({ kind: f.kind, shown: f.typed, result: { refused: refusalOf(err) } });
      }
    }
    const dish = isKitchenMenuLine(line);
    const note =
      changes.length === 0
        ? { tone: 'said' as const, text: `${line.name}: no price was changed.` }
        : priceChangeNote(line.name, dish, changes, (n) => money(n, currency));
    setPriceNote(note ? { lineId: line.id, ...note } : null);
    const refused = changes.some((c) => 'refused' in c.result);
    setPricing(refused ? { id: line.id, saving: false } : null);
    if (changes.some((c) => !('refused' in c.result))) {
      // The till's sentence compares with the price just stored: it reads again, or it keeps saying the old gap.
      void queryClient.invalidateQueries({ queryKey: ['menu', 'till-prices', activeRestaurantId] });
      await queryClient.invalidateQueries({ queryKey: ['menu', 'active', activeRestaurantId] });
    }
  };
  // Name and section go through the same PATCH, one field per call, and the menu is read again after.
  // A refusal stops the rest and says the gateway's own words; the row then shows what is stored.
  const saveCorrection = async (line: MenuLine, draft: CorrectDraft) => {
    const plan = planCorrection(line, draft, isKitchenMenuLine(line));
    if (plan.refused) {
      setCorrectNote({ lineId: line.id, tone: 'alert', text: plan.refused });
      return;
    }
    if (plan.changes.length === 0) {
      setCorrecting(null);
      return;
    }
    setCorrecting({ id: line.id, saving: true });
    let failed: string | null = null;
    let saved = 0;
    for (const c of plan.changes) {
      try {
        await reviewMenuItem(line.id, c.field, c.value);
        saved += 1;
      } catch (err) {
        failed = addRefusal(err);
        break;
      }
    }
    setCorrecting(null);
    setCorrectNote(
      failed
        ? { lineId: line.id, tone: 'alert', text: `${line.name}: not saved. ${failed}` }
        : { lineId: line.id, tone: 'said', text: `${line.name} was corrected${plan.renamesGood ? ` (and renamed on Inventory)` : ''}.` },
    );
    if (saved > 0) await queryClient.invalidateQueries({ queryKey: ['menu', 'active', activeRestaurantId] });
  };

  const tillNote = !canManage
    ? null
    : tillQ.isError
      ? "The till's prices could not be read just now, so the menu's prices are not checked against what the till rang."
      : (tillQ.data?.reason ?? null);
  const drinks = lines.filter((l) => !isKitchenMenuLine(l));
  const kitchen = lines.filter(isKitchenMenuLine);
  // r108 menu-g14: rows under their sections, in the menu's printed order. A
  // menu of one section shows no sub-heading.
  const sectioned = (list: MenuLine[], testId?: string) => {
    const groups = sectionGroups(list);
    if (groups.length < 2) return list.map((line) => row(line, testId));
    return groups.map((g) => (
      <Fragment key={`section:${g.section ?? ''}`}>
        <tr className="mdv-section-row" data-testid="menu-section-row">
          <th colSpan={6} scope="colgroup" className="cl-crumb">
            {g.section ?? 'No section'}
          </th>
        </tr>
        {g.lines.map((line) => row(line, testId, false))}
      </Fragment>
    ));
  };
  // The answer to a price change sits right under its line, where the person clicked.
  const row = (line: MenuLine, testId?: string, showSection = true) => (
    <Fragment key={line.id}>
    <MenuRow
      line={line}
      till={tillWords(tillQ.data, line.id)}
      tillPick={canManage ? { checked: tillPicked.has(line.id), onToggle: () => toggleTillPick(line.id) } : null}
      currency={currency}
      testId={testId}
      showSection={showSection}
      discarding={pendingIds.has(line.id)}
      isNew={fresh?.has(line.id) ?? false}
      soldOut={{
        live: soldOutNow(line.sold_out_until),
        saving: soldSaving === line.id,
        onToggle: () => void toggleSoldOut(line, soldOutNow(line.sold_out_until)),
      }}
      onDiscard={!canManage ? undefined : () => {
        // The sentence is said at once, with the row's going; a failure takes it back.
        setBackSaid(null);
        setOffList({ id: line.id, name: line.name, house: activeRestaurantId });
        discard.mutate(line.id, {
          // The failure is said by the alert below, with Retry; the row is already back.
          onError: () => setOffList((o) => (o?.id === line.id ? null : o)),
        });
      }}
      edit={
        !canManage
          ? undefined
          : {
              open: pricing?.id === line.id,
              saving: pricing?.id === line.id && pricing.saving,
              onOpen: () => {
                setPriceNote(null);
                setPricing({ id: line.id, saving: false });
              },
              onCancel: () => setPricing(null),
              onSave: (draft) => void savePrices(line, draft),
            }
      }
      correct={
        !canManage
          ? undefined
          : {
              open: correcting?.id === line.id,
              saving: correcting?.id === line.id && correcting.saving,
              onOpen: () => {
                setCorrectNote(null);
                setCorrecting({ id: line.id, saving: false });
              },
              onCancel: () => {
                setCorrectNote(null);
                setCorrecting(null);
              },
              onSave: (draft) => void saveCorrection(line, draft),
            }
      }
    />
    {correctNote?.lineId === line.id ? (
      <tr>
        <td colSpan={showSection ? 7 : 6} style={{ paddingTop: 0 }}>
          <p
            role={correctNote.tone === 'alert' ? 'alert' : 'status'}
            className="cl-said"
            style={{ fontSize: 12, margin: 0 }}
            data-testid="menu-correct-note"
          >
            {correctNote.text}
          </p>
        </td>
      </tr>
    ) : null}
    {soldNote?.lineId === line.id ? (
      <tr>
        <td colSpan={showSection ? 7 : 6} style={{ paddingTop: 0 }}>
          <p role={soldNote.tone === 'alert' ? 'alert' : 'status'} className="cl-said" style={{ fontSize: 12, margin: 0 }} data-testid="menu-sold-out-note">
            {soldNote.text}
          </p>
        </td>
      </tr>
    ) : null}
    {priceNote?.lineId === line.id ? (
      <tr>
        <td colSpan={showSection ? 7 : 6} style={{ paddingTop: 0 }}>
          <p
            role={priceNote.tone === 'alert' ? 'alert' : 'status'}
            className="cl-said"
            style={{ fontSize: 12, margin: 0 }}
            data-testid="menu-price-note"
          >
            {priceNote.text}
          </p>
        </td>
      </tr>
    ) : null}
    </Fragment>
  );
  // A table whose rows sit under sub-headings drops its Section column: the heading says it.
  const headOf = (list: MenuLine[]) => (
    <thead>
      <tr>
        <th>Name</th>
        {sectionGroups(list).length < 2 ? <th>Section</th> : null}
        <th>Producer / region</th>
        <th>Glass</th>
        <th>Bottle</th>
        <th>Status</th>
        <th />
      </tr>
    </thead>
  );
  // r115 menu-6: an owner's or a manager's rows wait for the till read too. Its sentence and tick arrive
  // inside a row, so rows that painted first grew by ~82 px when it landed (CLS 0.019 at 1440). A till
  // read that fails settles as well (retry is off), and its words show as before. No motion: the rows
  // simply appear once, the same under reduced motion.
  const settled = !(authLoading || q.isLoading || tillQ.isLoading);

  return (
    <div
      className="mudavym min-h-full"
      style={{ background: 'var(--paper-0)', color: 'var(--ink-1)' }}
    >
      <div style={{ margin: '0 auto', maxWidth: 1100, padding: '22px 16px 40px' }}>
        <header style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Wordmark size={13} />
        </header>

        <p className="cl-crumb" style={{ marginTop: 20 }}>
          What the house lists
        </p>
        <h1 className="cl-h1" data-testid="menu-headline">
          Menu.
        </h1>

        {!settled ? (
          <p className="cl-said" role="status">
            Reading the menu…
          </p>
        ) : q.isError ? (
          <div role="alert" data-testid="menu-error" style={{ display: 'grid', gap: 8, justifyItems: 'start' }}>
            <p className="cl-said">
              {gatewaySaid(q.error) ??
                `The menu could not be read${q.error instanceof Error ? ` (${failWords(q.error, '')})` : ''}.`}{' '}
              Nothing below is a real count of what this house lists.
            </p>
            <button type="button" className="cl-btn cl-focus" disabled={q.isFetching} onClick={() => {
                void q.refetch();
                // The kept-menus panel below reads from the same gateway: when
                // it too could not be read, its sentence clears with this one.
                void queryClient.invalidateQueries({ queryKey: ['menu', 'versions'] });
              }}>
              {q.isFetching ? 'Reading…' : 'Retry'}
            </button>
          </div>
        ) : !q.data?.menuId ? (
          // No room is held: the sections below are not drawn until the read settles, so there is
          // nothing above or below this sentence to jump (DD-r108-15 retires r103 F8's reserve).
          <p className="cl-said" data-testid="menu-no-active">
            No current menu yet. Read one below and make it current — Add to menu has nothing to
            add to until a menu is current.
          </p>
        ) : (
          <>
            {/* Every kept menu is stored as "Wine List" (the column's default), so
                that name is never said: the kept list's own name, else "the current menu". */}
            <p className="cl-standing" style={{ fontSize: 15.5 }} data-testid="menu-standing">
              {drinks.length} {drinks.length === 1 ? 'drink' : 'drinks'} on{' '}
              {kept.name ?? 'the current menu'}
              {kitchen.length > 0
                ? `, and ${kitchen.length} ${kitchen.length === 1 ? 'line' : 'lines'} from the kitchen, set apart below`
                : ''}
              .{' '}
              {canManage ? (
                <MenuSheetButton kind="export" label="Download this menu as a sheet" filename="menu.csv" testId="menu-export" />
              ) : null}{' '}
              {/* r110 menu-g3: any member may print the menu for the guests; it opens in its own tab. */}
              <button
                type="button"
                className="cl-btn cl-focus"
                style={{ minHeight: 44 }}
                data-testid="menu-print"
                onClick={() => window.open('/menu/print', '_blank')}
              >
                Print the menu
              </button>
            </p>

            {q.data?.menuId ? <MenuChanges menuId={q.data.menuId} currency={currency} since={q.data.changedSince ?? null} unread={q.data.changedSinceUnread === true} /> : null}

            <div style={{ marginTop: 16 }}>
              <AddItemForm
                adding={add.isPending}
                error={add.isError ? addRefusal(add.error) : null}
                canPrice={canManage}
                onAdd={(fields, opts) => add.mutate(fields, opts)}
              />
              {(() => {
                const note = add.isSuccess ? housePriceNote(add.data, currency) : null;
                return note ? (
                  <p
                    role={note.tone === 'alert' ? 'alert' : 'status'}
                    className="cl-said"
                    style={{ fontSize: 12, marginTop: 6 }}
                    data-testid="menu-add-price-note"
                  >
                    {note.text}
                  </p>
                ) : null;
              })()}
            </div>

            {keptSource?.kept && q.data?.menuId ? (
              <MenuSourcePane
                menuId={q.data.menuId}
                mime={keptSource.mime}
                open={sourceOpen}
                onToggle={() => setSourceOpen((o) => !o)}
                canManage={canManage}
              />
            ) : null}

            {offHere || backSaid ? (
              <p
                ref={offSaid}
                role={backSaid?.tone === 'alert' ? 'alert' : 'status'}
                className="cl-said"
                // scrollIntoView lands it on the nearest edge: the margins keep it clear of the sticky header (53 px) and the phone's bottom bar.
                style={{ marginTop: 10, scrollMarginTop: 72, scrollMarginBottom: 72 }}
                data-testid="menu-off-list-said"
              >
                {offHere ? (
                  <>
                    Taken off the list.{' '}
                    {canManage ? (
                      <button type="button" className="cl-btn cl-focus mdv-touch" disabled={putting || discard.isPending} onClick={() => void putBack(offHere)}>
                        {putting ? 'Putting back…' : `Put ${offHere.name} back`}
                      </button>
                    ) : null}{' '}
                  </>
                ) : null}
                {backSaid?.text}
              </p>
            ) : null}

            {canManage && (taken.isError || (taken.data && taken.data.lines.length > 0)) ? (
              <details style={{ marginTop: 10 }} data-testid="menu-discarded-fold">
                <summary className="cl-note cl-focus" style={{ cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}>
                  {taken.isError ? 'Lines taken off the menu' : `Lines taken off the menu (${taken.data?.lines.length}${taken.data?.truncated ? '+' : ''})`}
                </summary>
                {taken.isError ? (
                  <p role="alert" className="cl-said" data-testid="menu-discarded-error">
                    {gatewaySaid(taken.error) ?? 'The lines taken off the menu could not be read just now. Reload to try again.'}
                  </p>
                ) : (
                  <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
                    {taken.data?.lines.map((l) => (
                      <li key={l.id} className="cl-said" data-testid="menu-discarded-row" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                        <span>{l.name}: taken off the menu.</span>
                        <button
                          type="button"
                          className="cl-btn cl-focus"
                          style={{ minHeight: 44 }}
                          disabled={putting}
                          aria-label={`Put ${l.name} back`}
                          onClick={() => void putBack({ id: l.id, name: l.name, house: activeRestaurantId })}
                        >
                          {putting ? 'Putting back…' : 'Put back'}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            ) : null}

            <div style={{ overflowX: 'auto', border: '1px solid var(--paper-2)', borderRadius: 10, marginTop: 16 }}>
              <table className="cl-table mdv-cards" style={{ width: '100%' }} aria-label="Drinks on the current menu">
                {headOf(drinks)}
                <tbody>
                  {drinks.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="cl-said" style={{ padding: 14 }}>
                        {kitchen.length === 0
                          ? 'Nothing on the menu yet — add the first line above.'
                          : 'No drink on the menu yet — only the kitchen lines below.'}
                      </td>
                    </tr>
                  ) : (
                    sectioned(drinks)
                  )}
                </tbody>
              </table>
            </div>
            {/* A till read that failed, or a house whose money could not be compared, says so: silence here
                would read as "every line agrees with the till" (ADR 0020). */}
            {tillNote ? (
              <p role="status" className="cl-said" style={{ fontSize: 12, marginTop: 6 }} data-testid="menu-till-note">
                {tillNote}
              </p>
            ) : null}
            {/* r113 menu-g1: the till's names no line has, and the lines it has not rung. Sales: managers only. */}
            {canManage && activeRestaurantId && q.data?.menuId ? <MenuTillCoverage restaurantId={activeRestaurantId} /> : null}
            {/* r113 menu-g2: the ticked lines' till prices into a new draft, made current only through its plan. */}
            {canManage && activeRestaurantId && q.data?.menuId && (tillQ.data?.lines.length ?? 0) > 0 ? (
              <MenuTillDraft
                restaurantId={activeRestaurantId}
                menuId={q.data.menuId}
                picked={(tillQ.data?.lines ?? []).map((l) => l.menuItemId).filter((id) => tillPicked.has(id))}
                onMade={() => setTillPicked(new Set())}
              />
            ) : null}
            {kitchen.length > 0 ? (
              <section aria-labelledby="menu-kitchen-h" style={{ marginTop: 20 }} data-testid="menu-kitchen">
                <h2 id="menu-kitchen-h" className="cl-crumb">
                  From the kitchen
                </h2>
                <p className="cl-note" style={{ marginTop: 4, fontSize: 12 }}>
                  On the menu, and carried nowhere: no wine, no house price, no stock.
                </p>
                <div style={{ overflowX: 'auto', border: '1px solid var(--paper-2)', borderRadius: 10, marginTop: 8 }}>
                  <table className="cl-table mdv-cards" style={{ width: '100%' }} aria-label="Kitchen lines on the current menu">
                    {headOf(kitchen)}
                    <tbody>{sectioned(kitchen, 'menu-kitchen-row')}</tbody>
                  </table>
                </div>
              </section>
            ) : null}
            {/* r108 menu-g9: prices moved by a percent into a new draft, through its plan. */}
            {canManage && q.data?.menuId && lines.length > 0 ? (
              <MenuReprice menuId={q.data.menuId} lines={lines} money={(v) => money(v, currency)} />
            ) : null}
            {/* r109 menu-g5: the current menu copied into a draft to edit over days, made current through its plan. */}
            {canManage && q.data?.menuId && lines.length > 0 ? <MenuEditDraft menuId={q.data.menuId} /> : null}
            {[...failedDiscards].map(([id, failed]) => (
              <div key={id} role="alert" data-testid="menu-discard-error" style={{ marginTop: 8, display: 'grid', gap: 8, justifyItems: 'start' }}>
                <p className="cl-said">
                  {gatewaySaid(failed.error) ??
                    `${failed.name} was not discarded (${failWords(failed.error, 'no reason given')}).`}
                </p>
                <button
                  type="button"
                  className="cl-btn cl-focus"
                  disabled={pendingIds.has(id)}
                  onClick={() => {
                    setBackSaid(null);
                    setOffList({ id, name: failed.name, house: activeRestaurantId });
                    discard.mutate(id, {
                      onError: () => setOffList((o) => (o?.id === id ? null : o)),
                    });
                  }}
                >
                  Retry
                </button>
              </div>
            ))}
          </>
        )}

        {/* Everything below the menu waits for the current-menu read to settle
            (perf p4 p4-1; DD-r108-15). Held room for it was never the right size:
            the sections were laid out first and the lines then landed ABOVE them,
            pushing them out of view (375 owner CLS 0.696). Absent until the read
            answers, they have nothing to be pushed by. They are mounted but
            hidden (display: none, no box, so no shift), not absent: their reads
            start with the page's, so Menus kept is read once per load and a
            failed read still shows under the one Retry (r103 menu-3). Static:
            no fade, no motion (ADR 0112). */}
        <div hidden={!settled} data-testid="menu-below">
            {/* ADR 0193 round 3: every price this house holds, kept when its wine
                leaves the menu (the founder, 2026-09-21: "add a section to that
                where you can lock price, but wha f that menu item disappears?"). */}
            {activeRestaurantId ? <LockedPrices canManage={canManage} /> : null}

            {activeRestaurantId ? <MenuVersions canManage={canManage} retryAbove={q.isError} /> : null}

            {/* r111 menu-g1: the guest link and its QR, owners and managers only. */}
            {activeRestaurantId ? <MenuGuestLink canManage={canManage} /> : null}

            <footer
              style={{
                marginTop: 40,
                paddingTop: 12,
                borderTop: '1px solid var(--paper-2)',
              }}
            >
              <p className="cl-note" style={{ margin: 0, fontSize: 11 }}>
                Discard removes a line from what guests see. What it cost and who added it is kept —
                nothing here is a delete. Change price sets the line's glass or bottle price; on the
                current menu the house's own price follows unless it is locked. An empty box keeps its price.
              </p>
            </footer>
        </div>
      </div>
    </div>
  );
}
