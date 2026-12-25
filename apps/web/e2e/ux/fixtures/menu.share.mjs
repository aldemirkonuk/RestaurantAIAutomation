/** /menu with "Print and share" open. */
import menu from './menu.mjs'

export default {
  ...menu,
  act: async (page) => {
    // On a busy machine the theme question can open late.
    await page.getByRole('button', { name: 'Not now' }).click({ timeout: 2000 }).catch(() => {})
    await page.getByTestId('menu-more').click()
    await page.waitForTimeout(500)
  },
}
