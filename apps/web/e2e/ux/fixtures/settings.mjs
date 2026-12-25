import { readFileSync } from 'node:fs'

const recorded = JSON.parse(readFileSync(new URL('./_house.json', import.meta.url), 'utf8'))
const PEOPLE = ['Deniz Kaya', 'Mehmet Ali Yıldırım', 'Ayşe Nur Demircioğlu', 'Hüseyin Karaosmanoğlu', 'Zeynep Şahin', 'Emre Çelik', 'Fatma Gül Özdemir', 'Burak Aydın', 'Selin Kılıç', 'Oğuzhan Yılmaz', 'Merve Arslan', 'Kemal Tunç', 'Elif Su Bayraktar', 'Can Doğan', 'Gizem Polat', 'Serkan Erdoğan']
const VENDORS = ['Kavaklıdere Şarapları Dağıtım A.Ş.', 'Ege Deniz Ürünleri Balıkçılık Ltd.', 'Urla Bağcılık ve Şarapçılık', 'Çeşme Taze Sebze Meyve Hali', 'Anadolu Efes Pazarlama', 'Mey Diageo Ege Bölge', 'Tire Süt Kooperatifi', 'Pınar Et Entegre', 'Ayvalık Zeytinyağı Üreticileri Birliği', 'Metro Toptancı Market Balçova', 'Doluca Şarap Pazarlama', 'İzmir Kuru Gıda Baharat', 'Bozcaada Corvus', 'Kemalpaşa Fırıncılık', 'Coca-Cola İçecek İzmir', 'Suvla Şarapları', 'Temizlik Dünyası Endüstriyel', 'Karaburun Balık Hali']
const by = (i) => ({ userId: `p${i}`, name: PEOPLE[i] })
const unknown = { value: null, source: 'unknown', reason: 'fewer than three dated orders to read a pattern from' }

const vendor = (name, i) => ({
  providerId: `v${i}`, providerName: name, ordersInWindow: i % 6 === 5 ? 0 : 41 - i * 2,
  lastOrderedAt: i % 6 === 5 ? null : `2026-12-${String(23 - (i % 20)).padStart(2, '0')}T08:10:00Z`,
  deliveryWeekdays: i % 3 === 0 ? { value: [1, 3, 5], source: 'stated', statedBy: by(1), statedAt: '2026-11-04T10:00:00Z', contradiction: i === 3 ? 'The last four deliveries came on Tuesday.' : null } : i % 3 === 1 ? { value: [2, 4], source: 'inferred', n: 14, confidence: 'medium', basis: '14 deliveries in the window' } : unknown,
  orderCutoff: i % 3 === 0 ? { value: { time: '16:00', offsetDays: 1 }, source: 'stated', statedAt: '2026-11-04T10:00:00Z' } : unknown,
  minimumOrder: i % 2 ? { value: 2500 + i * 250, source: 'vendor_record', column: 'minimum_order' } : unknown,
  leadTimeDays: i % 4 === 1 ? { value: 2, source: 'inferred', n: 9, confidence: 'high' } : unknown,
  paymentTerms: i % 4 === 0 ? { value: '30 gün vade', source: 'stated', statedAt: '2026-11-04T10:00:00Z' } : unknown,
  notes: i === 0 ? 'Arife günleri sipariş saat 12:00’de kapanır; Hakan Bey’i arayın.' : null,
  statedBy: i % 3 === 0 ? by(1) : null, statedAt: i % 3 === 0 ? '2026-11-04T10:00:00Z' : null,
})

const CHANGES = [
  ['approval_threshold_updated', 'thresholds', 'manager_ceiling', { amountLimit: { from: 10000, to: 15000 } }],
  ['vendor_terms_updated', 'vendor-terms', VENDORS[0], { orderCutoffTime: { from: '15:00', to: '16:00' } }],
  ['feature_flag_updated', 'features', 'enable_ai_negotiation', { enabled: { from: true, to: false } }],
  ['member_role_updated', 'team', 'Emre Çelik', { role: { from: 'staff', to: 'manager' } }],
  ['currency_updated', 'currency', null, { currency: { from: null, to: 'TRY' } }],
  ['time_zone_updated', 'time-zone', null, { timezone: { from: null, to: 'Europe/Istanbul' } }],
]

