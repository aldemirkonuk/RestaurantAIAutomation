import { ActButton } from '@/components/mudavym'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import './HouseContents.css'
import { Why } from '../components/mudavym/Why'
import { BrandMark } from '../components/brand/BrandMark'
import { useAuth } from '../contexts/AuthContext'
import { bulkCreateInventoryItems } from '../services/api/inventory'
import { fetchProviders } from '../services/api/providers'
import { getErrorStatus, isUnconfirmedWrite } from '../services/api/client'
import { useHouseCurrencyCode } from '../hooks/queries/useHouseCurrencyCode'
import {
  buildGoods,
  chunks,
  guessMapping,
  readPastedSheet,
  readSheet,
  SHEET_MAX_ROWS,
  toBulkLines,
  type SheetGood,
  type SheetMapping,
  type SheetRead,
} from '../lib/goodsSheet'
import { distinctUnknownVendors } from '../lib/sheetVendors'
import { SheetVendorsAsk } from '../components/onboarding/SheetVendorsAsk'
import { TakeBackSheet } from '../components/onboarding/TakeBackSheet'
import { RecentSheets } from '../components/onboarding/RecentSheets'

/**
 * /house/sheet: a house brings the bottle list it already keeps (onboarding-r111-g2).
 *
 * CSV only, read here in the browser. Goods the house already keeps are skipped
 * and left as they are (the gateway's createOnly), and no stock is written: the
 * first count states stock. Motion: none. The preview holds its height.
 */

const PREVIEW_ROWS = 20
const NAMES_SHOWN = 20

type Vendors = Array<{ id: string; name: string }> | 'unread' | null

interface Outcome {
  created: number
  skipped: number
  /** Rows that named a wine this same sheet had already added. */
  sameSheet: number
  /** Goods the house removed earlier: left removed. */
  removed: number
  /** ADR 0405: created goods whose sheet cost was kept, and not kept (no house money). */
  costsKept: number
  costsNotKept: number
  /** Goods the gateway answered as failed. */
  failed: SheetGood[]
  /** Goods never answered: their request did not go through. */
  notSent: SheetGood[]
  /** The refusal was the gateway not knowing createOnly yet. */
  oldGateway: boolean
  /** r115: a request went out and no answer came: some of its goods may be in. */
  unanswered: boolean
  /** r115: each part of the sheet the gateway kept as a sheet, to take back. */
  importIds: string[]
}

function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(file)
  })
}

