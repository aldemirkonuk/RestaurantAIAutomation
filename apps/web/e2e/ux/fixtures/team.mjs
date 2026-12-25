/** /team on a Friday evening: 24 people, 110 shifts, five unfilled places, a called-out waiter, lapsed cards, unpriced wages. */
const NOW = '2026-12-25T15:40:00Z' // 18:40 in Izmir
const DAYS = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']
const TZ = '2026-12-20T10:12:00Z'

// name, position, home area, pattern (one letter per day: m morning, e evening, l late, s split, - off), wage, account
const CREW = [
  ['Deniz Kaya', 'Owner', 'management', '-------', null, 'owner'],
  ['Ayşegül Karamanoğlu Demirtaş', 'Restoran müdürü', 'management', 'mmmee--', 310, 'manager'],
  ['Mehmet Emin Yıldırımoğlu', 'Mutfak şefi', 'kitchen', '-eeeeee', 340, 'staff'],
  ['Hüseyin Çobanoğlu', 'Sous şef', 'kitchen', 'ee-eeee', 260, 'staff'],
  ['Fatma Nur Özdemir', 'Aşçı', 'kitchen', 'mmmmm--', 210, 'staff'],
  ['İbrahim Halil Şimşek', 'Aşçı', 'kitchen', 'e-eeeee', 210, 'staff'],
  ['Zeynep Akarsu', 'Aşçı', 'kitchen', 'mm-mmm-', 205, 'staff'],
  ['Serkan Büyükçelebi', 'Mezeci', 'kitchen', 'mmm-mmm', 195, 'staff'],
  ['Emine Türkoğlu', 'Bulaşıkçı', 'kitchen', 'eee-ee-', null, null],
  ['Yusuf Kocabıyık', 'Bulaşıkçı', 'kitchen', '--eeeee', 150, null],
  ['Gökhan Arslantürk', 'Barmen', 'bar', '-eeeell', 220, 'staff'],
  ['Selin Yılmazer', 'Barmen', 'bar', 'e-eelel', 215, 'staff'],
  ['Burak Can Hatipoğlu', 'Sommelier', 'cellar', '-eeeee-', 280, 'staff'],
  ['Elif Naz Kılıçdaroğlu', 'Garson', 'floor', 'ee-eee-', 175, 'staff'],
  ['Mustafa Kemal Aydın', 'Garson', 'floor', '-eeeeel', 175, 'staff'],
  ['Rabia Çetinkaya', 'Garson', 'floor', 'mm-memm', 170, 'staff'],
  ['Onur Demirel', 'Garson', 'floor', 'e-eeeee', 175, 'staff'],
  ['Merve Şahin Karabulut', 'Garson', 'floor', 'mmmm--m', 170, 'staff'],
  ['Kaan Özyurt', 'Garson', 'floor', '--eeeee', 165, null],
  ['Tuğba Erdoğmuş', 'Komi', 'floor', 'eee-ee-', 145, 'staff'],
  ['Ali Rıza Güneş', 'Komi', 'floor', '-ee-eee', 145, null],
  ['Nisa Bayraktar', 'Karşılama', 'floor', '-eeeee-', 180, 'staff'],
  ['Team member', 'Komi', 'floor', '-------', null, null],
  ['Cemal Uçar', 'Depo sorumlusu', 'receiving', 'mmmmm--', 185, 'staff'],
]
const TIMES = { m: ['09:00:00', '17:00:00'], e: ['16:00:00', '00:30:00'], l: ['18:00:00', '02:00:00'] }
const mid = (i) => `m-${String(i + 1).padStart(2, '0')}`
const hours = { m: 7.5, e: 8, l: 7.5 }

