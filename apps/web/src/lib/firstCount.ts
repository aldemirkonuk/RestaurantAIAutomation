/**
 * onboarding-r110-g2, the pure parts of /house/count: which goods are left
 * to count, the walk's order (shelf, then name), and what a typed count means.
 */

export interface CountGood {
  id: string
  name: string
  /** The good's own unit (ADR 0070: an integer quantity plus its uom). */
  uom: string | null
  locationId: string | null
  lastCountedAt: string | null
  /** The good's par (threshold_min) in its own unit; null when none is set. */
  par: number | null
  /** The good's own vendor; null when it has none. */
  providerId: string | null
  /** The house itself stated this par (restaurant_inventory.par_stated_at), e.g. kept from its till. */
  parStated?: boolean
  /** What the server holds on hand now (stock_live), in the good's own unit; null when unread. */
  onHand?: number | null
}

type Raw = Record<string, unknown>

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** One gateway inventory row as the walk needs it; null when it is not a live good. */
export function toCountGood(row: unknown): CountGood | null {
  const r = (row ?? {}) as Raw
  const id = text(r.id)
  if (!id) return null
  if (r.isActive === false || r.is_active === false) return null
  const unitType = text(r.unit_type)
  return {
    id,
    name: text(r.wineName) ?? text(r.display_name) ?? text(r.wine_name) ?? 'A good with no name',
    uom: text(r.uom) ?? (unitType ? unitType.toLowerCase() : null),
    locationId: text(r.storage_location_id) ?? text(r.storageLocationId),
    lastCountedAt: text(r.lastCountedAt) ?? text(r.last_counted_at),
    par: wholePar(r.thresholdMin ?? r.threshold_min),
    providerId: text(r.providerId) ?? text(r.provider_id),
    parStated: text(r.parStatedAt) !== null || text(r.par_stated_at) !== null,
    onHand: wholeOnHand(r.stockLive ?? r.stock_live),
  }
}

/** A par is a whole number above zero; anything else is "no par". */
function wholePar(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null
}

/** On hand is a whole number at or above zero; anything else is unread. */
function wholeOnHand(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null
}

/** One good the first count can draft an order for (onboarding-r111-g1). */
export interface FirstOrderLine {
  goodId: string
  name: string
  /** Bottles: par minus what this walk counted. */
  qty: number
  /** The good's vendor, or the book's only vendor; null means "pick a vendor on Orders". */
  providerId: string | null
}

/**
 * The first orders, from this walk's own counts (onboarding-r111-g1).
 * qty = max(0, par - counted), in bottles. Left out: a good this walk did not
 * count (a Skip is unknown, not 0), a good with no par, a good whose par is a
 * default the house never chose (`parsConfigured` false), a good at qty 0, and a
 * good counted in another unit (its par and count are not bottles, and the
 * goods carry no pack size to turn them into bottles).
 */
/**
 * The pars the system sets itself when a house has chosen none: 3 from a menu
 * scan (restaurants.default_threshold_min ?? 3) and 6 from a bulk or manual
 * create (inventory.service.ts). A par with one of these values is not known to
 * be the house's own until the house has confirmed its pars
 * (restaurants.threshold_configured).
 */
export const DEFAULT_PARS: readonly number[] = [3, 6]

/**
 * True when the house has not chosen its pars and this good's par is one the
 * system set. A par the house stated itself (kept from its till's sales,
 * r112 onboarding g1) is chosen whatever its value.
 */
export function parIsUnchosen(par: number | null, parsConfigured: boolean, parStated = false): boolean {
  return !parsConfigured && !parStated && par !== null && DEFAULT_PARS.includes(par)
}

export function firstOrderLines(
  goods: CountGood[],
  counted: Record<string, number>,
  onlyVendorId: string | null = null,
  parsConfigured = true,
): FirstOrderLine[] {
  const lines: FirstOrderLine[] = []
  for (const g of goods) {
    const have = counted[g.id]
    if (typeof have !== 'number' || g.par === null) continue
    if (parIsUnchosen(g.par, parsConfigured, g.parStated)) continue
    if (g.uom !== null && g.uom !== 'bottle') continue
    const qty = Math.max(0, g.par - have)
    if (qty === 0) continue
    lines.push({ goodId: g.id, name: g.name, qty, providerId: g.providerId ?? onlyVendorId })
  }
  return lines
}

/** Goods no count has reached yet. A counted good drops out of a resumed walk. */
export function notCounted(goods: CountGood[]): CountGood[] {
  return goods.filter((g) => g.lastCountedAt === null)
}

/**
 * Shelf to sheet: by storage location, then by name. A location the house
 * named sorts by that name; one whose name could not be read keeps its goods
 * together after the named ones; a good with no location comes last.
 */
