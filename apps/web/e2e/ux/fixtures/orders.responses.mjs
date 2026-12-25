import { NOW, api, orders } from './orders.mjs'

/** Two answers from one vendor: an offer, and an earlier "not in stock". */
export default {
  route: `/orders?order=${orders[1].id}`, now: NOW, api, root: '.mdv-ovl__panel', ready: 'text=Hold to approve',
  act: async (page) => {
    await page.getByTestId(`order-row-${orders[1].id}`).getByTestId('open-responses').click()
    await page.getByTestId('response-section').waitFor()
    await page.waitForTimeout(400)
  },
}
