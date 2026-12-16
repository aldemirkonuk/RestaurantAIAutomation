/**
 * The vendors a sheet names that the house does not keep yet (onboarding-r114-g2).
 * Pure: folding the names, and telling a typo of a vendor on the book from a new vendor.
 */

export type SheetVendorRef = { id: string; name: string }
export type UnknownVendorNote = { row: number; value: string }

/** One spelling for one vendor: case, outer and inner spaces do not tell two vendors apart. */
export function vendorKey(name: string): string {
  return name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
}

/** True when a and b differ by one insertion, deletion, substitution or swap of neighbours. */
export function oneEditAway(a: string, b: string): boolean {
  if (a === b) return false
  const la = a.length
  const lb = b.length
  if (Math.abs(la - lb) > 1) return false
  let i = 0
  while (i < la && i < lb && a[i] === b[i]) i++
  if (la === lb) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)
  }
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1)
}

/** Names shorter than this are never called typos: one edit is a different word. */
const NEAR_MIN = 5

export interface SheetVendorName {
  key: string
  /** The first spelling the sheet used. */
  name: string
  rows: number[]
  /** A vendor already on the book that this name is one edit away from. */
  near: SheetVendorRef | null
}

/** The distinct names the sheet used that no vendor on the book has, in sheet order. */
export function distinctUnknownVendors(unknown: UnknownVendorNote[], vendors: SheetVendorRef[]): SheetVendorName[] {
  const onBook = new Map(vendors.map((v) => [vendorKey(v.name), v]))
  const out = new Map<string, SheetVendorName>()
  for (const u of unknown) {
    const key = vendorKey(u.value)
    if (key === '' || onBook.has(key)) continue
    const held = out.get(key)
    if (held) {
      held.rows.push(u.row)
      continue
    }
    let near: SheetVendorRef | null = null
    if (key.length >= NEAR_MIN) {
      for (const [k, v] of onBook) {
        if (k.length >= NEAR_MIN && oneEditAway(key, k)) {
          near = v
          break
        }
      }
    }
    out.set(key, { key, name: u.value.trim().replace(/\s+/g, ' '), rows: [u.row], near })
  }
  return [...out.values()]
}
