/** Studio's contributors: one trusted, one on the way, one switched off. */
import { now, storage } from './_studio.mjs'

const person = (n, extra) => ({
  id: `c-${n}`, user_id: `user-000${n}`, role: 'certified_contributor', granted_at: `2026-1${n % 2}-04T10:00:00Z`, revoked_at: null,
  consecutive_approved_overrides: 0, promotion_policy: 'queue', auto_promote_earned_at: null, scopes: ['wine_library'], ...extra,
})
const contributors = [
  person(1, { name: 'Selin Aksoy', email: 'selin@kav.example', promotion_policy: 'auto_promote' }),
  person(2, { name: 'Emre Tunç', email: 'emre@kav.example', consecutive_approved_overrides: 3 }),
  person(3, { name: 'Derya Uslu', email: 'derya@kav.example', revoked_at: '2026-12-10T10:00:00Z' }),
]

export default {
  route: '/studio/certify',
  now,
  storage,
  ready: 'main table',
  api: ({ path }) => (path === '/studio/contributors' ? { contributors } : undefined),
}
