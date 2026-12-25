import { readFileSync } from 'node:fs'

/**
 * What the real gateway answers for a restaurant opened a minute ago, recorded
 * page by page (long lists cut to 12, names and addresses replaced). A page with
 * no fixture of its own is therefore measured on true shapes, and as a new
 * owner first sees it.
 */
const recorded = JSON.parse(readFileSync(new URL('./_house.json', import.meta.url), 'utf8'))
const fromRecording = (path, house, user) => {
  const body = recorded[path.replace(house, '{house}')]
  return body === undefined ? undefined : JSON.parse(JSON.stringify(body).replaceAll('{house}', house).replaceAll('{user}', user.userId))
}

/** Reads every signed-in page makes. A page fixture answers its own; these answer the shell. */
export function shared({ path, method, house, user }) {
  if (method !== 'GET') return undefined
  if (path === '/organizations/branches') return [{ id: house, name: 'Meyhane Kaya', city: 'Izmir', country: 'TR', currency: 'TRY', role: user.role, is_active: true, isActive: true }]
  if (path === `/users/${user.userId}/preferences`) return {}
  if (path === '/settings/currency') return { restaurantId: house, code: 'TRY', country: 'TR', readable: true, reason: null, statedAt: '2026-09-01T09:00:00Z' }
  if (path === '/onboarding/progress') {
    return { id: 'o1', user_id: user.userId, restaurant_id: house, menu_uploaded: true, menu_current: true, vendor_added: true, team_member_invited: true, checklist_dismissed: true, completed_at: '2026-09-04T09:00:00Z' }
  }
  if (path === '/settings/data-terms') return { readable: true, reason: null, version: 1, digest: '', statements: [], subprocessors: [], changedSince: {}, acceptance: null, current: true, yours: { current: true }, jev: { enabled: false, effective: false, pausedBecause: null } }
  if (path === '/arrival') return { folios: { readable: true, data: [{ folio: 'evidence', state: 'posted' }] } }
  if (path === '/calendar/ical-token') {
    return { connected: false, createdAt: null, issuedAt: null, lastFetchedAt: null, role: user.role, scope: 'Shows the whole house.', categories: null, canPickCategories: true, areasModelled: false, houseLinkRetired: false, issued: null }
  }
  if (path === '/calendar/day-record') return { days: [] }
  if (path === '/calendar/ical-links') return []
  if (path === '/health/ready') return { status: 'ok' }
  if (path.startsWith('/pos-hub/keys/')) return []
  if (path === '/procurement/documents/export/verified.csv/allowed') return { allowed: true }
  return fromRecording(path, house, user)
}
