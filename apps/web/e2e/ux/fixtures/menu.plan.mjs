/** /menu with January's draft opened to its plan: what choosing it would do. */
import menu from './menu.mjs'

export default {
  ...menu,
  act: async (page) => {
    // The kept menus may sit behind a tab.
    const tab = page.getByRole('tab', { name: /menus/i })
    if (await tab.count()) await tab.click()
    await page.getByRole('button', { name: 'Make the 2027-01 menu (monthly) current' }).click()
    await page.getByTestId('menu-plan').waitFor()
    await page.waitForTimeout(400)
  },
}