export default {
  route: '/team',
  now: NOW,
  api({ path, method, query, house, user }) {
    if (method !== 'GET') return undefined
    const team = `/restaurants/${house}/team`
    const members = CREW.map(([name, position, , , wage, role], i) => ({
      id: mid(i), restaurant_id: house, user_id: i === 0 ? user.userId : role ? `u-${i + 1}` : null, invite_id: null,
      display_name: name, email: role ? `kisi${i + 1}@meyhane.example` : null, phone: i % 4 === 3 ? null : `+90 532 41${i} 22 1${i}`, avatar_url: null,
      position, employment_type: i % 6 === 5 ? 'part_time' : 'full_time', home_location: null, hourly_wage: wage,
      skills: position === 'Garson' && i % 2 ? ['Komi'] : position === 'Barmen' ? ['Garson'] : [], hire_date: '2024-03-11', status: i === 22 ? 'inactive' : 'active', notes: null,
      role: role ?? null, accountLinked: !!role, linkedUser: role ? { name, email: `kisi${i + 1}@meyhane.example` } : null, ...(role === 'manager' ? { payAccess: false } : {}),
    }))
    if (path === `${team}/members`) return members
    if (path === `${team}/week`) {
      const start = query.get('weekStart')
      const thisWeek = start === DAYS[0]
      const shifts = !thisWeek ? [] : CREW.flatMap(([, position, , pattern, wage], i) => [...pattern].flatMap((p, d) => {
        if (p === '-') return []
        const [start_time, end_time] = TIMES[p]
        return [{
          id: `s-${i + 1}-${d}`, restaurant_id: house, schedule_id: 'sch-52', member_id: mid(i), shift_date: DAYS[d], start_time, end_time, role: position, shift_type: p === 'm' ? 'am' : 'pm',
          state: i === 13 && d === 4 ? 'callout' : 'scheduled', note: i === 12 && d === 5 ? 'Şarap eşleşmesi: Yalçınkaya masası, 14 kişi' : null,
          labor_cost: wage === null ? null : Math.round(wage * hours[p]), shift_breaks: [], recorded_break_min: (i + d) % 5 === 0 ? null : 30,
        }]
      })).concat([['Garson', 5, 'e'], ['Komi', 6, 'e']].map(([role, d, p], n) => ({
        id: `open-${n}`, restaurant_id: house, schedule_id: 'sch-52', member_id: null, shift_date: DAYS[d], start_time: TIMES[p][0], end_time: TIMES[p][1], role, shift_type: 'pm', state: 'open', note: null, labor_cost: null, shift_breaks: [], recorded_break_min: null,
      })))
      const gapsOn = { 4: [['Garson', 'pm', 5, 6]], 5: [['Garson', 'pm', 4, 6], ['Bulaşıkçı', 'am', 0, 1]], 6: [['Barmen', 'pm', 1, 2], ['Karşılama', 'pm', 0, 1]] }
      return {
        schedule: thisWeek ? { id: 'sch-52', restaurant_id: house, week_start: DAYS[0], status: 'published', published_at: '2026-12-19T14:20:00Z' } : null,
        shifts,
        coverage: {
          days: (thisWeek ? DAYS : []).map((date, d) => {
            const gaps = (gapsOn[d] ?? []).map(([role, period, staffed, required]) => ({ role, period, staffed, required }))
            return { date, staffed: shifts.filter((s) => s.shift_date === date && s.member_id && s.state !== 'callout').length, openShifts: shifts.filter((s) => s.shift_date === date && !s.member_id).length, gaps, status: gaps.length ? 'gap' : 'ok' }
          }),
          totalGaps: 5,
        },
        labor: {
          enabled: true, moneyVisible: true, totalHours: 846.5, breakHours: 54, assumedBreakHours: 10.5, assumedBreakShifts: 21, weeklyReviewHours: 45,
          overtime: [{ memberId: mid(2), hours: 48 }, { memberId: mid(3), hours: 48 }, { memberId: mid(14), hours: 47.5 }],
          totalCost: null, costComplete: false, pricedShifts: 104, unpricedShifts: 5, targetPct: 31, costCovers: 'scheduled_shifts', ownerShiftsLeftOut: 0,
          leave: { readable: true, paid: [{ memberId: mid(17), days: 2 }], paidDays: 2, unknownTypeDays: 1 },
        },
        receipts: [3, 4, 6, 10, 11, 12, 13, 14, 16, 19, 21].map((i) => ({ member_id: mid(i), seen_at: '2026-12-20T09:00:00Z' })),
        settings: { restaurant_id: house, labor_tracking_enabled: true, labor_target_pct: 31, allow_double_booking: false, moneyVisibleTo: 'owner', configured: true, updated_at: '2026-11-02T08:00:00Z', mayChange: { trackingOff: true, trackingOn: true, target: true, doubleBooking: true } },
        money: { currency: 'TRY', country: 'Turkey', readable: true },
      }
    }
    if (path === `${team}/certifications`) {
      return [
        [4, 'Hijyen eğitimi belgesi', '2026-12-02', 'expired'], [5, 'Portör muayenesi', '2026-11-28', 'expired'], [13, 'Hijyen eğitimi belgesi', '2026-12-18', 'expired'],
        [10, 'Alkol satış yetkinliği', '2027-01-09', 'expiring'], [2, 'Usta öğreticilik belgesi', '2028-05-01', 'valid'], [3, 'Hijyen eğitimi belgesi', '2027-10-10', 'valid'],
        [12, 'WSET Level 3', null, 'valid'], [8, 'Portör muayenesi', '2027-01-04', 'expiring'], [21, 'İlk yardım', '2027-08-01', 'submitted'],
      ].map(([i, cert_type, expires_at, status], n) => ({ id: `c-${n}`, member_id: mid(i), cert_type, issued_at: '2025-12-02', expires_at, doc_url: n % 3 ? null : 'https://files.example/belge.pdf', status }))
    }
    if (path === `${team}/coverage-templates`) {
      return [['Garson', null, 'pm', 5], ['Garson', 5, 'pm', 6], ['Aşçı', null, 'pm', 1], ['Bulaşıkçı', 6, 'am', 1], ['Barmen', null, 'pm', 2], ['Karşılama', 0, 'pm', 1]]
        .map(([role, day_of_week, shift_period, min_staff], i) => ({ id: `r-${i}`, role, day_of_week, shift_period, min_staff }))
    }
    if (path === `${team}/notes`) {
      return {
        weekStart: query.get('weekStart'), readable: true, reason: null, namesReadable: true, receiptsReadable: true, receiptsReason: null,
        notes: ['Cumartesi Yalçınkaya nişanı var, 48 kişi. Herkes 15:30’da hazır olsun; salon düzenini Ayşegül Hanım anlatacak.', 'Yılbaşı gecesi için izin istekleri pazar akşamına kadar.'].map((body, n) => ({
          id: `n-${n}`, weekStart: DAYS[0], scheduleId: 'sch-52', body, channels: ['inbox', 'push'], createdAt: TZ, authorUserId: user.userId,
          recipients: [1, 2, 3, 4, 6, 10, 11, 12, 13, 14, 15, 16].map((i, k) => ({ memberId: mid(i), name: CREW[i][0], openedAt: k < 7 ? TZ : null })), openedCount: 7, addressedCount: 12, deliveries: [],
        })),
      }
    }
    if (path === `${team}/time-off`) {
      return [[17, '2026-12-25', '2026-12-26', 'Aile ziyareti', 'approved', 'paid'], [6, '2026-12-31', '2027-01-01', 'Yılbaşı', 'pending', 'unknown'], [19, '2026-12-31', '2026-12-31', null, 'pending', 'unknown'], [11, '2027-01-04', '2027-01-08', 'Kayak', 'pending', 'paid']]
        .map(([i, start_date, end_date, reason, status, leave_type], n) => ({ id: `t-${n}`, member_id: mid(i), start_date, end_date, reason, status, leave_type, reviewed_by: null, created_at: TZ }))
    }
    if (path === '/house/areas') {
      const kinds = [['kitchen', 'Mutfak'], ['bar', 'Bar'], ['floor', 'Salon'], ['cellar', 'Mahzen'], ['receiving', 'Mal kabul'], ['management', 'Yönetim']]
      const memberships = CREW.flatMap(([, , kind, , , role], i) => (i === 22 ? [] : [{ memberId: mid(i), userId: role ? `u-${i + 1}` : null, kind, lead: [1, 2, 10, 13].includes(i) }]))
      return { role: 'owner', canManage: true, inUse: true, areas: kinds.map(([kind, name]) => ({ kind, name, defaultName: kind, enabled: true, members: memberships.filter((m) => m.kind === kind).length, leads: memberships.filter((m) => m.kind === kind && m.lead).length })), memberships, mine: { memberId: mid(0), areas: ['management'], leadOf: [] } }
    }
    if (path === '/house/away') return { today: DAYS[4], role: 'owner', canManage: true, namesReadable: true, windows: [{ userId: 'u-18', from: DAYS[4], until: DAYS[5], activeNow: true, setBySelf: true, name: CREW[17][0] }] }
    if (path === '/authority/grants') {
      const grant = (id, i, over = {}) => ({ id, scope: 'vendor_send', grantee: { userId: `u-${i + 1}`, name: CREW[i][0] }, grantedBy: { userId: user.userId, name: user.name }, vouchedBy: { userId: user.userId, name: user.name }, limitAmount: null, limitCurrency: null, expiresAt: null, createdAt: TZ, revokedAt: null, revokedBy: null, awaitingSince: null, awaitingReason: null, ownerOnly: false, state: 'live', ...over })
      return { viewerIsOwner: true, viewer: 'owner', grants: [grant('g1', 12, { limitAmount: 25000, limitCurrency: 'TRY' }), grant('g2', 23), grant('g3', 10, { state: 'revoked', revokedAt: TZ, revokedBy: { userId: user.userId, name: user.name } })] }
    }
    if (path === '/settings-audit') return { restaurantId: house, entries: [], readable: true, reason: null, oldestAt: null, recordingSince: '2026-09-03' }
    return undefined
  },
}
