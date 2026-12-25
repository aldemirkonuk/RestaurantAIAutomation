/** The count sheet for one shelf, two boxes filled and one not a number. */
import { api, NOW } from './inventory.mjs'
export default {
  route: '/inventory', now: NOW, api, ready: 'text=Yeni Rakı Âlâ 70 cl', root: '[role=dialog]',
  act: async (page) => {
    await page.getByRole('button', { name: 'Count a shelf' }).click()
    await page.getByRole('button', { name: /^Bar arkası/ }).click()
    const boxes = page.getByRole('textbox')
    await boxes.nth(0).fill('17')
    await boxes.nth(1).fill('3')
    await boxes.nth(2).fill('iki')
    await page.waitForTimeout(400)
  },
}
