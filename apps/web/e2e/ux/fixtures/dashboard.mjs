import { shared } from './_shared.mjs'

/** A busy meyhane on the Wednesday before Christmas, 16:40 in Izmir. */
export const NOW = '2026-12-23T13:40:00Z'
const DAY = 86_400_000
/** The app takes its house from the session's token and only a versioned uuid (`isUuid`, AuthContext). */
export const HOUSE = '7c1e5a90-3b42-4d8f-9a61-2f0d84c6b713'
const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64')
export const storageFor = (role) => ({
  accessToken: `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: 'e2e-test-user-001', email: 'dev@wineops.test', role, restaurantId: HOUSE, app_metadata: { roles: [] }, exp: 9999999999 })}.sig`,
  activeRestaurantId: HOUSE,
})
export const at = (days, hours = 0) => new Date(Date.parse(NOW) - days * DAY - hours * 3_600_000).toISOString()
const day = (n) => new Date(Date.parse(NOW) + n * DAY).toISOString().slice(0, 10)

/** The shell's reads in a house that is resolved. */
export function shell(ask) {
  const { path, user } = ask
  if (path.endsWith('/auth/me')) return { user: { ...user, restaurantId: HOUSE } }
  if (path === '/mail/summary') return { waitingPeople: 3, inToday: 11, zone: { zone: 'Europe/Istanbul' } }
  if (path === '/procurement/documents') return { items: [], hasMore: false }
  if (path === '/notifications/unread/count') return { count: 19 }
  if (path === '/house/counter') return { readAt: NOW, house: { id: HOUSE, currency: { state: 'recorded', code: 'TRY' } }, role: user.role, registers: [] }
  return shared({ ...ask, house: HOUSE })
}

const VENDORS = ['Kavaklıdere Şarapları Ege Bölge Dağıtım', 'Doluca Bağcılık ve Şarapçılık A.Ş.', 'Suvla Gelibolu', 'Mey|Diageo İzmir Bayii', 'Urla Şarapçılık', 'Balıkçı Hasan Usta ve Oğulları', 'Çeşme Hal Sebze Meyve Komisyonculuğu']
const order = (n, wineName, v, quantity, unitType, totalCost, status, ago, priority) => ({
  id: `o${n}`, orderNumber: `PO-2026-${String(1180 + n)}`, restaurantId: HOUSE, inventoryId: `i${n}`, providerId: `v${v}`,
  quantity, unitType, finalPrice: totalCost === null ? null : totalCost / quantity, totalCost, currency: totalCost === null ? null : 'TRY',
  status, requestedAt: at(ago), wineName, providerName: VENDORS[v],
  priority: { flagged: priority.length > 0, reasons: priority, unknown: [] },
})
const pending = [
  order(1, 'Kavaklıdere Ancyra Kalecik Karası 2022', 0, 48, 'bottles', 27840, 'pending', 0.1, ['running_out', 'needs_signature']),
  order(2, 'Yeni Rakı 70cl', 3, 12, 'cases', 96480, 'pending', 0.4, ['price_jump']),
  order(3, 'Suvla Grand Reserve Karasakız 2019', 2, 24, 'bottles', 38160, 'pending', 1, ['manager_ceiling']),
  order(4, 'Levrek, çiftlik 400/600', 5, 30, 'kg', 17250, 'pending', 1.2, []),
  order(5, 'Urla Karası Vourla Boğazkere-Nero d’Avola 2021', 4, 18, 'bottles', null, 'pending', 2, []),
  order(6, 'Sarafin Sauvignon Blanc 2024', 1, 36, 'bottles', 29520, 'counter_offered', 3, []),
  order(7, 'Deniz börülcesi, taze', 6, 15, 'kg', 2700, 'pending', 4, []),
]
const gate = {
  restaurantId: HOUSE, callerRole: 'owner', policySet: true, policyNote: null, readable: true, reason: null,
  orders: pending.map((o) => ({ orderId: o.id, mayApprove: true, requiredRole: null, sentence: null })),
}

const low = [
  ['Kavaklıdere Ancyra Kalecik Karası', 2, 24, 2022], ['Yeni Rakı 70cl', 5, 48, null], ['Sarafin Sauvignon Blanc', 3, 18, 2024],
  ['Doluca Kav Boğazkere-Öküzgözü', 4, 18, 2021], ['Urla Karası Vourla Boğazkere-Nero d’Avola', 0, 12, 2021], ['Efes Pilsen 50cl fıçı', 1, 4, null],
  ['Tekirdağ Rakısı Altın Seri 70cl', 6, 24, null], ['Villa Doluca Beyaz', 9, 24, 2025], ['Corvus Rarum', 2, 6, 2017], ['Beylerbeyi Göbek Rakısı 100cl', 3, 12, null],
  ['Chamlija Blush Rosé', 5, 12, 2025], ['Sevilen 900 Fumé Blanc', 4, 12, 2023], ['Kırmızı pul biber, Antep', 1, 3, null], ['Prodom Syrah–Petit Verdot', 5, 12, 2020], ['Zeytinyağı, Ayvalık erken hasat 5L', 3, 6, null],
].map(([wine_name, stock_live, threshold_min, vintage], i) => ({ id: `i${i + 1}`, wine_name, stock_live, threshold_min, vintage }))

