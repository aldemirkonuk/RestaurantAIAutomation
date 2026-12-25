/** /menu, the locked prices, with one opened. */
import menu from './menu.mjs'

export default {
  ...menu,
  act: async (page) => {
    // On a busy machine the theme question can open late.
    await page.getByRole('button', { name: 'Not now' }).click({ timeout: 2000 }).catch(() => {})
    await page.getByRole('tab', { name: /locked/i }).click()
    await page.getByTestId('locked-price-row').first().getByRole('button').first().click()
    await page.waitForTimeout(400)
  },
}
