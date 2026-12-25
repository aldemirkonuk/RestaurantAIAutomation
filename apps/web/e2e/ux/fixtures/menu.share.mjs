/** /menu with "Print and share" open. */
import menu from './menu.mjs'

export default {
  ...menu,
  act: async (page) => {
    await page.getByTestId('menu-more').click()
    await page.waitForTimeout(500)
  },
}