export function shelfOrder(goods: CountGood[], locationNames: Map<string, string>, locale?: string): CountGood[] {
  const rank = (g: CountGood): [number, string] => {
    if (g.locationId === null) return [2, '']
    const name = locationNames.get(g.locationId)
    return name ? [0, name] : [1, g.locationId]
  }
  const cmp = (a: string, b: string) => a.localeCompare(b, locale, { sensitivity: 'base', numeric: true })
  return [...goods].sort((a, b) => {
    const [ra, ka] = rank(a)
    const [rb, kb] = rank(b)
    if (ra !== rb) return ra - rb
    return cmp(ka, kb) || cmp(a.name, b.name) || a.id.localeCompare(b.id)
  })
}

/**
 * Every unit counts whole (ADR 0070: quantities stay integer and the unit
 * belongs to the item; the uom CHECK is bottle, case, keg, pack, each,
 * glass, shot, ml, l, mg, g, kg). The gateway rounds a decimal
 * (inventory.service.ts recordSpotCount `Math.round`), so one typed here
 * would be written as a number nobody counted. A part kg or l is refused.
 */
export type TypedCount =
  | { kind: 'empty' }
  | { kind: 'count'; qty: number }
  | { kind: 'decimal' }
  | { kind: 'negative' }
  | { kind: 'unreadable' }

/** What the field says. Empty is not zero: it writes nothing. A decimal is refused in every unit. */
export function readTypedCount(typed: string): TypedCount {
  const s = typed.trim()
  if (s === '') return { kind: 'empty' }
  if (/^-/.test(s)) return { kind: 'negative' }
  // stock_live is a Postgres integer: a count past it cannot be written.
  if (/^\d+$/.test(s)) return Number(s) <= 2147483647 ? { kind: 'count', qty: Number(s) } : { kind: 'unreadable' }
  if (/^\d*[.,]\d+$|^\d+[.,]$/.test(s)) return { kind: 'decimal' }
  return { kind: 'unreadable' }
}

const UNIT_WORDS: Record<string, string> = {
  bottle: 'bottles',
  case: 'cases',
  keg: 'kegs',
  pack: 'packs',
  glass: 'glasses',
  shot: 'shots',
}

/** The unit, as the card says it after the number. */
export function unitWord(uom: string | null): string {
  return uom === null ? 'bottles' : (UNIT_WORDS[uom] ?? uom)
}

/**
 * onboarding-r113-g1: the count split by shelf. A share link names one shelf
 * (`?shelf=<storage location id>`); goods with no shelf get their own link.
 */
export const NO_SHELF = 'none'

export interface Shelf {
  id: string
  name: string
  total: number
  counted: number
}

/** The link that walks one shelf. */
export function shelfHref(id: string): string {
  return `/house/count?shelf=${encodeURIComponent(id)}`
}

/** The goods one shelf holds. */
export function onShelf(goods: CountGood[], shelf: string): CountGood[] {
  return goods.filter((g) => (shelf === NO_SHELF ? g.locationId === null : g.locationId === shelf))
}

/** Every shelf that holds a good, in walk order, with how many of its goods any count has reached. */
export function shelvesOf(goods: CountGood[], locationNames: Map<string, string>, locale?: string): Shelf[] {
  const out = new Map<string, Shelf>()
  for (const g of shelfOrder(goods, locationNames, locale)) {
    const id = g.locationId ?? NO_SHELF
    const shelf =
      out.get(id) ??
      { id, name: g.locationId === null ? 'Not on a shelf' : (locationNames.get(id) ?? 'A shelf with no name'), total: 0, counted: 0 }
    shelf.total += 1
    if (g.lastCountedAt !== null) shelf.counted += 1
    out.set(id, shelf)
  }
  return [...out.values()]
}

/** True when the house holds this shelf: a named location, a location one of its goods sits on, or "no shelf". */
export function shelfInHouse(shelf: string, goods: CountGood[], locationNames: Map<string, string>): boolean {
  return shelf === NO_SHELF || locationNames.has(shelf) || goods.some((g) => g.locationId === shelf)
}

const sameLocalDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/**
 * The whole-house end's counts: the server's on-hand of every good counted
 * today, whoever counted it. A spot count is absolute, so the last write on a
 * shelf is the one the server holds; this walk's own numbers are not read.
 */
export function todaysOnHand(goods: CountGood[], now: Date = new Date()): Record<string, number> {
  const out: Record<string, number> = {}
  for (const g of goods) {
    if (g.lastCountedAt === null || typeof g.onHand !== 'number') continue
    const at = new Date(g.lastCountedAt)
    if (Number.isNaN(at.getTime()) || !sameLocalDay(at, now)) continue
    out[g.id] = g.onHand
  }
  return out
}
