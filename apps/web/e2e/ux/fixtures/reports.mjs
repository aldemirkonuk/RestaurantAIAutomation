/** A 90-cover meyhane on a Thursday night: a year of till, two broken reads, costs known for most of the cellar. */
export const NOW = '2026-10-22T21:40:00+03:00'
const TODAY = Date.parse('2026-10-22T00:00:00Z')
const day = (back) => new Date(TODAY - back * 86400000).toISOString().slice(0, 10)
/** Repeatable noise: the same house on every run. */
const noise = (n) => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x) }
const WEEK = [0.82, 0, 0.7, 0.78, 0.94, 1.46, 1.62]

const TILL = Array.from({ length: 730 }, (_, back) => {
  const wd = new Date(TODAY - back * 86400000).getUTCDay()
  if (WEEK[wd] === 0) return null
  const season = 1 + 0.18 * Math.cos(((back - 60) / 365) * 2 * Math.PI)
  const drift = back < 30 ? 1.09 : back > 365 ? 0.74 : 1
  const checks = Math.round(41 * WEEK[wd] * season * drift * (0.88 + noise(back + 1) * 0.24))
  const pricedChecks = back % 47 === 9 ? checks - 1 : checks
  return { date: day(back), back, checks, pricedChecks, revenue: Math.round(pricedChecks * (1840 + noise(back + 400) * 420) * 100) / 100 }
}).filter(Boolean)

const sum = (rows, k) => Math.round(rows.reduce((a, r) => a + r[k], 0) * 100) / 100
const strip = ({ back: _b, ...r }) => r
const windowOf = (from, days) => TILL.filter((r) => r.back >= from && r.back < from + days).reverse()

function posRevenue(house, query) {
  const days = Number(query.days ?? 30)
  const rows = windowOf(0, days)
  const base = {
    restaurantId: house, posConnected: true, salesWithheld: false, zoneUnset: false, timezone: 'Europe/Istanbul',
    from: day(days - 1), to: day(0), days, firstCheckDay: day(728),
    revenue: sum(rows, 'revenue'), checkCount: sum(rows, 'checks'), pricedCheckCount: sum(rows, 'pricedChecks'),
    dailySeries: rows.map(strip),
    hourGrid: [2, 3, 4, 5, 6, 0].flatMap((weekday) => [18, 19, 20, 21, 22, 23].map((hour) => {
      const checks = Math.max(1, Math.round(WEEK[weekday] * [6, 14, 19, 16, 9, 4][hour - 18]))
      return { weekday, hour, checks, pricedChecks: checks, revenue: checks * 1980 }
    })),
    tradingDays: [4, 0, 4, 4, 5, 5, 4],
    sizes: {
      bands: [[0, 50000, 61], [50000, 100000, 148], [100000, 200000, 402], [200000, 400000, 371], [400000, 800000, 118], [800000, null, 21]].map(([fromCents, toCents, checks]) => ({ fromCents, toCents, checks, revenueCents: checks * (toCents ? (fromCents + toCents) / 2 : 1040000) })),
      zero: { checks: 7 }, refunds: { checks: 3, revenueCents: -412000 }, paidChecks: 1121, medianCents: 184000, p90Cents: 465000,
    },
  }
  if (query.compare !== 'year') return base
  const was = windowOf(365, days)
  return { ...base, prior: { from: day(364 + days), to: day(365), revenue: sum(was, 'revenue'), checkCount: sum(was, 'checks'), pricedCheckCount: sum(was, 'pricedChecks'), dailySeries: was.map(strip) } }
}

