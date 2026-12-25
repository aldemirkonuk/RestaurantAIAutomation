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

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../../contexts/AuthContext';
import { addMenuItem, discardMenuItem, getMenu, listDiscardedMenuLines, restoreMenuItem, reviewMenuItem, setMenuLineSoldOut, getTillPrices, type ActiveMenu, type MenuLine, type TillPriceLine, type TillPrices } from '../../../services/api/menus';
import './menu-settle.css';
import { housePriceNote, priceChangeNote, type PriceChange } from './menu-price-note';
import { MenuSheetButton } from './MenuSheetButton';
import { DueSentence, MenuVersions, useKeptMenuName, useKeptMenus, useKeptMenuSource, versionLabel, versionLabels } from './MenuVersions';
import { MenuSourcePane } from './MenuSourcePane';
import { LockedPrices, usePriceLocks } from './LockedPrices';
import { MenuReprice } from './MenuReprice';
import { MenuTillCoverage } from './MenuTillCoverage';
import { MenuTillDraft } from './MenuTillDraft';
import { MenuEditDraft } from './MenuEditDraft';
import { useHouseCurrency } from './house-currency';
import { MenuChanges } from './MenuChanges';
import { formatMoney } from '@/lib/currency';
import { zoneUsable } from './menu-clock';
import { SkeletonRows } from '@/components/mudavym';
import { Collapse } from '@/components/mudavym/Collapse';
import { PageHead } from '@/components/mudavym/PageHead';
import { Sheet } from '@/components/mudavym/Sheet';
import { SlidingPill } from '@/components/mudavym/SlidingPill';
import { Why } from '@/components/mudavym/Why';
import { guestHeading } from './menu-heading';
import { planCorrection, type CorrectDraft } from './MenuLineCorrect';
import { MenuRow, isKitchenMenuLine, money, needsLook, needsPrice, priceColumns, priceText, type LineNote, type PriceDraft } from './MenuRow';
import '../../cellar/next/cellar-next.css';
import './menu-rows.css';
import './menu-page.css';
import { MenuGuestLink } from './MenuGuestLink';
import { MenuAct } from './MenuAct';
import { MenuFold } from './MenuFold';

export { isKitchenMenuLine } from './MenuRow';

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
    <form onSubmit={submit} className="menu-add" data-testid="menu-add-form">
      <label className="menu-field menu-field--wide" htmlFor="menu-add-name">
        Name
        <input id="menu-add-name" className="cl-field cl-focus mdv-touch-field" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="menu-field" htmlFor="menu-add-category">
        Section
        <input id="menu-add-category" className="cl-field cl-focus mdv-touch-field" value={category} onChange={(e) => setCategory(e.target.value)} />
      </label>
      {canPrice ? (
        <>
          <label className="menu-field menu-field--price" htmlFor="menu-add-glass">
            Glass
            <input id="menu-add-glass" className="cl-field cl-focus cl-num mdv-touch-field" type="number" min={0} step="0.01" value={byGlass} onChange={(e) => setByGlass(e.target.value)} />
          </label>
          <label className="menu-field menu-field--price" htmlFor="menu-add-bottle">
            Bottle or price
            <input id="menu-add-bottle" className="cl-field cl-focus cl-num mdv-touch-field" type="number" min={0} step="0.01" value={bottle} onChange={(e) => setBottle(e.target.value)} />
          </label>
        </>
      ) : null}
      <MenuAct busy={adding} failed={Boolean(error)} done="Added" type="submit" className="cl-btn cl-focus mdv-touch" data-main="true" disabled={!name.trim()}>
        Add to menu
      </MenuAct>
      {error ? (
        <p role="alert" className="cl-said menu-add__said">
          {error}
        </p>
      ) : null}
      {canPrice ? null : (
        <p className="cl-said menu-add__said" data-testid="menu-add-unpriced">
          A line added here stands on the menu with no price; an owner or a manager sets it.
        </p>
      )}
    </form>
  );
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

type View = 'now' | 'menus' | 'locks';
type Filter = 'all' | 'kitchen' | 'price' | 'till' | 'soldout' | 'look';

