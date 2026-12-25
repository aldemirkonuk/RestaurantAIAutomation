import { answer } from './cellar.mjs'

const ledger = (i) => ({ at: new Date(Date.UTC(2026, 11, 22 - i, 19 + (i % 3))).toISOString(), label: 'Efes Pilsen fıçı 50 cl', who: 'Anadolu Efes Alsancak Deposu', qty: 6 + i, unitPrice: 74.5, total: 447 + i, note: null, matchedBy: 'exact' })
const book = (name, rows) => ({ book: name, readable: true, reason: null, rows, price: [], quantity: [], ledger: Array.from({ length: rows }, (_, i) => ledger(i)), source: name })

/** One beer's record open under its line. */
export default {
  route: '/beer',
  now: '2026-12-24T21:30:00+03:00',
  api: (ask) => ask.path.endsWith('/row-record')
    ? { restaurantId: ask.house, label: 'Efes', matchRule: 'exact', books: [book('menu', 1), book('invoice', 4), book('order', 3), book('quote', 2), book('pos', 9)], named: ['menu', 'invoice', 'order', 'quote', 'pos'], nothingNamesIt: false }
    : answer(ask),
  async act(page) {
    // On a busy machine the first-visit theme question can land after the harness has looked for it.
    await page.getByRole('button', { name: 'Not now' }).click({ timeout: 5000 }).catch(() => {})
    await page.locator('tr[data-ours="true"]').first().click()
    await page.getByTestId('house-leaf').waitFor()
    await page.waitForTimeout(400)
  },
}