const WINES = ['Kavaklıdere Öküzgözü Boğazkere Büyük Rezerv 2019', 'Corvus Karga Kara 2020', 'Urla Nero d’Avola & Urla Karası 2018', 'Sevilen Isabey Sauvignon Blanc 2023', 'Doluca Sarafin Fumé Blanc 2022', 'Pamukkale Anfora Trio 2021', 'Chamlija Papaskarası 2019', 'Suvla Reserve Petit Verdot Karasakız 2018', 'Vinkara Mahzen Kalecik Karası 2017', 'Kayra Vintage Şiraz 2019', 'Paşaeli Yapıncak 2023', 'Likya Kızılbel Acıkara 2020', 'Arcadia Gri 2023', 'Barbare Ambiance 2021', 'Prodom Narince 2022', 'Umurbey Merlot 2020', 'Büyülübağ Shiraz Reserve 2018', 'Selendi Sarnıç Moralı 2017', 'Yedi Bilgeler Khilon 2021', 'Turasan Seneler Öküzgözü 2019', 'Gülor Cabernet Sauvignon 2020', 'Porta Caeli Pacem 2018']
const items = WINES.map((name, i) => {
  const priced = i % 9 !== 7
  const velocityPerDay = Math.round((0.12 + noise(i + 7) * 1.9) * 100) / 100
  const marginPerBottle = priced ? Math.round(240 + noise(i + 70) * 980) : null
  const quadrant = !priced ? null : velocityPerDay > 1 ? (marginPerBottle > 700 ? 'star' : 'plowhorse') : marginPerBottle > 700 ? 'puzzle' : 'dog'
  return { id: `w${i}`, name, velocityPerDay, marginPerBottle, marginPct: priced ? Math.round((0.38 + noise(i + 30) * 0.32) * 100) / 100 : null, quadrant, action: quadrant === 'puzzle' ? 'Pour it by the glass for a fortnight' : quadrant === 'dog' ? 'Do not reorder' : null }
})
const count = (q) => items.filter((i) => i.quadrant === q).length

const metric = (key, label, unit) => ({ key, label, unit })
const METRICS = [metric('wine_revenue', 'Wine revenue', 'currency'), metric('bottles_sold', 'Bottles sold', 'units'), metric('purchase_spend', 'Purchasing spend', 'currency'), metric('checks', 'Checks served', 'count'), metric('avg_check', 'Average check', 'currency'), metric('wine_attach_rate', 'Wine attach rate', 'percent'), metric('days_of_inventory', 'Days of stock', 'days')]
const goal = (id, name, key, unit, current, target, extra = {}) => ({
  goal: { id, name, metric_key: key, direction: extra.direction ?? 'at_least', deadline: extra.deadline ?? null, period: extra.period ?? 'monthly', baseline_value: extra.baseline ?? null },
  metricLabel: METRICS.find((m) => m.key === key).label, unit, current, target,
  progressPct: current == null ? null : Math.round((current / target) * 100) / 100,
  expectedByNow: extra.expected ?? null, onTrack: extra.onTrack ?? null, daysLeft: extra.daysLeft ?? null,
  paceUnread: null, projectedAtDeadline: extra.projected ?? null, projectionHitsTarget: extra.hits ?? null,
  ...(extra.unreadable ? { unreadable: true, reason: 'the order history did not answer in time' } : {}),
})
const GOALS = [
  goal('g1', 'Şarap cirosunu bayrama kadar artır', 'wine_revenue', 'currency', 812400, 1250000, { deadline: '2026-11-15', expected: 760000, onTrack: true, daysLeft: 24, projected: 1284000, hits: true, baseline: 690000 }),
  goal('g2', 'Masa başına şarap oranı', 'wine_attach_rate', 'percent', 0.41, 0.55, { deadline: '2026-10-31', expected: 0.51, onTrack: false, daysLeft: 9, projected: 0.43, hits: false, baseline: 0.38 }),
  goal('g3', 'Hold purchasing spend under the October line we agreed with Selin', 'purchase_spend', 'currency', 418900, 520000, { direction: 'at_most', deadline: '2026-10-31', expected: 369000, onTrack: false, daysLeft: 9, projected: 590000, hits: false, baseline: 486000 }),
  goal('g4', 'Average check on weeknights', 'avg_check', 'currency', 2010, 2200, { baseline: 1870 }),
  goal('g5', 'Days of stock below 45', 'days_of_inventory', 'days', null, 45, { direction: 'at_most', unreadable: true }),
]

