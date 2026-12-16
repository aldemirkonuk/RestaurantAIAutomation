import { useEffect, useRef, useState } from 'react'
import { HoldToApprove } from '../mudavym/HoldToApprove'
import { fetchRecentSheets, takeBackGoodsImport } from '../../services/api/inventory'
import { getErrorMessage, getErrorStatus } from '../../services/api/client'
import type { GoodsImportTakeBack } from '../../services/api/types'

/**
 * r115 onboarding-r115-2 (DD-r114-21): take back a sheet the house just
 * brought in. A sheet sent in parts is several goods_imports rows; every part
 * is taken back. Only goods nothing has touched go; the rest stay and are
 * named with why. Hold to confirm (HoldToApprove: under reduced motion it is
 * a two-step confirm with no fill). Motion here: none; nothing animates out.
 *
 * r115 walk: a refusal that holding again cannot change (too old, not this
 * account's to do) is said in the gateway's words and the control goes. When
 * the answer is lost, the house's list of recent sheets is read: it says
 * whether the sheet went, and only what it cannot say is called unknown. The
 * hold then sends only what is left. A sheet from which nothing went can be
 * tried again. Vendors added from the sheet are not goods, so the take-back
 * leaves them, and says so.
 */

/** A kept good's reason, in the house's words. Unknown tables say "in use". */
export function keptWhy(why: string): string {
  switch (why) {
    case 'counted':
    case 'stock_counts':
    case 'photo_count_suggestions':
      return 'counted'
    case 'stock':
    case 'inventory_lots':
    case 'inventory_transactions':
    case 'inventory_events':
      return 'holds stock'
    case 'menu_items':
      return 'on the menu'
    case 'wine_location_mappings':
      return 'placed in a storage zone'
    case 'on the menu':
    case 'house_price_locks':
    case 'pricing_analyses':
      return 'its price was set since'
    case 'till':
    case 'pos_item_mappings':
    case 'toast_item_mappings':
    case 'sku_mappings':
    case 'pos_catalog_match_proposals':
    case 'pos_unresolved_lines':
    case 'sales_events':
    case 'wine_consumption_log':
      return 'linked to the till'
    case 'recipe_lines':
    case 'recipe_draws':
    case 'recipe_draw_carry':
      return 'in a recipe'
    case 'procurement_orders':
    case 'procurement_order_items':
    case 'procurement_document_lines':
    case 'procurement_line_parts':
    case 'recurring_orders':
    case 'rfq_requests':
      return 'on an order'
    default:
      return 'in use elsewhere in the house'
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const ALREADY = /already taken back/i
/** An answer that holding again cannot change; anything else may be tried again. */
const SETTLED = [403, 404, 409]

/** What became of one sheet. `kept` is null when only the list could say, and it gives no reasons. */
interface Went {
  removed: number
  stay: number
  kept: GoodsImportTakeBack['kept'] | null
}

export function TakeBackSheet({ importIds, vendorsAdded = [] }: { importIds: string[]; vendorsAdded?: string[] }) {
  const [went, setWent] = useState<Record<string, Went>>({})
  /** Sheets there is nothing more to ask about. The hold sends only the others. */
  const [settled, setSettled] = useState<string[]>([])
  const [refused, setRefused] = useState<string[]>([])
  const [alert, setAlert] = useState<string | null>(null)
  const [turn, setTurn] = useState(0)
  const answerRef = useRef<HTMLDivElement | null>(null)
  const left = importIds.filter((id) => !settled.includes(id))
  const answers = importIds.flatMap((id) => went[id] ?? [])
  const gone = answers.reduce((n, a) => n + a.removed, 0)
  const sealed = left.length === 0 && gone > 0 && refused.length === 0
  // A hold seals for good, so one that did not finish the job is put back
  // fresh (`turn` is its key) and the focus goes to what is said about it.
  useEffect(() => {
    if (turn > 0) answerRef.current?.focus()
  }, [turn])

  const takeBack = async () => {
    const answered: Record<string, Went> = {}
    const closed: string[] = []
    const no: string[] = []
    /** No answer, or "already": the list of sheets says which it was. */
    const ask: Array<{ id: string; already: string | null; said: string | null }> = []
    for (const id of left) {
      try {
        const out = await takeBackGoodsImport(id)
        answered[id] = { removed: out.removed.length, stay: out.kept.length, kept: out.kept }
        // Nothing went, so the gateway did not mark it: it can be tried again.
        if (out.removed.length > 0) closed.push(id)
      } catch (cause) {
        const status = getErrorStatus(cause)
        const words = getErrorMessage(cause)
        if (status === 409 && ALREADY.test(words)) ask.push({ id, already: words, said: null })
        else if (status !== null && SETTLED.includes(status)) {
          closed.push(id)
          no.push(words)
        } else ask.push({ id, already: null, said: status === 503 || status === 429 ? words : null })
      }
    }
    let said: string | null = null
    if (ask.length > 0) {
      const sheets = await fetchRecentSheets().catch(() => null)
      const part = importIds.length > 1
      const the = part ? 'part of the sheet' : 'the sheet'
      for (const { id, already, said: words } of ask) {
        const sheet = sheets?.find((s) => s.id === id)
        if (sheet && !sheet.open) {
          answered[id] = { removed: sheet.removed, stay: sheet.goods, kept: null }
          closed.push(id)
        } else if (already) {
          closed.push(id)
          no.push(already)
        } else if (sheet?.takenBackAt) {
          answered[id] = { removed: sheet.removed, stay: 0, kept: null }
          said ??= 'More goods of it came in after it was taken back. Hold again to take those back too.'
        } else if (sheet) {
          said ??= `So far ${the} has not been taken back.${words ? ` ${words}` : ''} Hold again to take it back.`
        } else {
          said = `We could not tell whether ${the} was taken back. Hold again: if it already was, this will say so.`
        }
      }
    }
    const done = left.every((id) => closed.includes(id)) && no.length + refused.length === 0
    // A sheet taken back twice (more goods came in) counts both.
    setWent((cur) => {
      const next = { ...cur }
      for (const [id, now] of Object.entries(answered)) next[id] = { ...now, removed: now.removed + (now.kept ? (cur[id]?.removed ?? 0) : 0) }
      return next
    })
    setSettled((cur) => [...cur, ...closed])
    setRefused((cur) => [...new Set([...cur, ...no])])
    setAlert(said)
    if (!done) setTurn((t) => t + 1)
  }

  const kept = answers.flatMap((a) => a.kept ?? [])
  const unnamed = answers.reduce((n, a) => n + (a.kept === null ? a.stay : 0), 0)
  return (
    <div className="mt-8 border-t border-[#211f1b]/15 pt-6" data-testid="sheet-take-back">
      {answers.length === 0 && refused.length === 0 && (
        <p className="text-sm text-[#4a463f]">
          Wrong sheet? You can take it back for 7 days. A good you have counted, stocked, priced or linked since stays
          on your list.{vendorsAdded.length > 0 && ' The vendors you added from it stay too.'}
        </p>
      )}
      {(sealed || left.length > 0) && (
        <div className="mt-3 max-w-xs">
          <HoldToApprove
            key={turn}
            onApprove={takeBack}
            label="Hold to take back this sheet"
            approvedLabel="Sheet taken back"
            copy={{
              armed: 'Enter again to take it back',
              armedHint: 'Press Enter again to take back the sheet. Esc cancels.',
              pending: 'Taking the sheet back…',
            }}
          />
        </div>
      )}
      <div ref={answerRef} tabIndex={-1} className="mt-4 space-y-2 text-sm outline-none">
        {alert && (
          <p role="alert" className="text-[#a3342b]">
            {alert}
          </p>
        )}
        {refused.map((words) => (
          <p key={words} role="alert" data-testid="sheet-take-back-refused">
            {answers.length > 0 && 'Part of the sheet stays: '}
            {words}
          </p>
        ))}
        {answers.length > 0 && (
          <div role="status" className="space-y-2">
            <p>
              {gone === 0
                ? 'Nothing was taken off your list.'
                : `${plural(gone, 'good was', 'goods were')} taken off your list.`}
            </p>
            {kept.length > 0 && (
              <p data-testid="sheet-take-back-kept">
                {plural(kept.length, 'good stays', 'goods stay')}:{' '}
                {kept.map((k) => `${k.name ?? 'a good'} (${keptWhy(k.why)})`).join(', ')}.
              </p>
            )}
            {unnamed > 0 && (
              <p data-testid="sheet-take-back-unnamed">
                {plural(unnamed, 'good of it was', 'goods of it were')} in use and {unnamed === 1 ? 'stays' : 'stay'} on
                your list.
              </p>
            )}
            {gone > 0 && vendorsAdded.length > 0 && (
              <p data-testid="sheet-take-back-vendors">
                {vendorsAdded.length === 1 ? 'The vendor' : 'The vendors'} you added from it{' '}
                {vendorsAdded.length === 1 ? 'stays' : 'stay'} on your vendors: {vendorsAdded.join(', ')}.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
