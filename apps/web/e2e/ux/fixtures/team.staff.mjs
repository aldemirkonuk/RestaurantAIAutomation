/** /team as a waiter opens it: my week, two shifts to take, one note to read, one colleague away. */
const DAYS = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']
const shift = (id, d, a, b, role, over = {}) => ({ id, restaurant_id: 'r', schedule_id: 'sch-52', member_id: 'm-14', shift_date: DAYS[d], start_time: a, end_time: b, role, shift_type: 'pm', state: 'scheduled', note: null, shift_breaks: [], recorded_break_min: 30, ...over })
export default {
  route: '/team',
  role: 'staff',
  now: '2026-12-25T10:40:00Z',
  api({ path, method, query, house, user }) {
    if (method !== 'GET') return undefined
    const team = `/restaurants/${house}/team`
    if (path === `${team}/my-week`) {
      return {
        member: { id: 'm-14', display_name: 'Elif Naz Kılıçdaroğlu' }, schedule: { id: 'sch-52', restaurant_id: house, week_start: DAYS[0], status: 'published', published_at: '2026-12-19T14:20:00Z' }, acknowledged: false,
        mine: [shift('a', 0, '16:00:00', '00:30:00', 'Garson'), shift('b', 1, '16:00:00', '00:30:00', 'Garson'), shift('c', 4, '16:00:00', '00:30:00', 'Garson'), shift('d', 5, '11:00:00', '15:00:00', 'Komi'), shift('e', 5, '18:00:00', '01:00:00', 'Garson')],
        open: [shift('o1', 5, '16:00:00', '00:30:00', 'Garson', { member_id: null, state: 'open' }), shift('o2', 6, '16:00:00', '00:30:00', 'Komi', { member_id: null, state: 'open' })],
      }
    }
    if (path === `${team}/notes`) return { weekStart: query.get('weekStart'), readable: true, reason: null, namesReadable: true, notes: [{ id: 'n-0', weekStart: DAYS[0], scheduleId: 'sch-52', body: 'Cumartesi Yalçınkaya nişanı var, 48 kişi. Herkes 15:30’da hazır olsun; salon düzenini Ayşegül Hanım anlatacak.', channels: ['inbox'], createdAt: '2026-12-20T10:12:00Z', authorUserId: 'u-2', recipients: [{ memberId: 'm-14', name: 'Elif Naz Kılıçdaroğlu', openedAt: null }], openedCount: 0, addressedCount: 1, deliveries: [] }] }
    if (path === '/house/areas') return { role: 'staff', canManage: false, inUse: true, areas: [{ kind: 'floor', name: 'Salon', defaultName: 'Floor', enabled: true, members: 11, leads: 1 }], memberships: [], mine: { memberId: 'm-14', areas: ['floor'], leadOf: ['floor'] } }
    if (path === '/house/away') return { today: DAYS[4], role: 'staff', canManage: false, namesReadable: true, windows: [{ userId: 'u-18', from: DAYS[4], until: DAYS[5], activeNow: true, name: 'Merve Şahin Karabulut' }] }
    if (path === '/auth/me/role') return { role: user.role }
    return undefined
  },
}
