import { door } from './receiving.door.mjs'
/** Counting, and the whole delivery turned away. */
export default { ...door, act: async (page) => {
  await page.locator('[data-ux-key="door:skip-photo"]').click()
  await page.locator('[data-ux-key="door:outcome-refused"]').click()
  await page.waitForTimeout(400)
} }
