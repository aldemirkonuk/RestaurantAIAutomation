/** /menu, the locked prices, with one opened. */
import menu from './menu.mjs'

export default {
  ...menu,
  act: async (page) => {
    await page.getByRole('tab', { name: /locked/i }).click()
    await page.getByTestId('locked-price-row').first().getByRole('button').first().click()
    await page.waitForTimeout(400)
  },
}