const cashflow = {
  zoneUnset: false, timezone: 'Europe/Istanbul',
  basis: { outflow: 'orders the suppliers delivered, each filed on the house’s day in Europe/Istanbul it was delivered (money coming in needs the till connected)', uncosted: '2 delivered orders in the last 30 days carry no total and are left out' },
  spendLast30d: 486200.5, spendPrev30d: 431750, paceDeltaPct: 0.1261, projectedNext4Weeks: [112400, 118900, 109300, 121700],
  committedOpenOrders: 94310, openOrderCount: 6, uncostedOrders: { last30d: 2, prev30d: 0, window180d: 5, open: 1 },
  unread: { spendLast30d: null, spendPrev30d: null, projectedNext4Weeks: null, committedOpenOrders: null },
}
const seasonality = {
  zoneUnset: false, timezone: 'Europe/Istanbul',
  weekdayProfile: [['Monday', 0, null, 0], ['Tuesday', 14.2, 3.9, 12], ['Wednesday', 15.8, 4.1, 13], ['Thursday', 19.4, 4.8, 13], ['Friday', 33.1, 6.2, 13], ['Saturday', 38.6, 7.4, 13], ['Sunday', 17.3, 5, 12]].map(([d, mean, stdev, n]) => ({ day: d, mean, stdev, n })).filter((d) => d.n > 0),
  bestDay: 'Saturday', worstDay: 'Tuesday', tie: false, uncountedOnly: false, trendPerDayPct: 0.0018,
  basis: { weekday: 'mean bottles per weekday over the last 90 complete house days in Europe/Istanbul, from the house’s record of bottles poured and sold', extremes: 'Saturday is the busiest and Tuesday the quietest of the six weekdays with a reading', units: '1,842 lines counted, 41 glasses converted by the house’s pour size' },
}

const SENTENCES = [
  ['sales', 'Friday and Saturday brought 47% of the last 30 days’ takings, against 41% in the 30 days before.', null],
  ['purchasing', 'Ege Bağ Şarapçılık ve Gıda Dağıtım raised Öküzgözü by 11% since the last delivery, and no menu price has moved.', 'Ege Bağ Şarapçılık'],
  ['inventory', 'Sevilen Isabey Sauvignon Blanc 2023 has 9 bottles left and sells about 2 a night.', 'Sevilen Isabey'],
  ['tables', 'The six terrace tables turned 1.9 times a night, against 1.3 indoors.', 'Teras'],
  ['staff', 'Checks served by Ayşe Yıldırımoğlu carry wine 58% of the time; the house carries it 41%.', 'Ayşe Yıldırımoğlu'],
  ['risk', 'Four wines have not moved for 90 days and hold ₺38,400 of the cellar.', null],
  ['forecast', 'Next week reads about 6% busier than this one, on a model that has missed by 14% on average.', null],
  ['sales', 'Average check rose from ₺1,948 to ₺2,012.', null],
  ['goals', '“Masa başına şarap oranı” is 10 points behind the pace it needs.', 'Masa başına şarap oranı'],
  ['efficiency', 'Tuesday opens six tables for about 21 checks.', 'Tuesday'],
  ['basket', 'Tables that order levrek order a white 3 times in 5.', 'Levrek'],
  ['purchasing', 'Three deliveries in October arrived on a Saturday after 17:00.', null],
  ['tables', 'Masa 14 has not been seated in 19 days.', 'Masa 14'],
  ['inventory', 'Papaskarası is counted 3 bottles below what the till and the deliveries say.', 'Chamlija Papaskarası'],
]

