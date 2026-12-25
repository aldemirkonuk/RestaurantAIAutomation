/** Sign-up made the account but the verification mail did not leave. */
const email = 'deniz.kayaoglu@gmail.com'
export const withMailNote = (outcome) => ({
  route: '/verify-email',
  api: ({ path, user }) => (path === '/auth/me' ? { user: { ...user, email, restaurantId: null, emailVerified: false } } : undefined),
  act: async (page) => {
    await page.evaluate((note) => sessionStorage.setItem('mudavym:verification-mail', note), JSON.stringify({ outcome, email }))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByText(outcome === 'not_sent' ? 'Nothing was sent' : 'may still arrive').waitFor()
    await page.waitForTimeout(400)
  },
})
export default withMailNote('not_sent')
