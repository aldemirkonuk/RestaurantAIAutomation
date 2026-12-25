import { guest, signedOut } from './public-login.mjs'

export default {
  route: '/forgot-password?email=deniz.kayaoglu%40meyhanekayaalsancak.com.tr', storage: signedOut,
  api: (q) => (q.path === '/auth/request-password-reset' ? { success: true } : guest(q)),
  act: async (page) => { await page.locator('form button[type=submit]').click(); await page.getByRole('status').first().waitFor(); await page.waitForTimeout(400) },
}
