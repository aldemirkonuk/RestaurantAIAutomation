import { answer } from './cellar.mjs'

/** One bottle's record open, on a list that is still there behind it. */
export default {
  route: '/wines',
  now: '2026-12-24T21:30:00+03:00',
  api: answer,
  async act(page) {
    // On a busy machine the first-visit theme question can land after the harness has looked for it.
    await page.getByRole('button', { name: 'Not now' }).click({ timeout: 5000 }).catch(() => {})
    await page.locator('[id^="wr-row-"]').nth(1).click()
    await page.getByTestId('bottle-leaf').waitFor()
    await page.waitForTimeout(400)
  },
}