export function settingsReads({ path, method, house, user }) {
  if (method !== 'GET') return undefined
  if (path === '/organizations/branches') {
    return [['Meyhane Kaya', 'İzmir'], ['Meyhane Kaya Alaçatı Sahil', 'Çeşme'], ['Kaya Ocakbaşı Bornova', 'İzmir'], ['Kaya Balık Urla İskele', 'Urla']].map(([name, city], i) => ({ id: i ? `b${i}` : house, name, city, country: 'TR', currency: 'TRY', role: user.role, is_active: true, isActive: true, chain_id: i < 3 ? 'c1' : null, chain_name: i < 3 ? 'Kaya Restoran Grubu' : null, updated_at: '2026-11-20T09:00:00Z' }))
  }
  if (path === `/users/${user.userId}/preferences`) return { preferences: { ground: 'paper', mapDefaultScope: 'city' }, updatedAt: '2026-11-04T09:00:00Z' }
  if (path === '/organizations/chains') return [{ id: 'c1', name: 'Kaya Restoran Grubu', updated_at: '2026-10-02T09:00:00Z' }]
  if (path === `/restaurants/${house}/members`) {
    return PEOPLE.map((name, i) => ({ id: `m${i}`, user_id: i ? `p${i}` : user.userId, role: i === 0 ? 'owner' : i < 4 ? 'manager' : 'staff', created_at: i === 9 ? null : `2026-0${1 + (i % 9)}-14T09:00:00Z`, is_active: true, users: { name, email: i === 6 ? undefined : `${name.split(' ').at(-1).toLocaleLowerCase('tr').normalize('NFD').replace(/[^a-z]/g, '')}${i}@meyhanekaya.test` } }))
  }
  if (path === `/restaurants/${house}/invites`) return [['MK-7QX4', 'staff', '2026-12-28'], ['MK-91TR', 'manager', '2026-12-26'], ['MK-2HHB', 'staff', '2026-12-20']].map(([code, role, d], i) => ({ id: `i${i}`, code, role, expires_at: `${d}T09:00:00Z`, created_at: i === 2 ? null : '2026-12-18T09:00:00Z' }))
  if (path === '/settings/feature-flags') return { enable_ai_negotiation: true, enable_ai_autonomous_send: true, enable_house_inbox_read: false, scheduled_communications: true, enable_auto_reorder: false, mudavym_design_arrival: true, mudavym_design_inventory_next: true }
  if (path === '/settings/approval-thresholds') {
    const base = recorded[path]
    return { ...base, restaurantId: house, policyEmpty: false,
      thresholds: [{ rule: 'manager_ceiling', enabled: true, amountLimit: 15000, percentLimit: null, requiredRole: 'owner', setBy: by(0), updatedAt: '2026-12-02T09:00:00Z' }, { rule: 'price_jump', enabled: false, amountLimit: null, percentLimit: 10, requiredRole: 'manager', setBy: by(1), updatedAt: '2026-11-12T09:00:00Z' }],
      retrospective: { ...base.retrospective, ordersRead: 418, counts: [{ rule: 'manager_ceiling', tested: 418, wouldHaveFired: 37 }, { rule: 'new_vendor', tested: 418, wouldHaveFired: 9 }, { rule: 'price_jump', tested: 0, wouldHaveFired: 0 }] } }
  }
  if (path === '/vendor-terms') return { ...recorded[path], restaurantId: house, vendors: VENDORS.map(vendor), sources: { providers: { readable: true, reason: null, rows: 18 }, statedTerms: { readable: true, reason: null, rows: 6 }, orders: { readable: true, reason: null, rows: 418 } } }
  if (path === '/settings-audit') {
    return { restaurantId: house, readable: true, reason: null, oldestAt: '2026-09-03T09:00:00Z', recordingSince: '2026-09-03',
      entries: Array.from({ length: 34 }, (_, i) => { const [action, register, subject, fields] = CHANGES[i % CHANGES.length]; return { id: `e${i}`, occurredAt: `2026-12-${String(24 - Math.floor(i / 2)).padStart(2, '0')}T1${i % 9}:2${i % 6}:00Z`, action, register, entityType: register, entityId: null, subject, actor: i === 7 ? { userId: null, name: null, email: null } : { ...by(i % 4), email: null }, fields } }) }
  }
  if (path === '/settings/carrying-cost') return { ...recorded[path], restaurantId: house, percentPerMonth: 0.8, basis: 'yüzde 48 kredi maliyeti ve soğuk oda', statedAt: '2026-10-10T09:00:00Z', statedBy: by(0) }
  if (path === '/settings/vendor-tone-scoring') return { restaurantId: house, enabled: null, readable: false, reason: 'the switch row did not answer in time', statedAt: null, statedBy: null }
  if (path === `/restaurants/${house}/operating-hours`) {
    const late = [{ open: '17:00', close: '01:00' }], day = [{ open: '12:00', close: '15:30' }, { open: '18:00', close: '23:30' }]
    return { restaurantId: house, timezone: 'Europe/Istanbul', updatedAt: '2026-12-01T09:00:00Z', operatingHours: { mon: [], tue: day, wed: day, thu: day, fri: late, sat: late, sun: [{ open: '11:00', close: '22:00' }] } }
  }
  if (path.endsWith('/digest') && path.startsWith('/analytics/')) return { set: true, stated: true, digestEnabled: true, digestHour: 7, digestMinUrgency: 'this_week', recipientEmail: 'mutfak@meyhanekaya.test', lastSentAt: '2026-12-22T04:00:00Z' }
  if (path === '/notifications/preferences') return { ...recorded[path], userId: user.userId, sms: true, quietHours: { enabled: true, startTime: '23:30', endTime: '08:30' }, reportsMode: 'in_app', updatedAt: '2026-12-10T09:00:00Z' }
  if (path === '/pricing/target-margin') return { restaurantId: house, bottlePct: 65, glassPct: 75, bandPct: 3, pour: { confirmed: true, ml: 150, confirmedAt: '2026-11-01T09:00:00Z', confirmedBy: by(0) }, readable: true, reason: null, statedAt: '2026-11-01T09:00:00Z', statedBy: by(0) }
  if (path === `/cellar/${house}/registers`) return { ...recorded['/cellar/{house}/registers'], restaurantId: house, registers: recorded['/cellar/{house}/registers'].registers.map((r, i) => ({ ...r, carried: [true, true, null, true, false, true, null][i] ?? null, decidedBy: ['house', 'house', 'inferred', 'house', 'house', 'inferred', 'unknown'][i] ?? 'unknown' })) }
  return undefined
}

export default { route: '/settings', now: '2026-12-25T09:00:00Z', api: settingsReads }
