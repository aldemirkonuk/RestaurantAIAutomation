/**
 * onboarding-r113-1 (walk r112 F1): a par the house wrote on its sheet is the
 * house's own. The gateway stamps par_stated_at on the good the sheet creates;
 * the first count must then read the par as chosen even at 6, a value the
 * system also sets, and draft its order.
 */
import { describe, expect, it } from 'vitest'
import { firstOrderLines, parIsUnchosen, toCountGood } from './firstCount'
import { toBulkLines } from './goodsSheet'

/** The row the gateway's inventory read returns for the good a sheet line made. */
const rowFromSheet = (over: Record<string, unknown>) => ({
  id: 'g1',
  wine_name: 'Pinot Noir',
  uom: 'bottle',
  is_active: true,
  ...over,
})

describe('a sheet-entered par is the house\'s own at the first count', () => {
  it('the sheet sends the par it read (6) as the line\'s thresholdMin', () => {
    const [line] = toBulkLines([{ row: 2, name: 'Pinot Noir', sizeMl: null, par: 6, providerId: null, statedCost: null }])
    expect(line.thresholdMin).toBe(6)
  })

  it('par 6 stamped par_stated_at: chosen, and the first count drafts 6 - 1 = 5', () => {
    const good = toCountGood(rowFromSheet({ threshold_min: 6, par_stated_at: '2026-12-07T10:00:00Z' }))!
    expect(parIsUnchosen(good.par, false, good.parStated)).toBe(false)
    expect(firstOrderLines([good], { g1: 1 }, null, false)).toEqual([{ goodId: 'g1', name: 'Pinot Noir', qty: 5, providerId: null }])
  })

  it('par 6 with no stamp is still the system\'s default: no order (control)', () => {
    const good = toCountGood(rowFromSheet({ threshold_min: 6, par_stated_at: null }))!
    expect(parIsUnchosen(good.par, false, good.parStated)).toBe(true)
    expect(firstOrderLines([good], { g1: 1 }, null, false)).toEqual([])
  })
})
