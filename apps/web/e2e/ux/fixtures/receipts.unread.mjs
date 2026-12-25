import receipts, { answer, papers } from './receipts.mjs'
import documents from './documents.mjs'

/** A paper kept but not read, open, after Read again was refused because the reader is off. */
export default {
  ...receipts,
  route: `/receipts?doc=${papers[2].id}`,
  ready: '.rc-check .rc-again',
  api: (req) =>
    req.method === 'POST' && req.path.endsWith('/read-again')
      ? { __status: 503, body: { message: papers[2].notes } }
      : (answer(req) ?? documents.api(req)),
  act: async (page) => {
    await page.locator('.rc-check').getByRole('button', { name: 'Read again' }).click()
    await page.waitForTimeout(600)
  },
}
