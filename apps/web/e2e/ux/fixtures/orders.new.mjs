import { NOW, api } from './orders.mjs'

/** The new-order sheet with two lines on it, one ready and one still missing its vendor. */
export default {
  route: '/orders', now: NOW, api, root: '.mdv-ovl__panel', ready: 'text=Yeni Rakı',
  act: async (page) => {
    await page.getByTestId('write-order').click()
    for (const name of ['Beylerbeyi', 'Buzbağ']) {
      await page.getByTestId('new-order-search').fill(name)
      await page.getByTestId('new-order-add').first().click()
    }
    await page.getByTestId('new-order-vendor').first().selectOption({ index: 2 })
    await page.getByTestId('new-order-qty').first().fill('8')
    await page.getByTestId('new-order-take-offer').first().click()
    await page.waitForTimeout(400)
  },
}
