import { NOW, api, orders } from './orders.mjs'

/** A weekly order that already repeats, being moved to another day. */
export default {
  route: '/orders?station=recurring', now: NOW, api, root: '.mdv-ovl__panel', ready: 'text=weekly',
  act: async (page) => {
    const row = page.getByTestId(`order-row-${orders[35].id}`)
    await row.getByTestId('row-click').click()
    await row.getByTestId('open-recurrence').click()
    await page.getByTestId('recurrence-frequency-weekly').click()
    await page.getByTestId('recurrence-weekday-1').click()
    await page.waitForTimeout(400)
  },
}
