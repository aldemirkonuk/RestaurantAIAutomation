import manager from './receiving.manager.mjs'
/** What the door and the desk recorded for one line. */
export default {
  ...manager,
  root: '[role="dialog"]',
  async act(page) {
    await page.getByRole('button', { name: 'History' }).first().click()
    await page.getByRole('dialog').waitFor()
  },
}
