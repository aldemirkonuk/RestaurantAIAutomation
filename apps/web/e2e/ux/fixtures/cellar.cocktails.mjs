import { answer } from './cellar.mjs'

export default {
  route: '/cocktails',
  now: '2026-12-24T21:30:00+03:00',
  api: answer,
  // The register is its own chunk: on a busy machine the page was measured while it was still opening.
  async act(page) {
    await page.locator('tr[data-row]').first().waitFor({ timeout: 60000 })
    await page.waitForTimeout(400)
  },
}
