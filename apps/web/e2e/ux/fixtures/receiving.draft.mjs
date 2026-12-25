import credits from './receiving.credits.mjs'
/** A credit request opened, one hold away from the vendor. */
export default {
  ...credits,
  async act(page) {
    await page.locator('.rcv-list--unsent .rcv-row').first().click()
  },
}
