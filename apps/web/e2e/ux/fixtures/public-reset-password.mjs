import { guest, signedOut } from './public-login.mjs'

/** A link already spent: the refusal and the way to a new one. */
export default {
  route: '/reset-password?token=0123456789abcdef', storage: signedOut,
  api: (q) => (q.path === '/auth/reset-password' ? { __status: 400, body: { message: 'This reset link has already been used. Request a new one.' } } : guest(q)),
  act: async (page) => {
    await page.fill('#password', 'yeni-parola-1')
    const again = page.locator('#confirmPassword')
    if (await again.count()) await again.fill('yeni-parola-1')
    await page.locator('form button[type=submit]').click()
    await page.getByRole('alert').first().waitFor()
    await page.waitForTimeout(400)
  },
}
