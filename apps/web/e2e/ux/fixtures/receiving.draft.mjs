import credits from './receiving.credits.mjs'
import { act as settle } from './receiving.mjs'
/** A credit request opened, one hold away from the vendor. */
export default {
  ...credits,
  async act(page) {
    await settle(page)
    await page.locator('.rcv-list--unsent .rcv-row').first().click()
  },
}
