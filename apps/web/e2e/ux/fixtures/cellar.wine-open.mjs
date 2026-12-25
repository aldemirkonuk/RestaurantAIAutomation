import { answer } from './cellar.mjs'

/** One bottle's record open, on a list that is still there behind it. */
export default {
  route: '/wines',
  now: '2026-12-24T21:30:00+03:00',
  api: answer,
  async act(page) {
    await page.locator('[id^="wr-row-"]').nth(1).click()
    await page.getByTestId('bottle-leaf').waitFor()
    await page.waitForTimeout(400)
  },
}
