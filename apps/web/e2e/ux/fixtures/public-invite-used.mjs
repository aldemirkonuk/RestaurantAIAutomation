import { guest, signedOut } from './public-login.mjs'

export default {
  route: '/invite/KAYA2026', storage: signedOut,
  api: (q) => (q.path.startsWith('/auth/invite/') ? { valid: false, reason: 'used' } : guest(q)),
}
