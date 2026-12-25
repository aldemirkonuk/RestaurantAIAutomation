import { NOW, api } from './orders.mjs'

/** An agreement half written: priced per case, its pack still unstated. */
export default {
  route: '/orders', now: NOW, api, root: '.mdv-ovl__panel', ready: 'text=Yeni Rakı',
  act: async (page) => {
    await page.getByTestId('write-agreement').click()
    await page.locator('#ag-wine').selectOption({ index: 2 })
    await page.locator('#ag-vendor').selectOption({ index: 3 })
    await page.getByLabel('Quantity').fill('48')
    await page.getByLabel('Agreed price').fill('3180')
    await page.getByTestId('price-uom').selectOption('case')
    await page.waitForTimeout(400)
  },
}
