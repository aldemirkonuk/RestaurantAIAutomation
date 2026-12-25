import { guest, signedOut } from './public-login.mjs'

/** An account with no way in yet, then the emailed code. */
const email = 'deniz.kayaoglu@meyhanekayaalsancak.com.tr'
export default {
  route: '/login', ready: '.mdv-ep-leaf-title', root: '.mdv-endpaper', storage: signedOut,
  api: (q) => {
    if (q.path === '/auth/sign-in-methods') return { email, methods: [], unavailable: [], declared: [], noSignInMethod: true }
    if (/code/.test(q.path) && q.method === 'POST') return { message: 'If that address has an account, a 6-digit code is on its way. It works for 10 minutes.' }
    return guest(q)
  },
  act: async (page) => {
    await page.fill('#email', email)
    await page.getByRole('button', { name: /^Continue$/ }).click()
    await page.getByRole('button', { name: /sign-in code/i }).click()
    await page.locator('#sign-in-code').waitFor()
    await page.waitForTimeout(400)
  },
}