const oneTap = (n, title, description, priority, status, ago, more = {}) => ({ id: `t${n}`, restaurantId: HOUSE, userId: 'e2e-test-user-001', actionType: 'custom', title, description, actionUrl: null, priority, icon: null, status, relatedOrderId: null, createdAt: at(ago), ...more })
const actions = [
  oneTap(1, 'Count the terrace fridge before Friday', 'Elif saw two open Blush Rosé boxes that were never put away.', 'high', 'pending', 0.2),
  oneTap(2, 'Confirm the Suvla delivery', '24 bottles of Grand Reserve Karasakız 2019, due this morning.', 'urgent', 'pending', 0.3, { actionType: 'confirm_delivery', relatedOrderId: 'o11' }),
  oneTap(3, 'Call Balıkçı Hasan about New Year’s Eve', 'He needs the kilo count by Saturday noon.', 'medium', 'pending', 1),
  oneTap(4, 'Print the winter wine list', 'Two corrections are waiting from Mehmet Can Özdemir.', 'low', 'pending', 3),
  oneTap(5, 'Ask the landlord about the terrace heaters', null, 'low', 'pending', 8),
]

const daily = Array.from({ length: 31 }, (_, i) => {
  const date = `2026-12-${String(i + 1).padStart(2, '0')}`
  const future = i + 1 > 23, monday = new Date(`${date}T12:00:00Z`).getUTCDay() === 1
  const checks = future ? null : monday ? 0 : 46 + ((i * 17) % 71)
  const events = { 4: [['Wine tasting with Urla Şarapçılık', 'tasting', '15:00']], 23: [['Delivery: Mey|Diageo', 'delivery', '11:00'], ['Private table, 24 guests', 'meeting', '20:30']], 24: [['Christmas Eve, two sittings', 'reminder', '19:00']], 26: [['Full cellar count', 'inventory', '10:00']], 31: [['New Year’s Eve gala', 'reminder', '20:00'], ['Delivery: Balıkçı Hasan Usta', 'delivery', '09:30'], ['Extra staff briefing', 'meeting', '16:00']] }[i + 1] ?? []
  return {
    date, procurement_spend: i % 4 === 1 && !future ? 18400 + ((i * 7919) % 42000) : 0, bottles_sold: future ? 0 : i % 4 === 1 ? 36 + ((i * 13) % 90) : 0,
    order_count: i % 4 === 1 && !future ? 1 + (i % 3) : 0,
    // The 9th's till import never answered: unknown, not a quiet day.
    net_sales: future || i + 1 === 9 ? null : monday ? 0 : 61500 + ((i * 7919) % 67000),
    checks: i + 1 === 9 ? null : checks, net_checks: i + 1 === 9 || future ? null : i + 1 === 12 ? checks - 6 : checks,
    events: events.map(([title, event_type, event_time], n) => ({ id: `e${i + 1}-${n}`, title, event_type, event_time, event_date: date })),
  }
})
const sum = (k) => daily.reduce((n, d) => n + (d[k] ?? 0), 0)

const activity = [
  ['order', 'order_approved', 'Order approved', 'Doluca Kav Boğazkere-Öküzgözü 2021, 24 bottles', 0.05], ['delivery', 'delivery', 'Delivery received', 'Mey|Diageo İzmir Bayii, 9 of 10 cases', 0.2],
  ['count', 'inventory', 'Count saved', 'Bar, 41 items by Mehmet Can Özdemir', 0.3], ['invoice', 'invoice', 'Invoice filed', 'Çeşme Hal, ₺8,412.50', 0.6],
  ['order', 'order_created', 'Order written', 'Levrek, çiftlik 400/600, 30 kg', 1.2], ['count', 'inventory', 'Count saved', 'Kitchen dry store, 63 items by Elif Yıldırım-Karahasanoğlu', 1.4],
  ['delivery', 'delivery', 'Delivery received', 'Urla Şarapçılık, 60 bottles', 2], ['order', 'order_rejected', 'Order turned down', 'Efes Pilsen 50cl fıçı, 8 kegs', 3],
].map(([, type, title, description, ago], i) => ({ id: `a${i}`, type, title, description, timestamp: at(ago), entityId: `x${i}`, entityType: 'order' }))