const TABLES = Array.from({ length: 22 }, (_, i) => {
  const seats = [2, 4, 4, 6, 8][i % 5]; const checks = i === 13 ? 0 : Math.round(38 + noise(i + 210) * 90)
  const avgCheck = checks ? Math.round(900 + seats * 310 + noise(i + 5) * 400) : null
  return { tableId: `t${i + 1}`, label: `Masa ${i + 1}`, zone: i < 6 ? 'Teras' : i < 16 ? 'Salon' : 'Bahçe', seats, checks, revenue: checks ? avgCheck * checks : 0, unpricedChecks: i === 4 ? 2 : 0, covers: checks * Math.max(2, seats - 1), avgCheck, revenuePerSeat: checks ? Math.round((avgCheck * checks) / seats) : 0, seatUtilization: checks ? Math.round((0.35 + noise(i) * 0.5) * 100) / 100 : null, wineAttachRate: checks ? Math.round((0.2 + noise(i + 90) * 0.45) * 100) / 100 : null }
})
const WAITERS = ['Ayşe Yıldırımoğlu', 'Mehmet Can Karaosmanoğlu', 'Selin Aydın', 'Emre Şahin', 'Zeynep Kılıçdaroğulları', 'Burak Öztürk', 'Elif Demirtaş', 'Okan Çelik'].map((name, i) => ({ name, checks: 402 - i * 39, revenue: (402 - i * 39) * (2140 - i * 47), unpricedChecks: i === 2 ? 3 : 0, avgCheck: 2140 - i * 47, wineAttachRate: Math.round((0.58 - i * 0.05) * 100) / 100, tipPct: i === 5 ? null : Math.round((0.11 - i * 0.006) * 1000) / 1000, revenuePerCover: 720 - i * 22 }))

const exp = (id, cutting, title, windowLabel, status, extra = {}) => ({ id, cutting, title, windowLabel, windowDays: null, status, failureReason: null, withheldCount: status === 'ready' ? 0 : null, csvBytes: status === 'ready' ? 3480 : null, htmlBytes: status === 'ready' ? 11920 : null, attempts: 1, requestedAt: '2026-10-20T09:12:00Z', startedAt: '2026-10-20T09:12:01Z', finishedAt: status === 'queued' ? null : '2026-10-20T09:12:04Z', ...extra })
const EXPORTS = [
  exp('e1', 'till', 'Through the till', 'the last 30 days', 'ready', { windowDays: 30 }),
  exp('e2', 'ledger', 'Figures of record', '365 days of the till; the cellar as it stands', 'ready', { withheldCount: 4 }),
  exp('e3', 'ahead', 'The next fortnight', '14 days ahead', 'failed', { failureReason: 'The forecast did not answer in time, so nothing was written.', attempts: 2 }),
  exp('e4', 'quadrants', 'Margin against movement', 'the list as it stands', 'ready', { withheldCount: 3 }),
  exp('e5', 'pacing', 'Spend pacing', 'the last 30 days', 'ready'),
]

const SHEET = ['till', 'reading', 'pacing', 'week', 'goals', 'bench', 'ahead', 'quadrants', 'ledger', 'seats', 'service', 'restock', 'writing']

