/** Verified, no house yet: the first of two steps. */
export default {
  route: '/get-started', ready: 'input[aria-label="Restaurant name"]', root: '.mudavym',
  api: ({ path, user }) => (path === '/auth/me' ? { user: { ...user, name: 'Deniz Kayaoğlu', restaurantId: null, role: null } } : undefined),
  storage: { activeRestaurantId: '', accessToken: `${btoa('{"alg":"HS256","typ":"JWT"}')}.${btoa('{"sub":"e2e-test-user-001","email":"dev@wineops.test","exp":9999999999}')}.sig` },
}