const calendarEvents = [
  ['Private table, 24 guests (Karşıyaka Tenis Kulübü)', 'meeting', 0, '20:30'], ['Christmas Eve, two sittings', 'reminder', 1, '19:00'], ['Delivery: Doluca Bağcılık ve Şarapçılık', 'delivery', 2, '10:30'],
  ['Full cellar count', 'inventory', 3, '10:00'], ['Staff schedule for New Year’s Eve', 'meeting', 4, '16:00'], ['Delivery: Balıkçı Hasan Usta', 'delivery', 5, '09:30'], ['Yılbaşı menu to the printer', 'reminder', 6, null],
].map(([title, eventType, n, eventTime], i) => ({ id: `c${i}`, restaurantId: HOUSE, title, eventType, eventDate: day(n), allDay: !eventTime, eventTime, source: 'manual', status: 'pending', reminderEnabled: true, reminderDaysBefore: 1, isRecurring: false, createdAt: at(9), updatedAt: at(9) }))

const tick = (id, time, label, href) => ({ id, at: `2026-12-23T${time}:00+03:00`, label, href })
const houseDay = {
  readAt: NOW, house: { id: HOUSE, timezone: 'Europe/Istanbul' },
  hours: { state: 'recorded', windows: [{ startAt: '2026-12-23T17:00:00+03:00', endAt: '2026-12-24T01:00:00+03:00' }] },
  registers: [
    { key: 'deliveryArrived', state: 'answered', readAt: NOW, ms: 120, count: 2, complete: true, ticks: [tick('d1', '10:40', 'Mey|Diageo delivered', '/receiving'), tick('d2', '12:15', 'Çeşme Hal delivered', '/receiving')] },
    { key: 'calendar', state: 'answered', readAt: NOW, ms: 90, count: 2, complete: true, ticks: [tick('k1', '11:00', 'Delivery: Mey|Diageo', '/calendar'), tick('k2', '20:30', 'Private table, 24 guests', '/calendar')] },
    { key: 'reminders', state: 'unreadable', status: 502, sentence: 'The reminders did not answer.' },
  ],
}

const FIGURES = { totalWines: 214, totalBottles: 3182, itemsInBottles: 171, itemsInOtherUnits: 43, totalVolumeMl: 2386500, totalVolumeOz: 80695, lowStockItems: low.length, pendingOrders: pending.length, todayDeliveries: 2, monthBottlesIn: 612, timezone: 'Europe/Istanbul' }
const MONEY = { todayProcurementSpend: 104892.5, weekProcurementSpend: 187340, monthProcurementSpend: 412300 }

/** What `/` reads, for the role the gateway knows: a staff token is answered without money. */
export function home(ask) {
  const { path, method, query, user } = ask, money = user.role === 'owner' || user.role === 'manager'
  if (method !== 'GET') return undefined
  if (path === `/dashboard/stats/${HOUSE}`) return money ? { ...FIGURES, ...MONEY, amounts: 'shown' } : { ...FIGURES, todayProcurementSpend: null, weekProcurementSpend: null, monthProcurementSpend: null, amounts: 'withheld' }
  if (path === `/dashboard/calendar-revenue/${HOUSE}`) {
    const month = Number(query.get('month') ?? 12), year = Number(query.get('year') ?? 2026)
    const held = money ? daily : daily.map((d) => ({ ...d, procurement_spend: null, net_sales: null, checks: null, net_checks: null }))
    return {
      year, month, restaurant_id: HOUSE, timezone: 'Europe/Istanbul', zone_unset: false, today: '2026-12-23', daily: month === 12 && year === 2026 ? held : [],
      monthly_procurement_spend: money ? sum('procurement_spend') : null, monthly_bottles: sum('bottles_sold'), monthly_net_sales: money ? sum('net_sales') : null,
      monthly_checks: money ? sum('checks') : null, monthly_net_checks: money ? sum('net_checks') : null, monthly_days_counted: money ? 22 : null, monthly_days_begun: money ? 23 : null,
      pos_connected: true, sales_withheld: !money, amounts: money ? 'shown' : 'withheld',
    }
  }
  if (path === `/dashboard/activity/${HOUSE}`) return activity
  // The alerts read is broken this afternoon.
  if (path === `/dashboard/alerts/${HOUSE}`) return { __status: 502, body: { message: 'Alerts did not answer' } }
  if (path === '/procurement/orders/pending') return pending
  if (path === '/procurement/order-approval-gate') return { ...gate, callerRole: user.role }
  if (path === '/procurement/orders/history') return { orders: [], total: 0, page: 1, limit: 100, hasMore: false }
  if (path === `/inventory/${HOUSE}/low-stock`) return low
  if (path === '/one-tap-actions') return { actions, total: actions.length, pending: actions.length, completed: 0 }
  if (path === '/calendar/events') return { events: calendarEvents, total: calendarEvents.length, page: 1, limit: 100, hasMore: false }
  if (path === '/house/day') return houseDay
  return undefined
}

export default { route: '/', now: NOW, storage: storageFor('owner'), ready: 'main h1', api: (ask) => home(ask) ?? shell(ask) }
