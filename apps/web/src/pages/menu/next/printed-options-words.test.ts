/**
 * r113 menu-g2b (DD-r112-36): a line's printed options in words. A delta is the
 * house money's minor units, divided by that money's own digits; an unknown
 * money says the labels alone. Read-only: nothing here is a house price.
 */
import { describe, expect, it } from 'vitest'
import { formatMoney } from '@/lib/currency'
import { OPTIONS_LEAD, optionsWords } from './printed-options-words'

const add = (label: string, delta_minor: number | null) => ({ label, delta_minor, price_kind: 'add' as const })

describe('optionsWords', () => {
  it('says +4 in lira from 400 minor units, and a label with no price alone', () => {
    expect(optionsWords([add('add chicken', 400), { label: 'choice of fries or salad', delta_minor: null, price_kind: null }], 'TRY')).toBe(
      `${OPTIONS_LEAD}add chicken +${formatMoney(4, 'TRY')}, choice of fries or salad`,
    )
  })

  it('reads yen with no minor digits: 300 is ¥300, never ¥3', () => {
    const said = optionsWords([add('extra egg', 300)], 'JPY')
    expect(said).toBe(`${OPTIONS_LEAD}extra egg +${formatMoney(300, 'JPY')}`)
  })

  it("prints no '+' for a price that is not an add-on", () => {
    expect(optionsWords([{ label: 'large', delta_minor: 1250, price_kind: 'replace' }], 'EUR')).toBe(`${OPTIONS_LEAD}large ${formatMoney(12.5, 'EUR')}`)
    expect(optionsWords([{ label: 'large', delta_minor: 1250, price_kind: null }], 'EUR')).toBe(`${OPTIONS_LEAD}large ${formatMoney(12.5, 'EUR')}`)
  })

  it('says labels only when the money is unknown, missing or not a code', () => {
    for (const money of [null, undefined, 'lira', 'try', 'XQZ1']) {
      expect(optionsWords([add('add chicken', 400)], money)).toBe(`${OPTIONS_LEAD}add chicken`)
    }
  })

  it('says labels only for a delta that is not a whole positive number', () => {
    expect(optionsWords([add('a', 2.5), add('b', -100), add('c', 0)], 'TRY')).toBe(`${OPTIONS_LEAD}a, b, c`)
  })

  it('says nothing for no options, an empty list, or only blank labels', () => {
    expect(optionsWords(null, 'TRY')).toBeNull()
    expect(optionsWords(undefined, 'TRY')).toBeNull()
    expect(optionsWords([], 'TRY')).toBeNull()
    expect(optionsWords([add('  ', 400)], 'TRY')).toBeNull()
  })
})
