import landing from './landing.mjs'
/** Two neighbouring parts open: each pushes only its own column. */
export default {
  ...landing,
  act: async (page) => {
    for (const name of ['Analytics', 'Ask']) await page.locator('.ld-parts summary', { hasText: name }).first().click()
    await page.locator('.ld-parts').scrollIntoViewIfNeeded()
  },
}
