/** /menu with a line opened and its price being changed. */
import menu from './menu.mjs'

export default {
  ...menu,
  act: async (page) => {
    // On a busy machine the theme question can open late.
    await page.getByRole('button', { name: 'Not now' }).click({ timeout: 2000 }).catch(() => {})
    await page.getByTestId('menu-row').first().getByRole('button').first().click()
    await page.getByRole('button', { name: /^Change the price of/ }).first().click()
    await page.waitForTimeout(400)
  },
}
