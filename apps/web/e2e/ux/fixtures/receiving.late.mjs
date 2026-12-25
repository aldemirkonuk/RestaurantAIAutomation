import receiving from './receiving.mjs'
/** Arriving, with the late orders and the rest of the list opened. */
export default {
  ...receiving,
  storage: {},
  async act(page) {
    await page.getByRole('button', { name: /^Show \d+ more$/ }).click()
    await page.getByRole('button', { name: /arrive\?/ }).click()
  },
}
