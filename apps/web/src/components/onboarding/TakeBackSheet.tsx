import { useState } from 'react'
import { HoldToApprove } from '../mudavym/HoldToApprove'
import { takeBackGoodsImport } from '../../services/api/inventory'
import { getErrorMessage } from '../../services/api/client'
import type { GoodsImportTakeBack } from '../../services/api/types'

/**
 * r115 onboarding-r115-2 (DD-r114-21): take back a sheet the house just
 * brought in. A sheet sent in parts is several goods_imports rows; every part
 * is taken back. Only goods nothing has touched go; the rest stay and are
 * named with why. Hold to confirm (HoldToApprove: under reduced motion it is
 * a two-step confirm with no fill). Motion here: none; nothing animates out.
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

export function TakeBackSheet({ importIds }: { importIds: string[] }) {
  const [done, setDone] = useState<GoodsImportTakeBack | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  const takeBack = async () => {
    const all: GoodsImportTakeBack = { removed: [], kept: [] }
    let firstError: string | null = null
    let parts = 0
    for (const id of importIds) {
      try {
        const out = await takeBackGoodsImport(id)
        all.removed.push(...out.removed)
        all.kept.push(...out.kept)
        parts += 1
      } catch (cause) {
        firstError ??= getErrorMessage(cause)
      }
    }
    // Nothing went: the hold says it could not be done, and nothing is sealed.
    if (parts === 0) throw new Error(firstError ?? 'not taken back')
    setFailed(parts < importIds.length ? firstError : null)
    setDone(all)
  }

  return (
    <div className="mt-8 border-t border-[#211f1b]/15 pt-6" data-testid="sheet-take-back">
      {!done && (
        <p className="text-sm text-[#4a463f]">
          Wrong sheet? You can take it back for 7 days. A good you have counted, stocked, priced or linked since stays
          on your list.
        </p>
      )}
      <div className="mt-3 max-w-xs">
        <HoldToApprove
          onApprove={takeBack}
          label="Hold to take back this sheet"
          approvedLabel="Sheet taken back"
          copy={{
            armed: 'Enter again to take it back',
            armedHint: 'Press Enter again to take back the sheet. Esc cancels.',
            pending: 'Taking the sheet back…',
            unconfirmed: 'The sheet could not be taken back just now. Nothing was removed. Try again.',
          }}
        />
      </div>
      {done && (
        <div role="status" className="mt-4 space-y-2 text-sm">
          <p>{plural(done.removed.length, 'good was', 'goods were')} taken off your list.</p>
          {done.kept.length > 0 && (
            <p data-testid="sheet-take-back-kept">
              {plural(done.kept.length, 'good stays', 'goods stay')}:{' '}
              {done.kept.map((k) => `${k.name ?? 'a good'} (${keptWhy(k.why)})`).join(', ')}.
            </p>
          )}
          {failed && (
            <p className="text-[#a3342b]">
              Part of the sheet could not be taken back just now ({failed}). Its goods stay; remove them on Inventory.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