export function api({ path, method, query, house, user }) {
  if (method !== 'GET') return undefined
  const q = query instanceof URLSearchParams ? Object.fromEntries(query) : (query ?? {})
  switch (path.replace(house, ':h')) {
    case '/analytics/pos-revenue/:h': return posRevenue(house, q)
    case '/analytics/insights/:h': return { restaurantId: house, insights: SENTENCES.map(([category, sentence, entity_label], i) => ({ candidate_key: `c${i}`, entity_key: entity_label ? `e${i}` : null, category, sentence, entity_label, score: 98 - i * 4, computed_at: '2026-10-22T03:10:00Z' })), withheldForRole: null, generatedAt: '2026-10-22T03:10:00Z' }
    case '/analytics/cashflow/:h': return cashflow
    case '/analytics/seasonality/:h': return seasonality
    case '/analytics/forecast/:h': return { __status: 503, body: { message: 'The forecast did not answer in time.' } }
    case '/analytics/menu-engineering/:h': return {
      basis: { velocity: 'bottles/day over 90d', margin: 'menu price less unit cost', costDerived: 'a wine with no recorded cost is counted as not placed', unitsDerived: null },
      costCoverage: { total: 22, priced: 20, unpriced: 2, complete: false }, medians: { velocityPerDay: 0.94, marginPerBottle: 702 },
      counts: { star: count('star'), plowhorse: count('plowhorse'), puzzle: count('puzzle'), dog: count('dog'), unclassified: count(null) }, items,
    }
    case '/analytics/financial/:h': return {
      basis: { cogs: 'cost of what the till sold (365d); cost known for 208 of 231 items sold', revenue: 'net till sales of stocked items (365d)', inventoryValue: 'on-hand quantity × unit cost', deliveredPurchases: 'delivered orders over the last 365 days', deadStock: 'bottles on hand with nothing poured or sold in 90 days', costDerived: 'left blank unless every item sold carries a cost' },
      costCoverage: { total: 231, priced: 208, unpriced: 23, complete: false }, cogsCoverage: { itemsMoved: 231, itemsCosted: 208, bottlesUncosted: 96 },
      salesWithheld: false, inventoryValue: 1284600, tillStock: { value: 1192300, goodsOnHand: 231, goodsOnTill: 214, uncostedOnTill: 0, idleOnTill: 4, idleOnTillValue: 38400, goodsOffTill: 17, offTillValue: 92300 },
      cogs: null, cogsSettledAfterSale: null, settledOnEarlierSales: null, costOfCostedItems: { amount: 5218400, items: 208, of: 231 }, revenue: 14980250,
      grossMarginDollars: null, grossMargin: null, cogsRatio: null, inventoryTurnover: null, daysInventoryOutstanding: null, gmroi: null, deliveredPurchases: 5641800, deadStockCapital: 38400,
    }
    case '/analytics/goals/:h': return GOALS.map((g) => ({ ...g.goal, status: 'active', unit: g.unit, current_value: g.current, target_value: g.target, current_unread: g.reason ?? null }))
    case '/analytics/goals/:h/progress': return { status: 'active', goals: GOALS, total: GOALS.length, computed: 4, truncated: false, supportedMetrics: METRICS, basis: { current: 'each goal is read again from the same query its register uses, from the day it was set', peers: 'no other restaurant’s books are in this comparison' } }
    case '/analytics/table-performance/:h': return { sinceDays: 90, checksInWindow: 2214, latestCheckAt: '2026-10-22T18:31:00Z', dataStatus: 'live', checksWithoutTable: 38, checksAtHiddenTables: 0, hiddenTables: 0, hiddenTablesInHouse: 1, tables: TABLES }
    case '/analytics/waiters/:h': return { sinceDays: 90, checksInWindow: 2214, latestCheckAt: '2026-10-22T18:31:00Z', dataStatus: 'live', adjusted: { method: 'least squares on server and table, 90 days', r2: 0.31 }, waiters: WAITERS }
    case '/analytics/inventory-science/:h': return {
      params: { serviceLevel: 0.95, leadTimeDays: 5, demandWindowDays: 90 }, basis: { demand: 'bottles/day over 90d', reorderScience: 'reorder point = lead time demand + safety stock', costDerived: null }, skuCount: 231, reorderCount: 9,
      reorderList: WINES.slice(0, 9).map((name, i) => ({ id: `w${i}`, name, onHand: 9 - i, daysOfCover: i === 8 ? null : Math.round((1.2 + i * 0.9) * 10) / 10, reorderPoint: 14 - i, safetyStock: 5, stockoutProbability: i === 8 ? null : Math.round((0.86 - i * 0.07) * 100) / 100 })),
    }
    case '/reports/exports': return { exports: EXPORTS, total: EXPORTS.length }
    case `/users/${user.userId}/preferences`: return { reportsSheet: { v: 4, blocks: [...SHEET.map((i) => ({ i, on: true })), ...['hours', 'sizes'].map((i) => ({ i, on: false }))] } }
    default: return undefined
  }
}

export default { route: '/reports', now: NOW, api }
