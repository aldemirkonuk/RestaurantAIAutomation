import base from './communications.mjs'
export default { ...base, route: '/communications?tab=letters', ready: '[data-testid=open-drafted-reply]', root: '[role=dialog]',
  act: async (page) => { await page.locator('[data-testid=open-drafted-reply]').first().click(); await page.waitForSelector('[data-testid=draft-body]'); await page.waitForTimeout(700) } }
