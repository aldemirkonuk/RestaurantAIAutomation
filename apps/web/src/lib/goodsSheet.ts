/**
 * A house's own bottle list, brought from a sheet (onboarding-r111-g2).
 *
 * Read in the browser, CSV only. Nothing here guesses a number: a size, a par
 * or a vendor that cannot be read exactly is left unset and the row is listed,
 * so the person sees what was not taken. No quantity is ever read as stock:
 * the first count states stock (ADR 0016/0020).
 *
 * A cost column is read strictly (ADR 0405): a bare number, or one with the
 * house's own money sign or code, is kept on the good the sheet creates, in the
 * house's money, and the good's first count books it. Anything else is left
 * unset and its row listed. A column named only "price" is not taken as cost:
 * on a bottle list it is as often the menu's sell price.
 */
import type { BulkInventoryLine } from '../services/api/types'
import { vendorKey } from './sheetVendors'

/** A sheet over this many goods is refused in words (the bulk door takes 500). */
export const SHEET_MAX_ROWS = 500
/** Goods per request: well under the gateway's @ArrayMaxSize(500). */
export const SHEET_CHUNK = 100
/** The gateway's WineDraftDto.name @MaxLength(300). */
const NAME_MAX = 300
const PAR_MAX = 100000

export type SheetRead =
  | { ok: true; header: string[]; rows: string[][] }
  | { ok: false; reason: 'empty' | 'no-rows' | 'one-column' }
  | { ok: false; reason: 'too-many'; rows: number }

/** Delimiter of the header line: the one used most outside quotes (`;` from EU spreadsheets). */
function delimiterOf(text: string): string {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 }
  let quoted = false
  for (const ch of text) {
    if (ch === '"') quoted = !quoted
    else if (!quoted && (ch === '\n' || ch === '\r')) break
    else if (!quoted && ch in counts) counts[ch] += 1
  }
  let best = ','
  for (const d of [';', '\t']) if (counts[d] > counts[best]) best = d
  return best
}

/** RFC 4180 records: quoted fields, "" inside quotes, CRLF or LF. */
export function parseCsv(text: string, only?: string): string[][] {
  const src = text.replace(/^\uFEFF/, '')
  const delim = only ?? delimiterOf(src)
  const records: string[][] = []
  let field = ''
  let record: string[] = []
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === delim) {
      record.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      record.push(field)
      records.push(record)
      record = []
      field = ''
    } else field += ch
  }
  if (field !== '' || record.length > 0) {
    record.push(field)
    records.push(record)
  }
  return records.filter((r) => r.some((c) => c.trim() !== ''))
}

export function readSheet(text: string): SheetRead {
  return shape(parseCsv(text))
}

/**
 * Cells copied from Excel, Numbers or Sheets: tab-separated, a cell with a line
 * break or a quote wrapped in quotes, empty rows trailing. Only a tab splits, so
 * "12,50 EUR" stays one cell. Cells are display text; the cost and size readers
 * below read them as they read a CSV, and nothing more is inferred. No tab at all
 * means no header row came along: refused, not guessed.
 */
export function readPastedSheet(text: string): SheetRead {
  if (!text.includes('\t')) return text.trim() === '' ? { ok: false, reason: 'empty' } : { ok: false, reason: 'one-column' }
  return shape(parseCsv(text, '\t'))
}

function shape(records: string[][]): SheetRead {
  if (records.length === 0) return { ok: false, reason: 'empty' }
  const [header, ...rows] = records
  if (rows.length === 0) return { ok: false, reason: 'no-rows' }
  if (rows.length > SHEET_MAX_ROWS) return { ok: false, reason: 'too-many', rows: rows.length }
  return { ok: true, header: header.map((h) => h.trim()), rows }
}

/** Column index per field; null = not in this sheet. Name is required. */
export interface SheetMapping {
  name: number | null
  size: number | null
  par: number | null
  vendor: number | null
  cost: number | null
}

