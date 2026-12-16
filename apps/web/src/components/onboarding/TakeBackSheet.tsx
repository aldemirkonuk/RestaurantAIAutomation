import { useEffect, useRef, useState } from 'react'
import { HoldToApprove } from '../mudavym/HoldToApprove'
import { takeBackGoodsImport } from '../../services/api/inventory'
import { getErrorMessage, getErrorStatus } from '../../services/api/client'
import type { GoodsImportTakeBack } from '../../services/api/types'

/**
 * r115 onboarding-r115-2 (DD-r114-21): take back a sheet the house just
 * brought in. A sheet sent in parts is several goods_imports rows; every part
 * is taken back. Only goods nothing has touched go; the rest stay and are
 * named with why. Hold to confirm (HoldToApprove: under reduced motion it is
 * a two-step confirm with no fill). Motion here: none; nothing animates out.
 *
 * r115 walk: a refusal that holding again cannot change (already taken back,
 * too old, not this account's to do) is said in the gateway's words and the
 * control goes. A dropped connection is never told as "nothing was removed":
 * the sheet may have gone. Vendors added from the sheet are not goods, so the
 * take-back leaves them, and says so.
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
    case 'on the menu':
    case 'house_price_locks':
    case 'pricing_analyses':
      return 'its price was set since'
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

export function TakeBackSheet({ importIds, vendorsAdded = [] }: { importIds: string[]; vendorsAdded?: string[] }) {
  const [done, setDone] = useState<GoodsImportTakeBack | null>(null)
  const [notes, setNotes] = useState<string[]>([])
  const [refused, setRefused] = useState<string | null>(null)
  const answerRef = useRef<HTMLDivElement | null>(null)
  // The hold goes when nothing is left to hold for, so its focus moves to the answer.
  const ended = refused !== null || (done !== null && done.removed.length === 0)
  useEffect(() => {
    if (ended) answerRef.current?.focus()
  }, [ended])

  const takeBack = async () => {
    const all: GoodsImportTakeBack = { removed: [], kept: [] }
    let went = 0
    let already: string | null = null
    let no: string | null = null
    let lost = false
    for (const id of importIds) {
      try {
        const out = await takeBackGoodsImport(id)
        all.removed.push(...out.removed)
        all.kept.push(...out.kept)
        went += 1
      } catch (cause) {
        const status = getErrorStatus(cause)
        if (status === 409 && ALREADY.test(getErrorMessage(cause))) already ??= getErrorMessage(cause)
        else if (status !== null && SETTLED.includes(status)) no ??= getErrorMessage(cause)
        else lost = true
      }
    }
    if (went === 0) {
      // Unknown, or a server fault: the hold stays, and holding again finds out.
      if (lost) throw new Error('not confirmed')
      setRefused(no ?? already ?? 'This sheet could not be taken back.')
      return
    }
    setNotes([
      ...(already ? ['Part of the sheet had already been taken back.'] : []),
      ...(no ? [`Part of the sheet could not be taken back (${no}). Its goods stay; remove them on Inventory.`] : []),
      ...(lost ? ['We could not tell whether part of the sheet was taken back. Look on Inventory.'] : []),
    ])
    setDone(all)
  }

  return (
    <div className="mt-8 border-t border-[#211f1b]/15 pt-6" data-testid="sheet-take-back">
      {!done && !refused && (
        <p className="text-sm text-[#4a463f]">
          Wrong sheet? You can take it back for 7 days. A good you have counted, stocked, priced or linked since stays
          on your list.{vendorsAdded.length > 0 && ' The vendors you added from it stay too.'}
        </p>
      )}
      {refused && (
        <div ref={answerRef} tabIndex={-1} role="alert" className="text-sm" data-testid="sheet-take-back-refused">
          {refused}
        </div>
      )}
      {!ended && (
        <div className="mt-3 max-w-xs">
          <HoldToApprove
            onApprove={takeBack}
            label="Hold to take back this sheet"
            approvedLabel="Sheet taken back"
            copy={{
              armed: 'Enter again to take it back',
              armedHint: 'Press Enter again to take back the sheet. Esc cancels.',
              pending: 'Taking the sheet back…',
              unconfirmed:
                'We could not tell whether the sheet was taken back. Hold again: if it already was, this will say so.',
            }}
          />
        </div>
      )}
      {done && (
        <div ref={answerRef} tabIndex={-1} role="status" className="mt-4 space-y-2 text-sm">
          <p>
            {done.removed.length === 0
              ? 'Nothing was taken off your list.'
              : `${plural(done.removed.length, 'good was', 'goods were')} taken off your list.`}
          </p>
          {done.kept.length > 0 && (
            <p data-testid="sheet-take-back-kept">
              {plural(done.kept.length, 'good stays', 'goods stay')}:{' '}
              {done.kept.map((k) => `${k.name ?? 'a good'} (${keptWhy(k.why)})`).join(', ')}.
            </p>
          )}
          {vendorsAdded.length > 0 && (
            <p data-testid="sheet-take-back-vendors">
              {vendorsAdded.length === 1 ? 'The vendor' : 'The vendors'} you added from it{' '}
              {vendorsAdded.length === 1 ? 'stays' : 'stay'} on your vendors: {vendorsAdded.join(', ')}.
            </p>
          )}
          {notes.map((n) => (
            <p key={n} className="text-[#a3342b]">
              {n}
            </p>
          ))}
        </div>
      )}
    </div>
  )
}
