import base, { personKey } from './communications.mjs'
// On a phone, writing your own answer beside a drafted one is under More.
export default { ...base, route: `/communications?tab=mail&with=${encodeURIComponent(personKey)}&thread=th-levrek`, ready: '[data-testid=thread-more]', root: '[role=dialog]',
  act: async (page) => {
    const write = page.locator('[data-testid=write-thread-reply]')
    if (!(await write.isVisible())) await page.locator('[data-testid=thread-more]').click()
    await write.click(); await page.waitForSelector('#cmp-body'); await page.waitForTimeout(700)
  } }
