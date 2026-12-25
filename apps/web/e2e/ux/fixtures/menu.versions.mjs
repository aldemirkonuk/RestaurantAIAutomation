/** /menu, the menus the house keeps, with one opened. */
import menu from './menu.mjs'

export default {
  ...menu,
  act: async (page) => {
    // On a busy machine the theme question can open late.
    await page.getByRole('button', { name: 'Not now' }).click({ timeout: 2000 }).catch(() => {})
    await page.getByRole('tab', { name: /menus/i }).click()
    await page.getByRole('button', { name: 'More about the 2026-11 menu (monthly)' }).click()
    await page.waitForTimeout(400)
  },
}