/** Links into the page name the part they mean: /menu#locked-prices, /menu#menu-read-drop. */
function viewOfHash(): View | null {
  const h = window.location.hash;
  if (h === '#locked-prices') return 'locks';
  return h === '#menu-read-drop' || h === '#menus' ? 'menus' : null;
}

/** Search text with case and accents out of the way: "okuz" finds "Öküzgözü". */
function plain(text: string): string {
  return text.toLocaleLowerCase('tr').normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i');
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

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
  // Making the draft empties the ticks; its plan must stay on the page.
  const [tillMade, setTillMade] = useState(false);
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
  const tillDiffers = new Set((tillQ.data?.lines ?? []).filter((l) => tillWords(tillQ.data, l.menuItemId)).map((l) => l.menuItemId));
  const matches: Record<Filter, (l: MenuLine) => boolean> = {
    all: () => true,
    kitchen: isKitchenMenuLine,
    price: needsPrice,
    till: (l) => tillDiffers.has(l.id),
    soldout: (l) => soldOutNow(l.sold_out_until),
    look: needsLook,
  };
  const filters = (
    [
      ['all', 'All'],
      ['kitchen', 'Kitchen'],
      ['price', 'No price'],
      ['till', 'Till differs'],
      ['soldout', 'Sold out'],
      ['look', 'To check'],
    ] as Array<[Filter, string]>
  )
    .map(([value, label]) => ({ value, label, count: lines.filter(matches[value]).length }))
    // "Till differs" stays when it is every line: nothing else on the closed rows says the till disagrees.
    .filter((f) => f.value === 'all' || (f.count > 0 && (f.count < lines.length || f.value === 'till')));
  // A filter whose last line was put right falls back to the whole menu.
  const [picked, setPicked] = useState<Filter>('all');
  const filter = filters.some((f) => f.value === picked) ? picked : 'all';
  const [find, setFind] = useState('');
  const wanted = plain(find.trim());
  // A line keeps its place while it says something: put right, it may no longer match what is picked.
  const noted = new Set([correctNote, soldNote, priceNote].map((n) => n?.lineId));
  const found = lines.filter(
    (l) => matches[filter](l) && (!wanted || plain([l.name, l.producer, l.region, l.category, l.printed_name_alt].filter(Boolean).join(' ')).includes(wanted)),
  );
  const shown = noted.size > 0 ? lines.filter((l) => noted.has(l.id) || found.includes(l)) : found;
  // Looking for something else ends what was only said; an alert stays until its line is worked on again.
  const clearSaid = () => {
    const keepAlert = <T extends { tone: 'alert' | 'said' }>(n: T | null) => (n?.tone === 'alert' ? n : null);
    setCorrectNote(keepAlert);
    setSoldNote(keepAlert);
    setPriceNote(keepAlert);
  };

  const row = (line: MenuLine, testId: string | undefined, showSection: boolean, columns: ReturnType<typeof priceColumns>) => {
    const notes: LineNote[] = [];
    if (correctNote?.lineId === line.id) notes.push({ testId: 'menu-correct-note', ...correctNote });
    if (soldNote?.lineId === line.id) notes.push({ testId: 'menu-sold-out-note', ...soldNote });
    if (priceNote?.lineId === line.id) notes.push({ testId: 'menu-price-note', ...priceNote });
    return (
      <MenuRow
        key={line.id}
        line={line}
        till={tillWords(tillQ.data, line.id)}
        tillShown={filter === 'till'}
        tillPick={canManage ? { checked: tillPicked.has(line.id), onToggle: () => toggleTillPick(line.id) } : null}
        currency={currency}
        testId={testId}
        showSection={showSection}
        columns={columns}
        notes={notes}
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
    );
  };
  // Lines under their sections, in the menu's printed order (r108 menu-g14). A
  // list of one section shows no sub-heading; its rows say the section instead.
  const listOf = (list: MenuLine[], label: string, isKitchen: boolean) => {
    const groups = sectionGroups(list);
    const one = groups.length < 2;
    return groups.map((g) => {
      const columns = priceColumns(g.lines, isKitchen);
      const heading = g.section === null ? 'No section' : guestHeading(g.section, currency);
      return (
        <section key={`section:${g.section ?? ''}`} className="menu-group" aria-label={one ? undefined : (heading ?? undefined)}>
          <div className="menu-group__head">
            {one ? <span className="menu-group__name" /> : (
              <h3 className="menu-group__name" data-testid="menu-section-row">
                {heading}
              </h3>
            )}
            {columns.glass ? <span className="menu-line__price">Glass</span> : null}
            {columns.bottle ? <span className="menu-line__price">{columns.bottleWord}</span> : null}
            <span className="menu-chev" data-room="true" aria-hidden="true" />
          </div>
          <ul className="menu-lines" aria-label={one ? label : `${heading}, ${label}`}>
            {g.lines.map((line) => row(line, isKitchen ? 'menu-kitchen-row' : undefined, one, columns))}
          </ul>
        </section>
      );
    });
  };
  // r115 menu-6: an owner's or a manager's rows wait for the till read too. Its sentence and tick arrive
  // inside a row, so rows that painted first grew by ~82 px when it landed (CLS 0.019 at 1440). A till
  // read that fails settles as well (retry is off), and its words show as before. No motion: the rows
  // simply appear once, the same under reduced motion.
  const settled = !(authLoading || q.isLoading || tillQ.isLoading);

  const locks = usePriceLocks();
  const versionsQ = useKeptMenus().q;
  const versions = versionsQ.data?.versions ?? [];
  const zone = versionsQ.data?.timezone ?? null;
  const [chosenView, setChosenView] = useState<View | null>(viewOfHash);
  useEffect(() => {
    const follow = () => {
      const v = viewOfHash();
      if (v) setChosenView(v);
    };
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  const noMenu = settled && !q.isError && !q.data?.menuId;
  // A house with no menu is here to read its first one.
  const view: View = chosenView ?? (noMenu ? 'menus' : 'now');
  const setView = (v: View) => {
    setChosenView(v);
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${v === 'now' ? '' : v === 'locks' ? '#locked-prices' : '#menus'}`);
  };
  // Nothing kept and nothing locked: the parts of the page would all be empty, so only the first step shows.
  const firstDay = noMenu && versionsQ.isSuccess && versions.length === 0 && locks.isSuccess && locks.data.readable && locks.data.locks.length === 0;
  const [adding, setAdding] = useState(false);
  const addOpen = adding || (settled && !q.isError && !!q.data?.menuId && lines.length === 0);
  useEffect(() => {
    if (adding) document.getElementById('menu-add-name')?.focus();
  }, [adding]);
  const [more, setMore] = useState(false);

  // The newest read nobody has chosen yet, when it is newer than the menu in use.
  const inUseSince = versionsQ.data?.current?.madeCurrentAt ?? null;
  const waiting = versions
    .filter((v) => !v.current && v.status === 'draft' && (v.readState ?? 'done') === 'done' && v.extractedAt && (!inUseSince || v.extractedAt > inUseSince))
    .sort((a, b) => (b.extractedAt as string).localeCompare(a.extractedAt as string))[0];
  const waitingName = waiting ? (versionLabels(versions, zone).get(waiting.menuId) ?? versionLabel(waiting, false, zone)) : null;

  const standing =
    drinks.length > 0 && kitchen.length > 0
      ? `${count(drinks.length, 'drink', 'drinks')} and ${count(kitchen.length, 'dish', 'dishes')}`
      : kitchen.length > 0
        ? count(kitchen.length, 'dish', 'dishes')
        : count(drinks.length, 'drink', 'drinks');
  const ready = settled && !q.isError && !!q.data?.menuId;

  const backLine = (
    <>
      {offHere ? (
        <>
          Taken off the list.{' '}
          {canManage ? (
            <MenuAct busy={putting} failed={backSaid?.tone === 'alert'} done="Back on" className="cl-btn cl-focus mdv-touch" disabled={discard.isPending} onClick={() => void putBack(offHere)}>
              {`Put ${offHere.name} back`}
            </MenuAct>
          ) : null}{' '}
        </>
      ) : null}
      {backSaid?.text}
    </>
  );

  return (
    <div className="menu-page mudavym min-h-full">
      <div className="menu-page__in">
        <PageHead
          title={<span data-testid="menu-headline">Menu</span>}
          status={
            !settled ? (
              <span role="status">Reading the menu…</span>
            ) : q.isError ? null : noMenu ? (
              <span data-testid="menu-no-active">
                {firstDay
                  ? 'No menu yet. Give Mudavym yours: a photo, a PDF or a sheet.'
                  : 'No menu is in use. Choose a kept one, or read a new one.'}
              </span>
            ) : (
              <span data-testid="menu-standing">
                {standing} on {kept.name ?? 'the current menu'}{lines.length === 0 ? '' : currency ? `, prices in ${currency}` : ', currency not recorded'}.
              </span>
            )
          }
          more={
            ready ? (
              <button type="button" className="cl-btn cl-focus" aria-haspopup="dialog" onClick={() => setMore(true)} data-testid="menu-more">
                {canManage ? 'Print and more' : 'Print'}
              </button>
            ) : null
          }
          action={
            ready && view === 'now' ? (
              <button type="button" className="cl-btn cl-focus" data-main="true" aria-expanded={addOpen} aria-controls="menu-add-panel" onClick={() => setAdding((o) => !o)} data-testid="menu-add-open">
                Add a line
              </button>
            ) : null
          }
        >
          {!settled || firstDay ? null : (
            <SlidingPill<View>
              role="tablist"
              ariaLabel="Parts of the menu"
              testId="menu-views"
              value={view}
              onChange={setView}
              options={[
                { value: 'now', label: 'In use' },
                { value: 'menus', label: 'All menus', count: versionsQ.isError ? '?' : versions.length || undefined },
                { value: 'locks', label: 'Locked prices', count: locks.isError || locks.data?.readable === false ? '?' : locks.data?.counts.open || undefined },
              ]}
            />
          )}
        </PageHead>

        {!settled ? (
          <div className="menu-wait" aria-hidden="true" data-testid="menu-wait">
            <SkeletonRows rows={8} rowHeight={57} />
          </div>
        ) : null}

        {q.isError ? (
          <div role="alert" data-testid="menu-error" className="menu-alert">
            <p className="cl-said">
              {gatewaySaid(q.error) ??
                `The menu could not be read${q.error instanceof Error ? ` (${failWords(q.error, '')})` : ''}.`}{' '}
              Nothing here is a real count of what this house lists.
            </p>
            <MenuAct busy={q.isFetching} failed={q.isError} done="Read" data-main="true" onClick={() => {
                void q.refetch();
                // The kept menus read from the same gateway: when they too could
                // not be read, their sentence clears with this one.
                void queryClient.invalidateQueries({ queryKey: ['menu', 'versions'] });
              }}>
              Retry
            </MenuAct>
          </div>
        ) : null}

        {ready && canManage && (view === 'menus' || (view === 'now' && !waiting)) ? (
          <DueSentence
            due={versionsQ.data?.due ?? null}
            onRead={() => {
              setView('menus');
              requestAnimationFrame(() => document.getElementById('menu-read-drop')?.scrollIntoView?.({ block: 'start' }));
            }}
          />
        ) : null}

        {ready ? (
          <div role="tabpanel" aria-label="In use" hidden={view !== 'now'} data-testid="menu-now">
            <div id="menu-add-panel">
              <Collapse open={addOpen}>
                <div className="menu-panel">
                  <AddItemForm
                    adding={add.isPending}
                    error={add.isError ? addRefusal(add.error) : null}
                    canPrice={canManage}
                    onAdd={(fields, opts) => add.mutate(fields, { ...opts, onError: () => setAdding(true) })}
                  />
                </div>
              </Collapse>
              {/* Outside the panel: the first line added closes it, and this may be an alert. */}
              {(() => {
                const note = add.isSuccess ? housePriceNote(add.data, currency) : null;
                return note ? (
                  <p role={note.tone === 'alert' ? 'alert' : 'status'} className="cl-said menu-add-note mdv-settle" data-testid="menu-add-price-note">
                    {note.text}
                  </p>
                ) : null;
              })()}
            </div>

            {waiting ? (
              <div className="menu-next" data-testid="menu-waiting">
                <p className="cl-said">
                  <strong>{waitingName}</strong> is read and not in use yet.
                </p>
                <button type="button" className="cl-btn cl-focus" onClick={() => setView('menus')}>
                  Look at it
                </button>
              </div>
            ) : null}

            <MenuChanges menuId={q.data?.menuId as string} currency={currency} since={q.data?.changedSince ?? null} unread={q.data?.changedSinceUnread === true} />

            {lines.length > 0 ? (
              <div className="menu-tools">
                {lines.length > 12 ? (
                  <input
                    type="search"
                    className="cl-field cl-focus menu-find"
                    aria-label="Find a line on the menu"
                    placeholder="Find a line"
                    value={find}
                    onChange={(e) => {
                      clearSaid();
                      setFind(e.target.value);
                    }}
                    data-testid="menu-find"
                  />
                ) : null}
                {filters.length > 1 ? (
                  <div className="menu-filters" role="group" aria-label="Show">
                    {filters.map((f) => (
                      <button key={f.value} type="button" className="menu-filter cl-focus" aria-pressed={filter === f.value} onClick={() => {
                          clearSaid();
                          setPicked(f.value);
                        }} data-testid={`menu-filter-${f.value}`}>
                        {f.label} <span>{f.count}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* A till read that failed, or a house whose money could not be compared, says so: silence here
                would read as "every line agrees with the till" (ADR 0020). */}
            {tillNote ? (
              <p role="status" className="cl-said menu-said" data-testid="menu-till-note">
                {tillNote}
              </p>
            ) : null}
            {/* r113 menu-g2: the ticked lines' till prices into a new draft, made current only through its plan. */}
            {canManage && activeRestaurantId && q.data?.menuId && tillDiffers.size > 0 ? (
              <div hidden={filter !== 'till' && tillPicked.size === 0 && !tillMade}>
                <MenuTillDraft
                  restaurantId={activeRestaurantId}
                  menuId={q.data.menuId}
                  picked={(tillQ.data?.lines ?? []).map((l) => l.menuItemId).filter((id) => tillPicked.has(id))}
                  onMade={() => {
                    setTillPicked(new Set());
                    setTillMade(true);
                  }}
                />
              </div>
            ) : null}

            {lines.length === 0 ? (
              <p className="cl-said menu-said">Nothing on the menu yet. Add the first line above.</p>
            ) : found.length === 0 ? (
              <p className="cl-said menu-said" role="status">
                No line matches “{find.trim()}”.
              </p>
            ) : null}
            {(() => {
              const d = shown.filter((l) => !isKitchenMenuLine(l));
              const k = shown.filter(isKitchenMenuLine);
              return (
                <>
                  {d.length > 0 ? (
                    <section aria-labelledby={kitchen.length > 0 ? 'menu-drinks-h' : undefined} className="menu-part">
                      {kitchen.length > 0 ? <h2 id="menu-drinks-h">Drinks</h2> : null}
                      {listOf(d, 'Drinks on the current menu', false)}
                    </section>
                  ) : null}
                  {k.length > 0 ? (
                    <section aria-labelledby="menu-kitchen-h" className="menu-part" data-testid="menu-kitchen">
                      <h2 id="menu-kitchen-h">From the kitchen</h2>
                      {listOf(k, 'Kitchen lines on the current menu', true)}
                    </section>
                  ) : null}
                </>
              );
            })()}

            {/* It holds to the bottom of the screen, so what failed and the way back are in reach from any line. */}
            {failedDiscards.size > 0 || ((offHere || backSaid) && !more) ? (
            <div className="menu-dock">
            {[...failedDiscards].map(([id, failed]) => (
              <div key={id} role="alert" data-testid="menu-discard-error" className="menu-alert">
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
            {(offHere || backSaid) && !more ? (
              <p ref={offSaid} role={backSaid?.tone === 'alert' ? 'alert' : 'status'} className="cl-said menu-undo mdv-settle" data-testid="menu-off-list-said">
                {backLine}
              </p>
            ) : null}
            </div>
            ) : null}
          </div>
        ) : null}

        {/* Mounted but hidden until the menu read settles, not absent: their reads
            start with the page's, and a failed read still shows under the one Retry
            (r103 menu-3, DD-r108-15). */}
        <div hidden={!settled} data-testid="menu-below">
          {activeRestaurantId ? (
            <>
              <div role="tabpanel" aria-label="All menus" hidden={view !== 'menus'} data-testid="menu-view-menus">
                <MenuVersions canManage={canManage} retryAbove={q.isError} />
                {canManage && q.data?.menuId && lines.length > 0 ? (
                  <section className="menu-part" aria-labelledby="menu-next-h">
                    <h2 id="menu-next-h">Start from the menu in use</h2>
                    <div className="menu-panel">
                      <MenuReprice menuId={q.data.menuId} lines={lines} money={(v) => money(v, currency)} />
                      <MenuEditDraft menuId={q.data.menuId} />
                    </div>
                  </section>
                ) : null}
              </div>
              <div role="tabpanel" aria-label="Locked prices" hidden={view !== 'locks'} data-testid="menu-view-locks">
                <LockedPrices canManage={canManage} />
              </div>
            </>
          ) : null}
        </div>

        <Sheet
          open={more}
          onClose={() => setMore(false)}
          label="Print, share and check the menu in use. Nothing here changes a price."
          title="The menu in use"
          wide
          className="menu-page menu-sheet"
        >
          <section className="menu-sheet__part">
            <h3>Print and share</h3>
            {/* r110 menu-g3: any member may print the menu for the guests; it opens in its own tab. */}
            <div className="menu-acts">
              <button type="button" className="cl-btn cl-focus" data-main="true" data-testid="menu-print" onClick={() => window.open('/menu/print', '_blank')}>
                Print the menu
              </button>
              {canManage ? <MenuSheetButton kind="export" label="Download as a sheet" filename="menu.csv" testId="menu-export" /> : null}
            </div>
            <MenuGuestLink canManage={canManage} />
          </section>
          {canManage && activeRestaurantId ? (
            <section className="menu-sheet__part">
              <h3>Check it</h3>
              {keptSource?.kept && q.data?.menuId ? (
                <MenuSourcePane menuId={q.data.menuId} mime={keptSource.mime} open={sourceOpen} onToggle={() => setSourceOpen((o) => !o)} canManage={canManage} />
              ) : null}
              {/* r113 menu-g1: the till's names no line has, and the lines it has not rung. Sales: managers only. */}
              <MenuTillCoverage restaurantId={activeRestaurantId} />
              {taken.isError || (taken.data && taken.data.lines.length > 0) ? (
                <MenuFold testId="menu-discarded-fold" label={<>{taken.isError ? 'Lines taken off the menu' : `Lines taken off the menu (${taken.data?.lines.length}${taken.data?.truncated ? '+' : ''})`}</>}>
                  {taken.isError ? (
                    <p role="alert" className="cl-said" data-testid="menu-discarded-error">
                      {gatewaySaid(taken.error) ?? 'The lines taken off the menu could not be read just now. Reload to try again.'}
                    </p>
                  ) : (
                    <ul className="menu-taken">
                      {taken.data?.lines.map((l) => (
                        <li key={l.id} className="cl-said" data-testid="menu-discarded-row">
                          <span>{l.name}</span>
                          <MenuAct busy={putting} failed={backSaid?.tone === 'alert'} done="Back on"
                            aria-label={`Put ${l.name} back`}
                            onClick={() => void putBack({ id: l.id, name: l.name, house: activeRestaurantId })}
                          >
                            Put back
                          </MenuAct>
                        </li>
                      ))}
                    </ul>
                  )}
                </MenuFold>
              ) : null}
              {backSaid ? (
                <p role={backSaid.tone === 'alert' ? 'alert' : 'status'} className="cl-said mdv-settle" data-testid="menu-off-list-said">
                  {backSaid.text}
                </p>
              ) : null}
            </section>
          ) : null}
          <Why>
            <p>
              Discard removes a line from what guests see. What it cost and who added it is kept: nothing here is a delete.
            </p>
            <p>
              Change price sets the line's glass or bottle price; on the current menu the house's own price follows unless
              it is locked. An empty box keeps its price.
            </p>
            <p>A kitchen line stands on the menu and is carried nowhere: no wine, no house price, no stock.</p>
          </Why>
        </Sheet>
      </div>
    </div>
  );
}
