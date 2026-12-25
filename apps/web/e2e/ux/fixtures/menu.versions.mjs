/** /menu, the menus the house keeps, with one opened. */
import menu from './menu.mjs'

export default {
  ...menu,
  act: async (page) => {
    await page.getByRole('tab', { name: /menus/i }).click()
    await page.getByRole('button', { name: 'More about the 2026-11 menu (monthly)' }).click()
    await page.waitForTimeout(400)
  },
}