const GUESS: Record<keyof SheetMapping, RegExp> = {
  name: /^(name|wine|wine name|item|item name|product|product name|drink|label|description)$/i,
  size: /^(size|bottle size|volume|format|btl size)$/i,
  par: /^(par|par level|min|minimum|reorder point)$/i,
  vendor: /^(vendor|supplier|provider|distributor)$/i,
  cost: /^(cost|unit cost|cost per bottle|bottle cost|cost price|purchase price|wholesale|wholesale price)$/i,
}

export function guessMapping(header: string[]): SheetMapping {
  const find = (re: RegExp) => {
    const i = header.findIndex((h) => re.test(h.trim()))
    return i === -1 ? null : i
  }
  return {
    name: find(GUESS.name),
    size: find(GUESS.size),
    par: find(GUESS.par),
    vendor: find(GUESS.vendor),
    cost: find(GUESS.cost),
  }
}

const UNIT_ML: Record<string, number> = { ml: 1, cl: 10, l: 1000, lt: 1000, ltr: 1000, litre: 1000, liter: 1000 }

/** "750 ml", "75 cl", "0,75 l", "1.5L" to whole ml; anything else (a bare "750" included) is null. */
export function readSizeMl(cell: string): number | null {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*(ml|cl|l|lt|ltr|litre|liter)\.?\s*$/i.exec(cell)
  if (!m) return null
  const ml = Number(m[1].replace(',', '.')) * UNIT_ML[m[2].toLowerCase()]
  const whole = Math.round(ml)
  if (Math.abs(ml - whole) > 1e-6) return null
  // The gateway's bottleSizeMl takes 50..18000.
  return whole >= 50 && whole <= 18000 ? whole : null
}

/** A par is a whole number of 0 or more; '' is "not stated"; anything else is unread. */
export function readPar(cell: string): { stated: false } | { stated: true; par: number | null } {
  const t = cell.trim()
  if (t === '') return { stated: false }
  if (!/^\d+$/.test(t)) return { stated: true, par: null }
  const n = Number(t)
  return { stated: true, par: n <= PAR_MAX ? n : null }
}

/** The house's money as a sheet may write it: its code, and its sign(s). */
function moneyMarks(houseCode: string | null): string[] {
  if (!houseCode) return []
  const marks = new Set([houseCode.toUpperCase()])
  for (const currencyDisplay of ['symbol', 'narrowSymbol'] as const) {
    try {
      const part = new Intl.NumberFormat('en', { style: 'currency', currency: houseCode, currencyDisplay })
        .formatToParts(1)
        .find((p) => p.type === 'currency')
      if (part) marks.add(part.value.toUpperCase())
    } catch {
      // A code Intl does not know: the code itself is the only mark.
    }
  }
  return [...marks]
}

/**
 * A cost per unit, ADR 0405. "12", "12.5", "12,50", "1.234,50" (EU), each with
 * the house's own code or sign at either end, read to a number above 0 with at
 * most two decimals. '' is "not stated"; anything else (another money, a
 * thousands comma such as "1,234.50", three decimals, 0) is unread: never guessed.
 */
export function readCost(cell: string, houseCode: string | null): { stated: false } | { stated: true; cost: number | null } {
  const t = cell.trim()
  if (t === '') return { stated: false }
  let bare = t
  const upper = t.toUpperCase()
  for (const mark of moneyMarks(houseCode)) {
    if (upper.startsWith(mark)) {
      bare = t.slice(mark.length).trim()
      break
    }
    if (upper.endsWith(mark)) {
      bare = t.slice(0, t.length - mark.length).trim()
      break
    }
  }
  let n: number | null = null
  if (/^\d+([.,]\d{1,2})?$/.test(bare)) n = Number(bare.replace(',', '.'))
  else if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(bare)) n = Number(bare.replace(/\./g, '').replace(',', '.'))
  return { stated: true, cost: n !== null && n > 0 && n <= 9999999999 ? n : null }
}

export function nameKey(name: string, sizeMl: number | null): string {
  return `${wineKey(name)}|${sizeMl ?? ''}`
}

/**
 * The gateway keeps one row per wine per house (UNIQUE restaurant_id +
 * master_wine_id) and resolves a sheet line on its name alone, so the sheet
 * is folded on the name without the size.
 */
