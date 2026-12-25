/** The menu reader, opened over the store room. */
export default { route: '/inventory', root: '[role="dialog"]', act: async (page) => {
  await page.getByRole('button', { name: /^scan (your|a) menu$/i }).first().click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(300)
} }
