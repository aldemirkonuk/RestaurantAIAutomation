import manager from './receiving.manager.mjs'
import { act as settle } from './receiving.mjs'
/** What the door and the desk recorded for one line. */
export default {
  ...manager,
  root: '[role="dialog"]',
  async act(page) {
    await settle(page)
    await page.getByRole('button', { name: 'History' }).first().click()
    await page.getByRole('dialog').waitFor()
  },
}
