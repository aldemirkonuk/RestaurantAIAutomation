/**
 * What choosing a menu will do, shown BEFORE anyone chooses it (ADR 0193
 * round 3, L13).
 *
 * THE FOUNDER, 2026-09-21, verbatim: "add a section to that where you can lock
 * price, but wha f that menu item disappears? so think verify validate your
 * decision and build". This is that section:
 *   - every price this menu would REPLACE, with who set it and when, and a
 *     Keep switch beside it (an owner or a manager locks the price there and
 *     then; the plan is read again);
 *   - every price a lock already holds, which this menu will not touch;
 *   - a locked wine that comes back with this menu, and a vintage that reads
 *     differently from the locked wine's, so a wrong link is seen;
 *   - every lock whose wine is NOT on this menu: kept, not changed;
 *   - every line of the menu, per kind, behind one "Every line" disclosure.
 * A price a person set AFTER this menu was read is listed FIRST, with who and
 * when (the founder, 2026-09-21, confirming L11 verbatim: "The menu sets it,
 * locks keep"): the menu replaces it unless someone keeps it.
 * "Make it current" sends the plan's fingerprint; the gateway refuses (409,
 * nothing changed) if the plan moved in the meantime, and the page reads it
 * again.
 *
 * Simple and readable for people (the founder's Wave Four / Arrival bar): one
 * sentence first, the detail after. No motion.
 */
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getMenuPlan,
  makeMenuCurrent,
  type MakeCurrentResult,
  type MenuPlan as Plan,
  type PlanKind,
  type PlanLine,
  type PlanKindMargin,
  type MisreadPrice,
} from '../../../services/api/menus';
import { lockPrice, releasePriceLock } from '../../../services/api/pricing';
import { countByKind, oneNounFor } from './menu-line-kind';
import { deviceClockNote, houseDay } from './menu-clock';
import { formatMoney } from '../../../lib/currency';
import { useHouseCurrencyCode } from '../../../hooks/queries/useHouseCurrencyCode';
// Drawn with the cellar's classes wherever it is shown (/menu and onboarding).
import { Why } from '../../../components/mudavym/Why';
import '../../cellar/next/cellar-next.css';
import './menu-page.css';

const EM = '—';

/**
 * A price in the house's own money (lib/currency formatMoney): "₺80,00" in a
 * lira house, never the bare "80.00" the r23 walk read beside "₺80,00" on the
 * same page. No code yet (still reading, or none recorded) prints the number
 * with "(currency not recorded)", as /menu's rows do.
 */
function money(n: number | null | undefined, currency: string | null): string {
  return n === null || n === undefined ? EM : formatMoney(n, currency);
}

/**
 * The calendar day on the house's clock (menu-clock.ts; the device's when the
 * plan names no zone). Not the UTC day, which is tomorrow by evening in the Americas.
 */
function day(iso: string | null | undefined, zone?: string | null): string {
  if (!iso) return 'an unknown day';
  return houseDay(String(iso), zone) ?? String(iso).slice(0, 10);
}

/** The gateway's own words for a refusal, never a bare status. */
function reasonOf(err: unknown): string {
  const e = err as { response?: { status?: number; data?: { message?: unknown } }; message?: string };
  if (e?.response?.status === 403) return 'only an owner or a manager can do that';
  const m = e?.response?.data?.message;
  if (typeof m === 'string' && m) return m;
  if (Array.isArray(m) && m.length) return String(m[0]);
  // The transport's own words ("Network Error") say nothing to a person: the
  // request never got an answer, so say that.
  const sent = err as { code?: unknown; response?: unknown };
  if (sent?.code === 'ERR_NETWORK' && !sent.response) return 'Mudavym could not be reached just now.';
  return e?.message || 'no reason was given';
}

/** No answer came back (a timeout, a dropped connection): the choice may still have been made. */
function noAnswer(err: unknown): boolean {
  const e = err as { code?: unknown; response?: unknown; message?: unknown };
  if (e?.response) return false;
  return e?.code === 'ECONNABORTED' || e?.code === 'ETIMEDOUT' || e?.code === 'ERR_NETWORK' || /timeout/i.test(String(e?.message ?? ''));
}

