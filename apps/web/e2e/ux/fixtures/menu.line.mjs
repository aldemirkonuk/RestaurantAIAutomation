/** /menu with a line opened and its price being changed. */
import menu from './menu.mjs'

export default {
  ...menu,
  act: async (page) => {
    await page.getByTestId('menu-row').first().getByRole('button').first().click()
    await page.getByRole('button', { name: /^Change the price of/ }).first().click()
    await page.waitForTimeout(400)
  },
}
