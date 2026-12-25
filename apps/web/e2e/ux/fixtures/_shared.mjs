/** Reads every signed-in page makes. A page fixture answers its own; these answer the shell. */
export function shared({ path, method, house, user }) {
  if (method !== 'GET') return undefined
  if (path === '/organizations/branches') return [{ id: house, name: 'Meyhane Kaya', city: 'Izmir', country: 'TR', currency: 'TRY', role: user.role, is_active: true, isActive: true }]
  if (path === `/users/${user.userId}/preferences`) return {}
  if (path === '/settings/currency') return { restaurantId: house, code: 'TRY', country: 'TR', readable: true, reason: null, statedAt: '2026-09-01T09:00:00Z' }
  if (path === '/onboarding/progress') {
    return { id: 'o1', user_id: user.userId, restaurant_id: house, menu_uploaded: true, menu_current: true, vendor_added: true, team_member_invited: true, checklist_dismissed: true, completed_at: '2026-09-04T09:00:00Z' }
  }
  if (path === '/arrival') return { folios: { readable: true, data: [{ folio: 'evidence', state: 'posted' }] } }
  if (path === '/calendar/ical-token') {
    return { connected: false, createdAt: null, issuedAt: null, lastFetchedAt: null, role: user.role, scope: 'Shows the whole house.', categories: null, canPickCategories: true, areasModelled: false, houseLinkRetired: false, issued: null }
  }
  return undefined
}