function namesOf(goods: SheetGood[]): string {
  const shown = goods.slice(0, NAMES_SHOWN).map((g) => g.name)
  const more = goods.length - shown.length
  return shown.join(', ') + (more > 0 ? `, and ${more} more` : '')
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function sheetRefused(read: Exclude<SheetRead, { ok: true }>): string {
  if (read.reason === 'too-many') {
    return `This sheet has ${read.rows} rows. Bring up to ${SHEET_MAX_ROWS} at a time: split it into smaller sheets.`
  }
  if (read.reason === 'one-column') return 'Nothing here is split into columns: copy the header row too, then paste again.'
  if (read.reason === 'no-rows') return 'This sheet has a heading row and nothing under it.'
  return 'This file is empty.'
}

const FIELDS: Array<{ key: keyof SheetMapping; label: string; required?: boolean }> = [
  { key: 'name', label: 'Name', required: true },
  { key: 'size', label: 'Size' },
  { key: 'par', label: 'Par' },
  { key: 'vendor', label: 'Vendor' },
  { key: 'cost', label: 'Cost per bottle' },
]

export default function HouseSheet() {
  const { user } = useAuth()
  const canBring = user?.role === 'owner' || user?.role === 'manager'
  // The house comes from the session, never from localStorage: the stored id is
  // absent on a new phone or after cleared storage (as /house/count found).
  const houseId = user?.restaurantId || ''

  const [fileName, setFileName] = useState<string | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [sheet, setSheet] = useState<{ header: string[]; rows: string[][] } | null>(null)
  const [mapping, setMapping] = useState<SheetMapping>({ name: null, size: null, par: null, vendor: null, cost: null })
  const [vendors, setVendors] = useState<Vendors>(null)
  const [sending, setSending] = useState(false)
  const inFlight = useRef(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  // ADR 0405: the house's own money sign or code may stand beside a sheet's cost.
  const houseMoney = useHouseCurrencyCode()

  useEffect(() => {
    if (!canBring) return
    let live = true
    if (!houseId) {
      setVendors([])
      return
    }
    fetchProviders(houseId)
      .then((list) => live && setVendors(list.map((p) => ({ id: p.id, name: p.name }))))
      .catch(() => live && setVendors('unread'))
    return () => {
      live = false
    }
  }, [canBring, houseId])

  // Spellings the sheet used for a vendor on the book, after the owner pressed (onboarding-r114-g2).
  const [spellings, setSpellings] = useState<Array<{ id: string; name: string }>>([])
  const [vendorsSkipped, setVendorsSkipped] = useState(false)
  // Vendors this sheet added: a take-back leaves them, and says so (r115).
  const [vendorsMade, setVendorsMade] = useState<string[]>([])
  const [addingVendors, setAddingVendors] = useState(false)
  const built = useMemo(
    () =>
      sheet
        ? buildGoods(sheet.rows, mapping, Array.isArray(vendors) ? [...vendors, ...spellings] : [], houseMoney)
        : null,
    [sheet, mapping, vendors, spellings, houseMoney],
  )
  const unknownVendors = useMemo(
    () =>
      built && Array.isArray(vendors) && !vendorsSkipped
        ? distinctUnknownVendors(built.notes.vendorUnknown, vendors)
        : [],
    [built, vendors, vendorsSkipped],
  )

  if (!canBring) {
    return (
      <Page>
        <p className="font-serif text-2xl">An owner or a manager brings the house&apos;s list.</p>
        <Link to="/house" className="mt-6 inline-flex min-h-11 items-center font-sans text-sm underline underline-offset-4">
          Back to your house
        </Link>
      </Page>
    )
  }

  async function pick(file: File | undefined) {
    setOutcome(null)
    setRefused(null)
    setSheet(null)
    if (!file) return
    setFileName(file.name)
    if (/\.(xlsx|xls|numbers|ods)$/i.test(file.name)) {
      setRefused('This is a spreadsheet file, not a CSV. Save it as CSV first, then choose that file, or copy the cells and paste them below.')
      return
    }
    let text: string
    try {
      text = await readText(file)
    } catch {
      setRefused('This file could not be read. Choose it again.')
      return
    }
    const read = readSheet(text)
    if (!read.ok) {
      setRefused(sheetRefused(read))
      return
    }
    setSheet({ header: read.header, rows: read.rows })
    setVendorsSkipped(false)
    setVendorsMade([])
    setMapping(guessMapping(read.header))
  }

  function paste(text: string) {
    setOutcome(null)
    setRefused(null)
    setSheet(null)
    if (text.trim() === '') return
    setFileName('pasted cells')
    const read = readPastedSheet(text)
    if (!read.ok) {
      setRefused(sheetRefused(read))
      return
    }
    setSheet({ header: read.header, rows: read.rows })
    setVendorsSkipped(false)
    setVendorsMade([])
    setMapping(guessMapping(read.header))
  }

  /** `prior`: a retry adds to what the first pass already put in. */
  async function send(goods: SheetGood[], prior: Outcome | null = null) {
    if (inFlight.current || goods.length === 0) return
    inFlight.current = true
    setSending(true)
    const result: Outcome = {
      created: prior?.created ?? 0,
      skipped: prior?.skipped ?? 0,
      sameSheet: prior?.sameSheet ?? 0,
      removed: prior?.removed ?? 0,
      costsKept: prior?.costsKept ?? 0,
      costsNotKept: prior?.costsNotKept ?? 0,
      failed: [],
      notSent: [],
      oldGateway: false,
      unanswered: false,
      importIds: [...(prior?.importIds ?? [])],
    }
    const parts = chunks(goods)
    // Goods this run created: a later line the gateway resolves onto one of
    // them is the sheet repeating itself, not a good the house already kept.
    const addedHere = new Set<string>()
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]
      try {
        const answer = await bulkCreateInventoryItems(
          {
            items: toBulkLines(part),
            source: 'sheet',
            createOnly: true,
            ...(fileName ? { fileName } : {}),
          },
          houseId,
        )
        if (answer.importId) result.importIds.push(answer.importId)
        const answered = new Set<number>()
        for (const line of answer.results) {
          answered.add(line.index)
          if (line.status === 'created' && line.costKept === true) result.costsKept += 1
          if (line.status === 'created' && line.costKept === false) result.costsNotKept += 1
          if (line.status === 'created') {
            result.created += 1
            if (line.inventoryId) addedHere.add(line.inventoryId)
          } else if (line.status === 'skipped_existing') {
            if (line.inventoryId && addedHere.has(line.inventoryId)) result.sameSheet += 1
            else result.skipped += 1
          } else if (line.status === 'skipped_removed') result.removed += 1
          else if (line.status === 'failed' && part[line.index]) result.failed.push(part[line.index])
        }
        part.forEach((g, idx) => {
          if (!answered.has(idx)) result.failed.push(g)
        })
      } catch (cause) {
        // Stop here: the next request would meet the same refusal. A retry is
        // safe, since a good that did go in is skipped the second time.
        result.oldGateway = getErrorStatus(cause) === 400
        result.unanswered = isUnconfirmedWrite(cause)
        result.notSent = parts.slice(i).flat()
        break
      }
    }
    setOutcome(result)
    setSending(false)
    inFlight.current = false
  }

  const goods = built?.goods ?? []
  const notes = built?.notes

  return (
    <Page>
      <h1 className="font-serif">Bring the sheet you keep</h1>
      <p className="mt-2 text-[#6d685f]">It adds names, not stock. Your first count does that.</p>
      <div className="mt-3">
        <Why label="What comes in, and how to save a CSV">
          <p>
            Your bottles go in by name, with a size, a par and a vendor when the sheet has them. No stock is
            taken from the sheet: your first count says what is on the shelf. Goods already on your list are
            left as they are.
          </p>
          <p data-testid="sheet-csv-help">
            The list lives in Excel, Numbers or Google Sheets? Save it as CSV: File, then Save As, Export or
            Download, then CSV.
          </p>
        </Why>
      </div>

      <label className="mt-8 block">
        <span className="text-xs uppercase tracking-wider text-[#6d685f]">The sheet, as CSV</span>
        <input
          type="file"
          accept=".csv,text/csv"
          className="mt-2 block min-h-11 w-full text-sm"
          onChange={(e) => void pick(e.target.files?.[0])}
        />
      </label>
      <label className="mt-6 block">
        <span className="text-xs uppercase tracking-wider text-[#6d685f]">Or paste the cells</span>
        <textarea
          rows={4}
          className="mt-2 block w-full rounded-lg border border-[#211f1b]/20 bg-white p-3 text-base"
          placeholder="Copy the cells in your spreadsheet, header row included, and paste them here."
          onChange={(e) => paste(e.target.value)}
        />
      </label>
      {refused && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {refused}
        </p>
      )}

      {sheet && (
        <section className="mt-10" aria-label="Columns">
          <p className="text-xs uppercase tracking-wider text-[#6d685f]">Which column is which ({fileName})</p>
          <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {FIELDS.map((f) => (
              <label key={f.key} className="block text-sm">
                <span>
                  {f.label}
                  {f.required ? '' : ' (if the sheet has it)'}
                </span>
                <select
                  className="mt-1 block w-full min-h-[44px] rounded-lg border border-[#211f1b]/20 bg-white px-2 text-base"
                  value={mapping[f.key] ?? ''}
                  onChange={(e) =>
                    setMapping((m) => ({ ...m, [f.key]: e.target.value === '' ? null : Number(e.target.value) }))
                  }
                >
                  <option value="">{f.required ? 'Choose the name column' : 'Not in this sheet'}</option>
                  {sheet.header.map((h, i) => (
                    <option key={i} value={i}>
                      {h || `Column ${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {mapping.name === null && (
            <p role="alert" className="mt-3 text-sm text-red-700">
              Choose which column holds the names. Nothing goes in without a name.
            </p>
          )}
          {mapping.vendor !== null && vendors === 'unread' && (
            <p className="mt-3 text-sm text-[#6d685f]" data-testid="sheet-vendors-unread">
              Your vendors could not be read just now, so every vendor is left unset. Set them on Inventory.
            </p>
          )}

          <p className="mt-8 font-serif text-2xl" data-testid="sheet-count">
            {plural(goods.length, 'good', 'goods')} to add, from {plural(sheet.rows.length, 'row', 'rows')}.
          </p>
          {/* Fixed height: changing a column never moves what is under it. */}
          <div className="mt-3 h-[28rem] overflow-auto border-y border-[#211f1b]/15" data-testid="sheet-preview">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-wider text-[#6d685f]">
                  <th className="py-2 pr-3 font-normal">Name</th>
                  <th className="py-2 pr-3 font-normal">Size</th>
                  <th className="py-2 pr-3 font-normal">Par</th>
                  <th className="py-2 font-normal">Vendor</th>
                  {mapping.cost !== null && <th className="py-2 pl-3 font-normal">Cost</th>}
                </tr>
              </thead>
              <tbody>
                {goods.slice(0, PREVIEW_ROWS).map((g) => (
                  <tr key={g.row} className="border-t border-[#211f1b]/10">
                    <td className="py-2 pr-3">{g.name}</td>
                    <td className="py-2 pr-3">{g.sizeMl !== null ? `${g.sizeMl} ml` : 'Not set'}</td>
                    <td className="py-2 pr-3">{g.par ?? 'Not set'}</td>
                    <td className="py-2">
                      {g.providerId && Array.isArray(vendors)
                        ? (vendors.find((v) => v.id === g.providerId)?.name ?? 'Not set')
                        : 'Not set'}
                    </td>
                    {mapping.cost !== null && (
                      <td className="py-2 pl-3">
                        {g.statedCost !== null ? `${g.statedCost.toFixed(2)}${houseMoney ? ` ${houseMoney}` : ''}` : 'Not set'}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {goods.length > PREVIEW_ROWS && (
              <p className="py-2 text-sm text-[#6d685f]">
                And {plural(goods.length - PREVIEW_ROWS, 'more good', 'more goods')}.
              </p>
            )}
          </div>

          {notes && (
            <ul className="mt-4 space-y-1 text-sm text-[#6d685f]" data-testid="sheet-notes">
              {notes.noName.length > 0 && (
                <li>{plural(notes.noName.length, 'row has', 'rows have')} no name and stay out.</li>
              )}
              {notes.nameTooLong.length > 0 && (
                <li>{plural(notes.nameTooLong.length, 'name is', 'names are')} over 300 letters and stay out.</li>
              )}
              {notes.repeats > 0 && (
                <li>{plural(notes.repeats, 'row repeats', 'rows repeat')} a name and size above, and became one good.</li>
              )}
              {notes.otherSize.length > 0 && (
                <li data-testid="sheet-other-size">
                  One size per wine; {notes.otherSize.length === 1 ? 'row' : 'rows'} {notes.otherSize.join(', ')}{' '}
                  {notes.otherSize.length === 1 ? 'stays' : 'stay'} out.
                </li>
              )}
              {notes.sizeUnread.length > 0 && (
                <li>
                  Size not read, left unset: rows {notes.sizeUnread.map((n) => n.row).join(', ')}. Write it as
                  750 ml, 75 cl or 0,75 l.
                </li>
              )}
              {notes.parUnread.length > 0 && (
                <li>
                  Par not a whole number, left unset: rows {notes.parUnread.map((n) => n.row).join(', ')}.
                </li>
              )}
              {notes.costUnread.length > 0 && (
                <li data-testid="sheet-cost-unread">
                  Cost not read, left unset: rows {notes.costUnread.map((n) => n.row).join(', ')}. Write it as
                  12,50 or 12.50, in the house&apos;s money.
                </li>
              )}
              {notes.vendorUnknown.length > 0 && vendors !== 'unread' && (
                <li>
                  Vendor not on your vendors, left unset: rows {notes.vendorUnknown.map((n) => n.row).join(', ')}.
                </li>
              )}
            </ul>
          )}

          {!outcome && unknownVendors.length > 0 && houseId && Array.isArray(vendors) && (
            <SheetVendorsAsk
              houseId={houseId}
              names={unknownVendors}
              vendors={vendors}
              disabled={sending}
              onBusy={setAddingVendors}
              onSkip={() => setVendorsSkipped(true)}
              onResolved={(done) => {
                setVendors((cur) => {
                  const list = Array.isArray(cur) ? cur : []
                  const have = new Set(list.map((v) => v.id))
                  return [...list, ...done.map((d) => d.vendor).filter((v) => !have.has(v.id))]
                })
                setVendorsMade((cur) => [...cur, ...done.filter((d) => d.made).map((d) => d.vendor.name)])
                setSpellings((cur) => [...cur, ...done.map((d) => ({ id: d.vendor.id, name: d.spelling }))])
              }}
            />
          )}

          {!outcome && (
            <ActButton
              tone="none"
              state={sending ? 'busy' : 'idle'}
              busyLabel="Adding…"
              disabled={addingVendors || goods.length === 0 || (mapping.vendor !== null && vendors === null)}
              onClick={() => void send(goods)}
              className="mt-8 house-main min-h-[44px] bg-[#1a5e6b] px-5 py-2.5 text-white disabled:opacity-50"
            >
              {`Add ${plural(goods.length, 'good', 'goods')}`}
            </ActButton>
          )}
        </section>
      )}

      {outcome && (
        <section className="mt-10" aria-label="What went in" role="status">
          <p className="font-serif text-2xl">{plural(outcome.created, 'good', 'goods')} added to your list.</p>
          {outcome.skipped > 0 && (
            <p className="mt-2 text-[#6d685f]">
              {plural(outcome.skipped, 'was', 'were')} already on your list and{' '}
              {outcome.skipped === 1 ? 'was' : 'were'} left as {outcome.skipped === 1 ? 'it is' : 'they are'}.
            </p>
          )}
          {outcome.sameSheet > 0 && (
            <p className="mt-2 text-[#6d685f]">
              {plural(outcome.sameSheet, 'row', 'rows')} named a wine this sheet had already added, and went in
              once.
            </p>
          )}
          {outcome.removed > 0 && (
            <p className="mt-2 text-[#6d685f]" data-testid="sheet-removed">
              {plural(outcome.removed, 'good was', 'goods were')} removed from your list earlier and {outcome.removed === 1 ? 'stays' : 'stay'} removed.
              Bring {outcome.removed === 1 ? 'it' : 'them'} back on Inventory.
            </p>
          )}
          {outcome.costsKept > 0 && (
            <p className="mt-2 text-[#6d685f]" data-testid="sheet-costs-kept">
              {plural(outcome.costsKept, 'cost was', 'costs were')} kept; each good&apos;s first count books its cost.
            </p>
          )}
          {outcome.costsNotKept > 0 && (
            <p className="mt-2 text-[#6d685f]" data-testid="sheet-costs-not-kept">
              The house has no money set, so {plural(outcome.costsNotKept, 'cost was', 'costs were')} not kept. Set
              the money in Settings; the goods went in.
            </p>
          )}
          {outcome.failed.length > 0 && (
            <p className="mt-2 text-red-700" data-testid="sheet-failed">
              These did not go in: {namesOf(outcome.failed)}.
            </p>
          )}
          {outcome.notSent.length > 0 && (
            <p className="mt-2 text-red-700" data-testid="sheet-not-sent">
              {outcome.oldGateway
                ? 'The house could not take a sheet just now, so these were not sent: '
                : outcome.unanswered
                  ? 'No answer came, so some of these may be on your list already: '
                  : 'The connection dropped, so these were not sent: '}
              {namesOf(outcome.notSent)}.
              {outcome.unanswered && ' What did go in is under "Sheets from the last 7 days" below.'}
            </p>
          )}
          {outcome.failed.length + outcome.notSent.length > 0 && (
            <ActButton
              tone="none"
              state={sending ? 'busy' : 'idle'}
              busyLabel="Adding…"
              onClick={() => void send([...outcome.notSent, ...outcome.failed], outcome)}
              className="mt-4 min-h-[44px] rounded-lg border border-[#1a5e6b] px-5 py-2.5 text-[#1a5e6b]"
            >
              Try those again
            </ActButton>
          )}
          {outcome.created > 0 && outcome.importIds.length > 0 && (
            <TakeBackSheet importIds={outcome.importIds} vendorsAdded={vendorsMade} />
          )}
          <p className="mt-6 flex flex-wrap gap-x-6 text-sm">
            <Link to="/inventory" className="inline-flex min-h-11 items-center underline underline-offset-4">
              See them on Inventory
            </Link>
            <Link to="/house" className="inline-flex min-h-11 items-center underline underline-offset-4">
              Back to your house
            </Link>
          </p>
        </section>
      )}
      <RecentSheets
        refresh={outcome}
        heldAbove={outcome && outcome.created > 0 ? outcome.importIds : []}
      />
    </Page>
  )
}

function Page({ children }: { children: ReactNode }) {
  return (
    <div className="house min-h-screen bg-[#fbfaf7] text-[#211f1b]">
      <header className="h-14 border-b border-[#211f1b]/15 bg-white px-5 flex items-center justify-between">
        <Link className="inline-flex min-h-11 min-w-11 items-center" to="/" aria-label="Mudavym, the desk">
          <BrandMark size={24} alt="" />
        </Link>
      </header>
      <main className="mx-auto max-w-2xl px-5">{children}</main>
    </div>
  )
}
