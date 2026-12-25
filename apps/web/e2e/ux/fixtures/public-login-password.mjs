import { google, guest, password, signedOut } from './public-login.mjs'

/** Step two: a long address, a password and a linked Google account, after one wrong password. */
const email = 'deniz.kayaoglu@meyhanekayaalsancak.com.tr'
export default {
  route: '/login', ready: '.mdv-ep-leaf-title', root: '.mdv-endpaper', storage: signedOut,
  api: (q) => {
    if (q.path === '/auth/sign-in-methods') return { email, methods: [password, google], unavailable: [], declared: [password, google], noSignInMethod: false }
    if (q.path === '/auth/login') return { __status: 401, body: { message: 'Invalid credentials' } }
    return guest(q)
  },
  act: async (page) => {
    await page.fill('#email', email)
    await page.getByRole('button', { name: /^Continue$/ }).click()
    await page.fill('#password', 'not-the-password')
    await page.getByRole('button', { name: 'Sign In', exact: false }).first().click()
    await page.getByRole('alert').first().waitFor()
    await page.waitForTimeout(400)
  },
}
