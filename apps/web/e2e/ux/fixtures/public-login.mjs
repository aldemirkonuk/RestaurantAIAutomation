/** The public door. `signedOut` and `guest` are shared by the other public-* fixtures. */
export const signedOut = { accessToken: '', activeRestaurantId: '' }
export const guest = ({ path, method }) => {
  if (path === '/auth/me') return { __status: 401, body: { message: 'Unauthorized' } }
  if (method === 'GET' && path === '/auth/check-email') return { available: true, email: 'deniz@meyhanekaya.com' }
  return undefined
}
export const password = { id: 'password', label: 'Password', kind: 'password', enabled: true, disabledReason: null, order: 1 }
export const google = { id: 'google', label: 'Google', kind: 'oauth', enabled: true, disabledReason: null, order: 2 }
export default { route: '/login', ready: '.mdv-ep-leaf-title', root: '.mdv-endpaper', storage: signedOut, api: guest }