export function wineKey(name: string): string {
  return name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
}

export interface SheetGood {
  /** 1-based sheet row (the header is row 1). */
  row: number
  name: string
  sizeMl: number | null
  par: number | null
  providerId: string | null
  /** ADR 0405: the cost per unit the sheet states, in the house's money; null = none. */
  statedCost: number | null
}

export interface SheetNotes {
  noName: number[]
  nameTooLong: number[]
  sizeUnread: Array<{ row: number; value: string }>
  parUnread: Array<{ row: number; value: string }>
  vendorUnknown: Array<{ row: number; value: string }>
  costUnread: Array<{ row: number; value: string }>
  /** Rows folded into an earlier row with the same name and size. */
  repeats: number
  /** Rows with the name of an earlier row but another size: one size per wine, so they stay out. */
  otherSize: number[]
}

export function buildGoods(
  rows: string[][],
  mapping: SheetMapping,
  vendors: Array<{ id: string; name: string }>,
  houseCode: string | null = null,
): { goods: SheetGood[]; notes: SheetNotes } {
  const notes: SheetNotes = {
    noName: [],
    nameTooLong: [],
    sizeUnread: [],
    parUnread: [],
    vendorUnknown: [],
    costUnread: [],
    repeats: 0,
    otherSize: [],
  }
  const goods: SheetGood[] = []
  if (mapping.name === null) return { goods, notes }
  const vendorByName = new Map(vendors.map((v) => [vendorKey(v.name), v.id]))
  const seen = new Map<string, number | null>()
  rows.forEach((cells, i) => {
    const row = i + 2
    const cell = (col: number | null) => (col === null ? '' : (cells[col] ?? '').trim())
    const name = cell(mapping.name).replace(/\s+/g, ' ')
    if (!name) return void notes.noName.push(row)
    if (name.length > NAME_MAX) return void notes.nameTooLong.push(row)

    const sizeText = cell(mapping.size)
    const sizeMl = sizeText ? readSizeMl(sizeText) : null
    if (sizeText && sizeMl === null) notes.sizeUnread.push({ row, value: sizeText })

    const parText = cell(mapping.par)
    const parRead = readPar(parText)
    const par = parRead.stated ? parRead.par : null
    if (parRead.stated && parRead.par === null) notes.parUnread.push({ row, value: parText })

    const vendorText = cell(mapping.vendor)
    const providerId = vendorText ? (vendorByName.get(vendorKey(vendorText)) ?? null) : null
    if (vendorText && providerId === null) notes.vendorUnknown.push({ row, value: vendorText })

    const costText = cell(mapping.cost)
    const costRead = readCost(costText, houseCode)
    const statedCost = costRead.stated ? costRead.cost : null
    if (costRead.stated && costRead.cost === null) notes.costUnread.push({ row, value: costText })

    const key = wineKey(name)
    if (seen.has(key)) {
      if (seen.get(key) === sizeMl) notes.repeats += 1
      else notes.otherSize.push(row)
      return
    }
    seen.set(key, sizeMl)
    goods.push({ row, name, sizeMl, par, providerId, statedCost })
  })
  return { goods, notes }
}

/**
 * The bulk lines. Never `stockLive`; a cost only as `statedCost` (ADR 0405),
 * which the gateway keeps on a good it creates. A par the sheet did not
 * state is sent as 0, not left to the door's default of 6: a par nobody set
 * would draft orders from the first count (onboarding-r111-g1).
 */
export function toBulkLines(goods: SheetGood[]): BulkInventoryLine[] {
  return goods.map((g) => ({
    wineDraft: { name: g.name },
    thresholdMin: g.par ?? 0,
    ...(g.sizeMl !== null ? { bottleSizeMl: g.sizeMl } : {}),
    ...(g.providerId !== null ? { providerId: g.providerId } : {}),
    ...(g.statedCost !== null ? { statedCost: g.statedCost } : {}),
  }))
}

export function chunks<T>(xs: T[], size = SHEET_CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size))
  return out
}
