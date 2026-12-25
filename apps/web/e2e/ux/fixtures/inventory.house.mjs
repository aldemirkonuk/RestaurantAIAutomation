/** /house on an owner's second evening: a menu and a vendor are in, the invoice and the first count are not. */
import { api as stock, goods, NOW, zones } from './inventory.mjs'
const firstCount = goods.map((g, i) => ({ ...g, storage_location_id: zones[i % 5].id, lastCountedAt: i % 5 === 1 ? '2026-12-25T12:00:00Z' : null }))
export function api(ask) {
  const { path, method, house, user } = ask
  if (method !== 'GET') return undefined
  if (path === `/inventory/${house}`) return firstCount
  if (path === '/onboarding/progress') return { id: 'o1', user_id: user.userId, restaurant_id: house, menu_uploaded: true, menu_current: false, vendor_added: true, team_member_invited: false, checklist_dismissed: true, completed_at: null, threshold_configured: true }
  if (path === '/settings/data-terms') return { readable: true, reason: null, version: 1, digest: '', statements: [], subprocessors: [], changedSince: {}, acceptance: null, current: true, yours: { current: true }, jev: { enabled: false, effective: false, pausedBecause: null } }
  return stock(ask)
}
export default { route: '/house', now: NOW, api, ready: 'text=Count what is on the shelf' }