/** Prices of a menu that are still to reach the house (a choice made, a carry cut off). */
function toCarry(plan: Pick<Plan, 'counts'>): number {
  return plan.counts.change + plan.counts.new_wine;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "a, b and c": a list as a sentence says it. */
function listWords(parts: string[]): string {
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** What one line's choice will answer, as the gateway tallies `priceSync`. */
export type LineOutcome = 'changed' | 'unchanged' | 'locked' | 'no_price' | 'not_linked';

/**
 * The one outcome a line's choice answers, worked out from its two kinds the
 * way the price writer decides it (`set_house_menu_price`,
 * 20260922230800_a_house_can_hold_a_price.sql): a kind with a price on the
 * menu is "named"; every named kind held is `locked`; any named kind changed
 * (or new to the house) is `changed`; otherwise `unchanged`. A line with no
 * named kind is `no_price`, and an unmatched line is `not_linked`.
 *
 * Onboarding walk 2026-11-12: the plan said "add 2 prices" and the result
 * "1 price set" -- the plan counted kinds (a bottle and a glass are two) and
 * the result counted lines. #1125 moved changed and new wines onto lines; the
 * prices already the same were still counted per kind ("keep 2 prices that
 * already match") against the result's per line ("1 already at the menu's
 * price"). Both sides now count the same thing for the same words.
 */
export function lineOutcome(line: PlanLine): LineOutcome {
  const kinds = [line.bottle, line.glass];
  if (kinds.some((k) => k.result === 'not_linked')) return 'not_linked';
  const named = kinds.filter(
    (k) => k.result === 'change' || k.result === 'new_wine' || k.result === 'unchanged' || k.result === 'held_by_lock',
  );
  if (named.length === 0) return 'no_price';
  if (named.every((k) => k.result === 'held_by_lock')) return 'locked';
  if (named.some((k) => k.result === 'change' || k.result === 'new_wine')) return 'changed';
  return 'unchanged';
}

/**
 * The plan in one sentence, in the order a person reads a menu change.
 *
 * Menu walk 2026-11-12: it said "add 7 prices for wines new to the house" (and
 * "add 1 price for wines new to the house") where the choice's own result then
 * said "4 wines priced from this menu". Everything the result counts per wine
 * is counted here per wine, from the same rule (`lineOutcome`): wines priced
 * (changed or new), wines already at the menu's price, wines a lock holds. A
 * lock on one kind of a wine the menu otherwise changes is a single price, and
 * is counted in prices.
 */
/** A margin percent as the advice says it: whole when whole, else one decimal. */
function pctWords(n: number): string {
  const r = Math.round(n * 10) / 10;
  return `${Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1)}%`;
}

/** What the margin cell says at one price: the percent, or the state that has none, in words. */
function marginAtWords(at: PlanKindMargin['atHouseNow']): string {
  if (at.marginPct !== null && at.state !== 'no_cost' && at.state !== 'no_target') return pctWords(at.marginPct);
  switch (at.state) {
    case 'no_target':
      return 'no target set';
    case 'no_cost':
      return 'cost not recorded';
    case 'pour_unconfirmed':
      return 'pour not confirmed';
    case 'no_price':
      return 'no price';
    default:
      return EM;
  }
}

/**
 * r109 menu-g4: "62% / 71%", the margin at the house price now and at this
 * menu's; a state with no percent is said in words. Null when the reader may
 * not see margin (staff) or the gateway sent none.
 */
export function marginWords(m: PlanKindMargin | null | undefined): string | null {
  if (!m) return null;
  const now = marginAtWords(m.atHouseNow);
  const then = marginAtWords(m.atThisMenu);
  return now === then && m.atHouseNow.marginPct === null ? now : `${now} / ${then}`;
}

/**
 * DD-r109-25 F3 narrowing (founder 2026-10-12 F3: margins are pre-tax only
 * when the cost is proven pre-tax). The plan's margin is the Inventory
 * advice's, which does not yet know whether a cost includes tax, so the plan
 * carries the same gap and says it, rather than fixing it alone and
 * disagreeing with Inventory.
 */
export const MARGIN_TAX_GAP =
  'Margins use the cost as recorded, as Inventory does. Whether that cost includes tax is not checked yet, so a margin may be off by the tax.';

/**
 * The plan with every margin taken out (r111 menu-r111-3, DD-r110-27). The
 * gateway sends margins only to an owner or a manager (menus.controller plan,
 * pinned in menu-price-corrections-are-role-gated.spec.ts); this is the second
 * lock, so a reply that carries them anyway (a stale gateway, a cached plan
 * from a manager's session on a shared tablet) never puts a cost-derived number
 * in front of staff.
 */
export function withoutMargins(plan: Plan): Plan {
  return {
    ...plan,
    marginReason: null,
    lines: plan.lines.map((l) => ({ ...l, bottle: { ...l.bottle, margin: null }, glass: { ...l.glass, margin: null } })),
  };
}

/** This menu's price would land below the house's target margin ("raise" at this menu's price). */
export function landsBelowTarget(m: PlanKindMargin | null | undefined): boolean {
  return !!m && m.atThisMenu.state === 'raise' && m.targetPct !== null;
}

/** How many of the prices this menu moves land below the house's target margin. */
export function belowTargetCount(lines: PlanLine[]): number {
  return lines.flatMap((l) => [l.bottle, l.glass]).filter((k) => k.result === 'change' && landsBelowTarget(k.margin)).length;
}

const isNew = (l: PlanLine) => l.bottle.result === 'new_wine' || l.glass.result === 'new_wine';

/** What choosing the menu does beside moving a price the house has: said with the count, never only in the fold. */
export function planNewWords(plan: Pick<Plan, 'lines' | 'counts'>): string {
  const added = plan.lines.filter((l) => isNew(l) && lineOutcome(l) === 'changed');
  const unmatched = plan.lines.filter((l) => l.bottle.result === 'not_linked');
  return [
    added.length > 0 ? `${countByKind(added)} new to the house ${added.length === 1 ? 'gets a price' : 'get prices'}.` : null,
    unmatched.length > 0 ? `${countByKind(unmatched)} not matched.` : null,
    plan.counts.blank_kept > 0 ? `${plural(plan.counts.blank_kept, 'blank price stays', 'blank prices stay')} as the house has ${plan.counts.blank_kept === 1 ? 'it' : 'them'}.` : null,
  ].filter(Boolean).join(' ');
}

export function planSentence(plan: Pick<Plan, 'counts' | 'dormantLocks' | 'current' | 'lines' | 'kitchenLines' | 'notOnThisFile'>): string {
  if (plan.current) {
    const left = toCarry(plan);
    return left > 0
      ? `This is already the current menu, but ${plural(left, 'price has', 'prices have')} not reached the house yet. Choosing it again carries ${left === 1 ? 'it' : 'them'}.`
      : 'This is already the current menu. Choosing it again changes nothing.';
  }
  const c = plan.counts;
  const parts: string[] = [];
  if (plan.lines.length > 0) {
    // Each group is named by its lines' kinds ("1 wine and 1 cocktail"), from
    // the section the line was read or set into (r13 walk: a Negroni was a "wine").
    const outcome = plan.lines.map((l) => [l, lineOutcome(l)] as const);
    const changed = outcome.filter(([l, o]) => o === 'changed' && !isNew(l)).map(([l]) => l);
    const added = outcome.filter(([l, o]) => o === 'changed' && isNew(l)).map(([l]) => l);
    const lockedLines = outcome.filter(([, o]) => o === 'locked').map(([l]) => l);
    const same = outcome.filter(([, o]) => o === 'unchanged').map(([l]) => l);
    const heldOn = outcome.filter(([l, o]) => o !== 'locked' && [l.bottle, l.glass].some((k) => k.result === 'held_by_lock'));
    const heldOnChanged = heldOn.reduce(
      (n, [l]) => n + [l.bottle, l.glass].filter((k) => k.result === 'held_by_lock').length,
      0,
    );
    if (changed.length > 0) parts.push(`change the price of ${countByKind(changed)} the house already has`);
    if (added.length > 0)
      parts.push(`add ${countByKind(added)} new to the house at ${added.length === 1 ? 'its menu price' : 'their menu prices'}`);
    if (lockedLines.length > 0)
      parts.push(`leave ${countByKind(lockedLines)} at ${lockedLines.length === 1 ? 'its locked price' : 'their locked prices'}`);
    if (heldOnChanged > 0)
      parts.push(
        `keep ${plural(heldOnChanged, 'locked price', 'locked prices')} on the ${oneNounFor(heldOn.map(([l]) => l))[heldOn.length === 1 ? 0 : 1]} it changes`,
      );
    if (same.length > 0) parts.push(`keep ${countByKind(same)} already at the menu's price`);
  } else {
    // A plan's counts with no lines to count from (never sent by the gateway
    // today) still say what they can, in prices.
    if (c.change > 0) parts.push(`change ${plural(c.change, 'price', 'prices')}`);
    if (c.new_wine > 0) parts.push(`price the wines new to the house (${plural(c.new_wine, 'price', 'prices')})`);
    if (c.held_by_lock > 0)
      parts.push(`leave ${plural(c.held_by_lock, 'locked price', 'locked prices')} as ${c.held_by_lock === 1 ? 'it is' : 'they are'}`);
    if (c.unchanged > 0)
      parts.push(`keep ${plural(c.unchanged, 'price that already matches', 'prices that already match')} the menu`);
  }
  const lead = parts.length ? `Choosing this menu will ${listWords(parts)}.` : 'Choosing this menu changes no price.';
  const more: string[] = [];
  if (c.blank_kept > 0) more.push(`${plural(c.blank_kept, 'price is', 'prices are')} blank on the menu, so the house keeps the one it has, and the line carries a note saying so`);
  const unpriced = plan.lines.filter((l) => l.flag === 'blank_no_house_price').length;
  if (unpriced > 0) more.push(`${plural(unpriced, 'line shows', 'lines show')} no price and the house has none either, so it stays unpriced, and the line carries a note saying so`);
  const unmatchedLines = plan.lines.filter((l) => l.bottle.result === 'not_linked');
  const unmatched = unmatchedLines.length;
  if (unmatched > 0)
    more.push(`${plural(unmatched, 'line is', 'lines are')} not matched to a ${oneNounFor(unmatchedLines)[0]}, so no price`);
  const kitchen = plan.kitchenLines ?? [];
  if (kitchen.length > 0)
    more.push(
      `${plural(kitchen.length, 'kitchen line stays', 'kitchen lines stay')} on the menu and ${kitchen.length === 1 ? 'is' : 'are'} not carried (${kitchen.map((k) => k.name).join(', ')})`,
    );
  const gone = plan.notOnThisFile ?? [];
  if (gone.length > 0)
    more.push(
      // A kitchen line is never in this list (computePlan keeps drinks only), and a drink is not always a wine.
      `${plural(gone.length, 'drink on the current menu is', 'drinks on the current menu are')} not on this file and ${gone.length === 1 ? 'keeps its' : 'keep their'} price`,
    );
  const below = belowTargetCount(plan.lines);
  if (below > 0) more.push(`${plural(below, 'price lands', 'prices land')} below your target margin`);
  if (plan.dormantLocks.length > 0)
    more.push(
      `${plural(plan.dormantLocks.length, 'locked price is', 'locked prices are')} not on this menu and ${plan.dormantLocks.length === 1 ? 'stays' : 'stay'} locked`,
    );
  return more.length ? `${lead} ${more.join('; ')}.` : lead;
}

/**
 * What a new menu changes for the dishes, one sentence per line (r111
 * menu-g2): "Mercimek çorbası: ₺180,00 -> ₺210,00", "New: …", "Not on this
 * menu: …". A blank becoming a price is said in words, never with an arrow.
 * Empty when no menu is replaced.
 */
export function kitchenChangeWords(changes: Plan['kitchenChanges'], currency: string | null = null): string[] {
  if (!changes) return [];
  const m = (minor: number | null) => money(minor === null ? null : minor / 100, currency);
  const glass = (k: 'bottle' | 'glass') => (k === 'glass' ? ' (glass)' : '');
  return [
    ...changes.changed.map((c) =>
      c.how === 'moved'
        ? `${c.name}${glass(c.priceKind)}: ${m(c.wasMinor)} -> ${m(c.nowMinor)}`
        : c.how === 'now_priced'
          ? `${c.name}${glass(c.priceKind)}: now priced at ${m(c.nowMinor)}`
          : `${c.name}${glass(c.priceKind)}: no longer priced`,
    ),
    ...changes.added.map((a) => `New: ${a.name}`),
    ...changes.gone.map((g) => `Not on this menu: ${g.name}`),
    ...changes.notCompared.map((n) =>
      n.why === 'twice' ? `${n.name}: not compared (on the menu twice)` : `${n.name}: printed in another money, not compared`,
    ),
  ];
}

/**
 * r115 menu-g1: one misread price in the house's own money, split so the name
 * can be the link to its plan row. "Rakı Yeni, bottle: the menu reads ₺12.50;
 * the house has ₺1,250.00 now. 100 times lower: the decimal point may be
 * misread." A dish is held against the current menu.
 */
export function misreadWords(m: MisreadPrice, currency: string | null = null): { name: string; rest: string } {
  const at = (minor: number) => money(minor / 100, currency);
  const kind = m.line === 'wine' ? `, ${m.kind}` : m.kind === 'glass' ? ', glass' : '';
  const base = m.line === 'wine' ? `the house has ${at(m.baseMinor)} now` : `the current menu has ${at(m.baseMinor)}`;
  const n = m.how === 'decimal' && m.factor !== null ? m.factor : m.times;
  const tail = m.how === 'decimal' ? ': the decimal point may be misread.' : '.';
  return {
    name: m.name,
    rest: `${kind}: the menu reads ${at(m.menuMinor)}; ${base}. ${n} times ${m.lower ? 'lower' : 'higher'}${tail}`,
  };
}

/** Move focus to a misread price's plan row, opening "Every line" when it is folded. No motion: focus scrolls at once. */
function goToRow(id: string): void {
  const el = typeof document === 'undefined' ? null : document.getElementById(id);
  if (!el) return;
  for (let fold = el.closest('details'); fold; fold = fold.parentElement?.closest('details') ?? null) fold.open = true;
  el.focus();
}

/**
 * The move that matters most when a menu is chosen: how many prices move, the
 * largest one (by the size of the change, in the house's money) and how many
 * locked prices stay. Null when no price moves (r102 menu-critic-3).
 */
export function largestMove(plan: Pick<Plan, 'lines' | 'counts'>): {
  moved: number;
  kept: number;
  name: string;
  kind: 'bottle' | 'glass';
  from: number;
  to: number;
} | null {
  let best: { name: string; kind: 'bottle' | 'glass'; from: number; to: number } | null = null;
  let moved = 0;
  for (const line of plan.lines) {
    for (const k of [line.bottle, line.glass]) {
      if (k.result !== 'change') continue;
      moved += 1;
      if (k.menuPrice === null || k.housePrice === null) continue;
      if (!best || Math.abs(k.menuPrice - k.housePrice) > Math.abs(best.to - best.from)) {
        best = { name: line.name, kind: k.kind, from: k.housePrice, to: k.menuPrice };
      }
    }
  }
  if (moved === 0) return null;
  return { moved, kept: plan.counts.held_by_lock ?? 0, name: best?.name ?? '', kind: best?.kind ?? 'bottle', from: best?.from ?? 0, to: best?.to ?? 0 };
}

/**
 * What stands beside the prices that move, before the choice is made: the ones
 * below the house's target, and what the guests see change among the dishes.
 */
export function planAlsoWords(plan: Pick<Plan, 'lines' | 'kitchenChanges'>): string | null {
  const below = belowTargetCount(plan.lines);
  const d = plan.kitchenChanges;
  const dishes = [
    d?.changed.length ? plural(d.changed.length, 'price changes', 'prices change') : null,
    d?.added.length ? `${d.added.length} new` : null,
    d?.gone.length ? plural(d.gone.length, 'comes off', 'come off') : null,
    d?.notCompared.length ? `${d.notCompared.length} not compared` : null,
  ].filter((w): w is string => w !== null);
  const said = [below > 0 ? `${plural(below, 'price lands', 'prices land')} below your target margin.` : null, dishes.length > 0 ? `Dishes: ${dishes.join(', ')}.` : null].filter(Boolean);
  return said.length > 0 ? said.join(' ') : null;
}

/** One drink that is not on this file, in a line: what it is and what the house keeps. */
export function notOnFileWords(n: NonNullable<Plan['notOnThisFile']>[number], currency: string | null = null): string {
  const name = [n.name, n.vintage].filter(Boolean).join(' ');
  if (!n.inventoryId) return `${name}: not on the house's list, so nothing is kept for it`;
  const kept = [
    n.bottle !== null ? `bottle ${money(n.bottle, currency)}` : null,
    n.glass !== null ? `glass ${money(n.glass, currency)}` : null,
  ].filter(Boolean);
  const locked = n.locked.length ? `, ${n.locked.join(' and ')} locked` : '';
  const gone = n.active === false ? 'the house no longer sells it; its row ' : '';
  return `${name}: ${gone}keeps ${kept.length ? kept.join(', ') : 'no price (it had none)'}${locked}`;
}

/** Who set the price that would be replaced, in words. */
function setWords(k: PlanKind, zone?: string | null): string {
  if (!k.lastSet) return '';
  const who = k.lastSet.by.name ?? (k.lastSet.by.userId ? 'someone whose name is not on record' : 'no person named');
  const how = k.lastSet.source === 'import' ? 'from a menu' : k.lastSet.source === 'agent_accepted' ? 'accepting advice' : 'by hand';
  if (k.lastSet.cleared) return `cleared by ${who} on ${day(k.lastSet.at, zone)}${k.setAfterRead ? ', after this menu was read' : ''}`;
  return `set ${how} by ${who} on ${day(k.lastSet.at, zone)}${k.setAfterRead ? ', after this menu was read' : ''}`;
}

/**
 * The prices this menu would change or leaves held, a price a person set after
 * the menu was read FIRST (the founder's L11 confirmation), the rest in menu
 * order.
 */
export function orderedRows(lines: PlanLine[]): Row[] {
  const rows: Row[] = lines
    .flatMap((line) => [line.bottle, line.glass].map((k) => ({ line, k })))
    .filter((r) => r.k.result === 'change' || r.k.result === 'held_by_lock');
  return [...rows.filter((r) => r.k.setAfterRead === true), ...rows.filter((r) => r.k.setAfterRead !== true)];
}

/** One kind of one line, in the words of what choosing the menu does to it. */
export function kindWords(line: PlanLine, k: PlanKind, currency: string | null = null): string {
  switch (k.result) {
    case 'change':
      return `becomes ${money(k.menuPrice, currency)} (now ${money(k.housePrice, currency)})`;
    case 'unchanged':
      return `already ${money(k.housePrice, currency)}`;
    case 'held_by_lock':
      return `stays ${money(k.lock?.lockedPrice ?? k.housePrice, currency)}, locked`;
    case 'blank_kept':
      return `blank on the menu; the house keeps ${money(k.housePrice, currency)} (noted on the line)`;
    case 'blank_never_priced':
      return line.flag === 'blank_no_house_price' ? 'no price on the menu or at the house (noted on the line)' : EM;
    case 'not_linked':
      return 'not matched to a wine, so no price';
    case 'new_wine':
      return k.menuPrice === null ? EM : `new to the house at ${money(k.menuPrice, currency)}`;
    default:
      // A result this page does not know is still shown, never dropped.
      return String(k.result).replace(/_/g, ' ');
  }
}

export interface Row {
  line: PlanLine;
  k: PlanKind;
}

function KeepSwitch({
  row,
  canManage,
  onChanged,
}: {
  row: Row;
  canManage: boolean;
  onChanged: (said: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const held = row.k.result === 'held_by_lock';
  const act = useMutation({
    mutationFn: async () => {
      if (held && row.k.lock) return releasePriceLock(row.k.lock.lockId, 'released from the menu plan');
      if (!row.line.inventoryId) throw new Error('this line has no wine of the house to lock');
      return lockPrice(row.line.inventoryId, row.k.kind, 'kept from the menu plan');
    },
    onSuccess: (r) => {
      setError(null);
      onChanged(r.sentence);
    },
    onError: (e) => setError(reasonOf(e)),
  });
  if (!canManage) return <span className="cl-dim">{held ? 'Kept (locked)' : EM}</span>;
  // L2: a lock holds a price that exists. A kind the house has no price for
  // has nothing to keep (the gateway would answer 409 nothing_to_lock).
  if (!held && row.k.housePrice === null) return <span className="cl-dim">Nothing to keep yet</span>;
  return (
    <span className="menu-plan__keep">
      <button
        type="button"
        className="cl-btn cl-focus"
        aria-busy={act.isPending || undefined}
        data-on={held ? 'true' : 'false'}
        aria-pressed={held}
        disabled={act.isPending}
        onClick={() => act.mutate()}
        aria-label={`${held ? 'Let the menu set' : 'Keep'} the ${row.k.kind} price of ${row.line.name}`}
      >
        {act.isPending ? 'Saving…' : held ? 'Kept' : 'Keep'}
      </button>
      {error ? (
        <span role="alert" className="cl-note" style={{ display: 'block' }}>
          {error}
        </span>
      ) : null}
    </span>
  );
}

interface MenuPlanProps {
  menuId: string;
  canManage: boolean;
  /** Called with what the choice did, once it is made, and the plan's lines (to name them by kind). */
  onDone: (result: MakeCurrentResult, lines: PlanLine[]) => void;
  onCancel?: () => void;
}

/**
 * Where an opened plan stands on the page decides whether it is brought into
 * view: its top below 60% of the window, or above it, is out of the reader's
 * eye. A plan that opens where the reader is already looking is left still.
 */
export function planNeedsScroll(top: number, viewportHeight: number): boolean {
  return top < 0 || top > viewportHeight * 0.6;
}

/**
 * The plan, brought to the reader. Menu walk 2026-11-12: "Make current" on a
 * kept menu opened its plan under the list, below the fold, and nothing
 * moved, so the click looked like it did nothing. The plan now scrolls its top
 * into view when it opens (instantly for a reader who asked for reduced
 * motion), and its heading takes focus once it has been worked out, so a
 * keyboard or screen-reader user lands on it too.
 */
export function MenuPlan(props: MenuPlanProps) {
  const anchor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = anchor.current;
    if (!el || typeof el.scrollIntoView !== 'function') return;
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    if (!planNeedsScroll(el.getBoundingClientRect().top, vh)) return;
    const reduce =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // 'instant', not 'auto': globals.css puts `scroll-smooth` on <html>,
    // so 'auto' would still glide for a reader who asked for reduced motion.
    el.scrollIntoView({ block: 'start', behavior: reduce ? 'instant' : 'smooth' });
  }, []);
  return (
    // `menu-page` here, not only on /menu: the onboarding draws this plan too, and its buttons and warnings take their look from it.
    <div ref={anchor} className="menu-page" data-testid="menu-plan-anchor" style={{ scrollMarginTop: 16 }}>
      <MenuPlanSheet {...props} />
    </div>
  );
}

/** The first prices shown; the rest are one press away, and the answer above counts them all. */
const SHOWN_FIRST = 6;

function MenuPlanSheet({ menuId, canManage, onDone, onCancel }: MenuPlanProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const focused = useRef(false);
  const queryClient = useQueryClient();
  const [said, setSaid] = useState<string | null>(null);
  const [moved, setMoved] = useState(false);
  const [allPrices, setAllPrices] = useState(false);
  const q = useQuery({ queryKey: ['menu', 'plan', menuId], queryFn: () => getMenuPlan(menuId) });
  const currency = useHouseCurrencyCode();
  const ready = !!q.data;
  useEffect(() => {
    if (!ready || focused.current || !heading.current) return;
    focused.current = true;
    heading.current.focus({ preventScroll: true });
  }, [ready]);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['menu', 'plan', menuId] });

  const choose = useMutation({
    mutationFn: (fingerprint: string) => makeMenuCurrent(menuId, fingerprint),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['menu'] });
      void queryClient.invalidateQueries({ queryKey: ['pricing', 'locks'] });
      onDone(r, q.data?.lines ?? []);
    },
    onError: (e) => {
      if (noAnswer(e)) {
        // The switch commits before the carry runs: look again at what is true now.
        void queryClient.invalidateQueries({ queryKey: ['menu'] });
        return;
      }
      const status = (e as { response?: { status?: number } })?.response?.status;
      if (status === 409) {
        setMoved(true);
        refresh();
      }
    },
  });

  if (q.isLoading) {
    return (
      <p className="cl-said" role="status" >
        Working out what choosing this menu would do…
      </p>
    );
  }
  if (q.isError || !q.data) {
    return (
      <p className="cl-said" role="alert"  data-testid="menu-plan-error">
        What choosing this menu would do could not be worked out ({reasonOf(q.error)}), so it cannot be made current
        yet. Nothing has changed.
      </p>
    );
  }
  const plan = canManage ? q.data : withoutMargins(q.data);
  const replacing = orderedRows(plan.lines);
  const typedAfter = replacing.filter((r) => r.k.setAfterRead === true).length;
  const returned = plan.lines.filter((l) => l.returned);
  const mismatched = plan.lines.filter((l) => l.vintageMismatch);
  const move = largestMove(plan);
  // r109 menu-g4: the margin column only for a reader the gateway sent margins to.
  const showMargin = replacing.some((r) => r.k.margin);

  return (
    <section className="cl-panel menu-plan" aria-labelledby={`plan-h-${menuId}`} data-testid="menu-plan">
      <h3 id={`plan-h-${menuId}`} ref={heading} tabIndex={-1} >
        Before it becomes current
      </h3>
      {(plan.misread ?? []).length > 0 ? (
        <div
          role="note"
          aria-labelledby={`plan-misread-h-${menuId}`}
          className="menu-plan__warn"
          data-testid="menu-plan-misread"
        >
          <p id={`plan-misread-h-${menuId}`} className="menu-line__title">
            Check these prices first
          </p>
          <ul className="menu-words">
            {(plan.misread ?? []).map((m, i) => {
              const w = misreadWords(m, currency);
              const cut = w.rest.indexOf(': ');
              const [kind, rest] = [w.rest.slice(0, cut), w.rest.slice(cut + 2)];
              const target = m.line === 'wine' && m.menuItemId ? `plan-line-${m.menuItemId}` : `plan-dishes-${menuId}`;
              return (
                <li key={`${m.menuItemId ?? m.name}:${m.kind}:${i}`} data-testid="menu-plan-misread-line">
                  <a
                    href={`#${target}`}
                    className="cl-focus"
                    style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}
                    onClick={(e) => {
                      e.preventDefault();
                      goToRow(target);
                    }}
                  >
                    {w.name}
                    {kind}
                  </a>
                  <span className="sr-only">: </span>
                  {rest.split(/(?<=\.) /).map((part, j) => (
                    <p key={part}>{j === 0 ? part : ` ${part}`}</p>
                  ))}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {canManage && !plan.current && move ? (
        <p className="cl-said menu-plan__answer" data-testid="menu-plan-change-summary">
          {plural(move.moved, 'price moves', 'prices move')}.{' '}
          {move.kept > 0 ? `${plural(move.kept, 'locked price stays', 'locked prices stay')}.` : 'No locked price is in the way.'}
          {planNewWords(plan) ? ` ${planNewWords(plan)}` : ''}
        </p>
      ) : null}

      {canManage && !plan.current && move ? null : (
        <p className="cl-said menu-plan__answer" data-testid="menu-plan-sentence">
          {planSentence(plan)}
        </p>
      )}
      {!plan.current && planAlsoWords(plan) ? (
        <p className="cl-said menu-plan__answer" data-testid="menu-plan-also">
          {planAlsoWords(plan)}
        </p>
      ) : null}
      {moved ? (
        <p role="status" className="menu-plan__warn cl-said" data-testid="menu-plan-moved">
          A price or a lock changed since this was shown, so nothing was changed. Here it is again.
        </p>
      ) : null}
      {(() => {
        const clock = plan.timezone === undefined ? null : deviceClockNote(plan.timezone, plan.timezoneReason);
        return clock ? <p className="cl-note" data-testid="menu-plan-clock">{clock}</p> : null;
      })()}
      {plan.marginReason ? <p className="cl-note" data-testid="menu-plan-margin-reason">{plan.marginReason}</p> : null}
      {!plan.namesReadable ? (
        <p className="cl-note">Some names could not be read ({plan.namesReason}). The prices below are exact.</p>
      ) : null}

      {replacing.length > 0 ? (
        <>
          {typedAfter > 0 ? (
            <p className="menu-plan__warn cl-said" data-testid="menu-plan-typed-after">
              This menu would replace {plural(typedAfter, 'price', 'prices')} a person set after it was read
              {plan.readAt ? ` (${day(plan.readAt, plan.timezone)})` : ''}
              {canManage ? ', unless kept' : ''}.
            </p>
          ) : null}
          <details className="menu-fold">
            <summary className="cl-focus">
              Price changes ({replacing.length})
            </summary>
            <div className="menu-plan__prices">
              {canManage && !plan.current && move?.name ? (
                <p className="cl-said" data-testid="menu-plan-largest">
                  The largest is {move.name}, {move.kind}: {money(move.from, currency)} to {money(move.to, currency)}.
                </p>
              ) : null}
              <Why label={showMargin ? 'What Keep and the margin mean' : 'What Keep does'}>
                <p>
                  {canManage
                    ? 'Keep one to hold it at the house price until a person changes it.'
                    : 'An owner or a manager can keep one as it is.'}
                </p>
                <p>A lock holds a price at this house only.</p>
                {showMargin ? <p data-testid="menu-plan-margin-tax">{MARGIN_TAX_GAP}</p> : null}
              </Why>
              {showMargin ? <p className="cl-note menu-plan__col">Margin now / at this menu</p> : null}
              <ul className="menu-lines" data-testid="menu-plan-prices">
                {(allPrices ? replacing : replacing.slice(0, SHOWN_FIRST)).map((r) => (
                  <li
                    key={`${r.line.menuItemId}:${r.k.kind}`}
                    className="menu-line menu-plan__row"
                    data-testid="menu-plan-row"
                    data-after-read={r.k.setAfterRead === true ? 'true' : 'false'}
                  >
                    <div className="menu-line__name">
                      <span className="menu-line__title">
                        {r.line.name}, {r.k.kind}
                      </span>
                      <span className="menu-line__about">
                        {r.k.result === 'held_by_lock' && r.k.lock
                          ? `Stays ${money(r.k.lock.lockedPrice, currency)}: locked by ${r.k.lock.lockedBy.name ?? 'someone whose name is not on record'} on ${day(r.k.lock.lockedAt, plan.timezone)}`
                          : setWords(r.k, plan.timezone)
                            ? setWords(r.k, plan.timezone)!.replace(/^./, (c) => c.toUpperCase())
                            : r.k.housePrice === null
                              ? 'No price has been set yet'
                              : null}
                      </span>
                    </div>
                    <div className="menu-plan__figures">
                      <span className="menu-plan__move">
                        <span className="sr-only">House now </span>
                        <span className="cl-dim">{r.k.housePrice === null ? 'none' : money(r.k.housePrice, currency)}</span>
                        <span aria-hidden> → </span>
                        <span className="sr-only">, this menu </span>
                        <span>{money(r.k.menuPrice, currency)}</span>
                      </span>
                      {showMargin ? (
                        <span className="menu-line__about" data-testid="menu-plan-margin">
                          {marginWords(r.k.margin) ?? EM}
                          {r.k.result === 'change' && landsBelowTarget(r.k.margin) ? (
                            <span style={{ display: 'block', color: 'var(--warn)' }} data-testid="menu-plan-below-target">
                              below your {pctWords(r.k.margin!.targetPct!)} target
                            </span>
                          ) : null}
                        </span>
                      ) : null}
                    </div>
                    <KeepSwitch
                      row={r}
                      canManage={canManage}
                      onChanged={(s) => {
                        setSaid(s);
                        setMoved(false);
                        refresh();
                      }}
                    />
                  </li>
                ))}
              </ul>
              {!allPrices && replacing.length > SHOWN_FIRST ? (
                <button type="button" className="cl-btn cl-focus" onClick={() => setAllPrices(true)}>
                  Show all {replacing.length} prices
                </button>
              ) : null}
            </div>
          </details>
        </>
      ) : null}

      {returned.length > 0 || mismatched.length > 0 ? (
        <ul className="menu-words" data-testid="menu-plan-returned">
          {returned.map((l) => (
            <li key={`r-${l.menuItemId}`}>
              {l.name} comes back with this menu and its lock still holds
              {l.house?.wineName ? ` (the house's ${l.house.wineName}${l.house.vintage ? ` ${l.house.vintage}` : ''})` : ''}.
            </li>
          ))}
          {mismatched.map((l) => (
            <li key={`v-${l.menuItemId}`} role="note">
              Check this one: the menu reads {l.name}
              {l.vintage ? ` ${l.vintage}` : ''}, and the locked wine it is linked to is the {l.house?.vintage ?? 'unknown'} vintage.
            </li>
          ))}
        </ul>
      ) : null}

      {(() => {
        const words = kitchenChangeWords(plan.kitchenChanges, currency);
        return words.length > 0 ? (
          <details className="menu-fold">
            <summary className="cl-focus">Dish changes ({words.length})</summary>
            <div id={`plan-dishes-${menuId}`} tabIndex={-1} data-testid="menu-plan-dish-changes">
              <ul className="menu-words">
                {words.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          </details>
        ) : null;
      })()}

      {plan.lines.length + (plan.notOnThisFile ?? []).length + plan.dormantLocks.length > 0 ? (
      <details className="menu-fold" data-testid="menu-plan-more">
        <summary className="cl-focus">Everything else</summary>
        <div className="menu-plan__prices">
          {canManage && !plan.current && move ? (
            <p className="cl-said" data-testid="menu-plan-sentence">
              {planSentence(plan)}
            </p>
          ) : null}
          {plan.lines.length > 0 ? (
            <details className="menu-fold" data-testid="menu-plan-every-line">
              <summary className="cl-focus">
                Every line on this menu ({plan.lines.length})
              </summary>
              <div className="menu-plan__table">
                <table className="cl-table mdv-cards">
                  <thead>
                    <tr>
                      <th>Wine</th>
                      <th>Bottle</th>
                      <th>Glass</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.lines.map((l) => (
                      <tr key={`all-${l.menuItemId}`} id={`plan-line-${l.menuItemId}`} tabIndex={-1} data-testid="menu-plan-line">
                        <td>
                          {l.name}
                          {l.vintage ? ` ${l.vintage}` : ''}
                        </td>
                        <td className="cl-dim" data-label="Bottle">{kindWords(l, l.bottle, currency)}</td>
                        <td className="cl-dim" data-label="Glass">{kindWords(l, l.glass, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ) : null}

          {(plan.notOnThisFile ?? []).length > 0 ? (
            <details className="menu-fold" data-testid="menu-plan-not-on-file">
              <summary className="cl-focus">On the current menu, not on this one ({(plan.notOnThisFile ?? []).length})</summary>
              <p className="cl-said">
                Not on this file: what the current menu lists and this one does not. Choosing it leaves{' '}
                {(plan.notOnThisFile ?? []).length === 1 ? 'it as it is' : 'them as they are'}: the price, the
                house&apos;s row and any lock stay.
              </p>
              <ul className="menu-words">
                {(plan.notOnThisFile ?? []).map((n) => (
                  <li key={n.menuItemId} data-testid="menu-plan-not-on-file-line">
                    {notOnFileWords(n, currency)}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}

          {plan.dormantLocks.length > 0 ? (
            <details className="menu-fold" data-testid="menu-plan-dormant">
              <summary className="cl-focus">Locked, and not on this menu ({plan.dormantLocks.length})</summary>
              <p className="cl-said">Locked, and not on this menu. They stay locked and unchanged:</p>
              <ul className="menu-words">
                {plan.dormantLocks.map((d) => (
                  <li key={d.lockId}>
                    {d.wineName ?? 'A wine'} ({d.kind}) at {money(d.lockedPrice, currency)}
                    {d.active === false ? ', removed from inventory' : ''}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      </details>
      ) : null}

      {!canManage ? (
        <p className="cl-note">An owner or a manager chooses the current menu. Every price here is read at this house only.</p>
      ) : null}
      <div className="menu-plan__bar">
        {said ? (
          <p role="status" className="cl-said">
            {said}
          </p>
        ) : null}
        {choose.isError && !moved ? (
          <p role="alert" className="cl-said">
            {(() => {
              // The gateway's own sentence may already say nothing was changed.
              if (noAnswer(choose.error))
                return 'Mudavym did not answer in time, so the menu may now be current. Look at the menu again before choosing it a second time.';
              const why = reasonOf(choose.error).trim().replace(/\.+$/, '');
              return `It was not made current: ${why}.${/nothing (was|has) changed$/i.test(why) ? '' : ' Nothing has changed.'}`;
            })()}
          </p>
        ) : null}
        <div className="menu-acts">
          {canManage && (!plan.current || toCarry(plan) > 0) ? (
            <button
              type="button"
              className="cl-btn cl-focus"
              data-main="true"
              aria-busy={choose.isPending || undefined}
              disabled={choose.isPending}
              onClick={() => choose.mutate(plan.fingerprint)}
            >
              {plan.current
                ? choose.isPending ? 'Carrying…' : `Finish carrying ${plural(toCarry(plan), 'price', 'prices')}`
                : choose.isPending ? 'Making it current…' : 'Make it current'}
            </button>
          ) : null}
          {onCancel ? (
            <button type="button" className="cl-btn cl-focus" onClick={onCancel} disabled={choose.isPending}>
              Not now
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}

export default MenuPlan;
