/** The menu reader, opened from the store room's tools. */
import { api, NOW } from './inventory.mjs'
export default { route: '/inventory', now: NOW, api, ready: 'text=Yeni Rakı Âlâ 70 cl', root: '[role="dialog"]', act: async (page) => {
  await page.getByRole('button', { name: 'Tools', exact: true }).click()
  await page.getByRole('button', { name: /^scan (your|a) menu$/i }).first().click()
  await page.getByRole('dialog', { name: /menu/i }).waitFor()
  await page.waitForTimeout(300)
} }
