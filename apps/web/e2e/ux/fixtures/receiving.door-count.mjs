import { door } from './receiving.door.mjs'
/** Counting: one box short of the ten ordered, with two brought earlier. */
export default { ...door, act: async (page) => {
  await page.locator('[data-ux-key="door:skip-photo"]').click()
  const more = page.locator('[data-ux-key="door:cases"] button, button[data-ux-key^="door:cases"]').last()
  for (let i = 0; i < 6; i++) await more.click()
  await page.waitForTimeout(400)
} }
