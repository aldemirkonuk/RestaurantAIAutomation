import { describe, expect, it } from 'vitest'
import { menuReadNoteText } from './MenuReadNotes'

/** r110 menu-r110-5: a sheet's notes are in neutral words, never "wine" only, and a dropped column is said. */
describe('menuReadNoteText -- a kitchen sheet', () => {
  it('names a dish column among the name words', () => {
    const said = menuReadNoteText({ row: 1, reason: 'no_name_column' })
    expect(said).toMatch(/Dish/)
    expect(said).toMatch(/Yemek/)
  })
  it('says a column was not read, by its header', () => {
    expect(menuReadNoteText({ row: 1, reason: 'column_not_read', raw: 'Allergens' })).toBe(
      'The column "Allergens" was not read, so what it holds is not on this menu.',
    )
  })
})

/** r111 menu-r111-1: a bare Price column read as each line's price is said once, with the way back for glass prices. */
describe('menuReadNoteText -- a bare price column read', () => {
  it('says the column was read as each line\'s price and how to name a glass column', () => {
    const said = menuReadNoteText({ row: 1, reason: 'price_column_read_as_bottle', raw: 'Price' })
    expect(said).toMatch(/^The column "Price" was read as each line's price/)
    expect(said).toMatch(/Glass price \/ Kadeh fiyatı/)
    expect(said).not.toMatch(/was not read/)
  })
})
