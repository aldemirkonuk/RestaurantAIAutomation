import base, { personKey } from './communications.mjs'
export default { ...base, route: `/communications?tab=mail&with=${encodeURIComponent(personKey)}&thread=th-levrek`, ready: '[data-testid=write-thread-reply]', root: '[role=dialog]',
  act: async (page) => { await page.locator('[data-testid=write-thread-reply]').click(); await page.waitForSelector('#cmp-body'); await page.waitForTimeout(700) } }
