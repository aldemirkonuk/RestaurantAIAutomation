/** The minute after sign-up: signed in, address not confirmed, one wrong code tried. */
export default {
  route: '/verify-email',
  api: ({ path, method, user }) => {
    if (path === '/auth/me') return { user: { ...user, email: 'deniz.kayaoglu@gmail.com', restaurantId: null, emailVerified: false } }
    if (path === '/auth/verify-email' && method === 'POST') return { __status: 400, body: { code: 'CODE_REFUSED', message: 'refused' } }
    return undefined
  },
  act: async (page) => {
    await page.fill('#verify-email-code', '482913')
    await page.getByRole('alert').first().waitFor()
    await page.waitForTimeout(400)
  },
}
