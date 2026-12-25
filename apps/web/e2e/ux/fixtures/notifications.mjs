import { HOUSE, NOW, at, shell, storageFor } from './dashboard.mjs'

/** The same busy meyhane's notifications: 19 open, drafts waiting, a till that lost checks. */
let n = 0
const row = (type, title, message, status, priority, ago, more = {}) => {
  n += 1
  return {
    id: `n${n}`, userId: 'e2e-test-user-001', restaurantId: HOUSE, type, title, message, status, priority,
    actionUrl: null, actionLabel: null, metadata: {}, timestamp: at(ago), readAt: status === 'read' ? at(Math.max(0, ago - 0.05)) : null, createdAt: at(ago), ...more,
  }
}
const wines = [['Kavaklıdere Ancyra Kalecik Karası 2022', 2, 24], ['Yeni Rakı 70cl', 5, 48], ['Urla Karası Vourla Boğazkere-Nero d’Avola 2021', 0, 12], ['Corvus Rarum 2017', null, 6]]
  .map(([wineName, currentStock, threshold]) => ({ wineName, currentStock, threshold, severity: currentStock === 0 ? 'critical' : 'low' }))
const go = (actionUrl, actionLabel) => ({ actionUrl, actionLabel })

const rows = [
  row('inventory_low_stock', '4 wines dropped below par', 'Just crossed below par: Kavaklıdere Ancyra Kalecik Karası 2022, Yeni Rakı 70cl, Urla Karası Vourla, Corvus Rarum 2017.', 'unread', 'critical', 0.05, { ...go('/inventory?filter=low', 'Open inventory'), metadata: { count: 4, criticalCount: 1, mode: 'instant', wines } }),
  row('inventory_low_stock', '3 wines dropped below par', 'Just crossed below par: Sarafin Sauvignon Blanc 2024, Villa Doluca Beyaz, Chamlija Blush Rosé.', 'unread', 'critical', 0.3, { metadata: { count: 3, criticalCount: 0, mode: 'instant' } }),
  row('order_pending', 'Yeni Rakı 70cl is waiting for your approval', '12 cases from Mey|Diageo İzmir Bayii, ₺96,480. The price is 14% above the last order.', 'unread', 'high', 0.4, { ...go('/orders?status=pending', 'Review the order'), metadata: { orderId: 'a3f1c2d4-0000-4000-8000-000000000002', provider: 'Mey|Diageo İzmir Bayii', quantity: 12 } }),
  row('order_pending', 'Suvla Grand Reserve Karasakız 2019 is waiting for your approval', '24 bottles from Suvla Gelibolu, ₺38,160. It is over the manager ceiling.', 'unread', 'high', 1, { ...go('/orders?status=pending', 'Review the order'), metadata: { orderId: 'a3f1c2d4-0000-4000-8000-000000000003', provider: 'Suvla Gelibolu', quantity: 24 } }),
  row('invoice_received', 'An invoice does not match its delivery', 'Çeşme Hal Sebze Meyve Komisyonculuğu billed 20 kg of deniz börülcesi; 15 kg were counted in.', 'unread', 'high', 0.6, { ...go('/receipts', 'Compare them'), metadata: { provider: 'Çeşme Hal Sebze Meyve Komisyonculuğu' } }),
  row('invoice_received', 'Invoice from Doluca Bağcılık ve Şarapçılık A.Ş. matched', '₺29,520 for 36 bottles of Sarafin Sauvignon Blanc 2024, the same as the order.', 'unread', 'low', 1.3, go('/receipts', 'Open the invoice')),
  row('pos_import_refused', '6 checks from 12 December were not counted', 'The till sent them without a closing time, so that Saturday reads 6 checks short.', 'unread', 'high', 2, go('/connections', 'Open Point of sale')),
  row('mail_grant_absent', 'Vendor mail has stopped coming in', 'The Gmail permission for siparis@meyhanekaya.example was withdrawn on 21 December.', 'unread', 'critical', 2.1, go('/connections', 'Reconnect')),
  row('order_delivered', 'Mey|Diageo delivered 9 of 10 cases', 'One case of Tekirdağ Rakısı Altın Seri was short. Selin Aydoğan signed for the rest.', 'unread', 'medium', 0.2, { ...go('/receiving', 'Open the delivery'), metadata: { provider_name: 'Mey|Diageo İzmir Bayii', quantity: 9 } }),
  row('calendar_reminder', 'Full cellar count on Saturday at 10:00', 'Mehmet Can Özdemir and Elif Yıldırım-Karahasanoğlu are on it.', 'unread', 'medium', 0.5, go('/calendar?date=2026-12-26', 'Open the day')),
  row('calendar_reminder', 'Balıkçı Hasan Usta needs the New Year’s Eve kilo count', 'By Saturday noon, or the levrek is not promised.', 'unread', 'high', 0.9, go('/calendar?date=2026-12-26', 'Open the day')),
  row('price_change', 'Kavaklıdere raised its January list by 11%', '14 of the wines you buy are on it. The new prices start on 4 January.', 'unread', 'medium', 3, go('/vendor-prices', 'See the prices')),
  row('goal_reached', 'Average check passed ₺1,650', 'It is ₺1,662 over the last 30 days.', 'unread', 'low', 1.6, go('/recommendations', 'See the goal')),
  row('report', 'Weekly report ready', 'Week of 14 December: ₺612,400 in sales, 214 bottles sold.', 'unread', 'low', 2.4, go('/reports', 'Open the report')),
  row('menu_due', 'The menu was last read 34 days ago', 'Four prices were changed by hand since then.', 'unread', 'low', 5, go('/menu', 'Read it again')),
  row('system', 'Elif Yıldırım-Karahasanoğlu asked to swap Friday’s shift', 'She offers Mehmet Can Özdemir her Sunday.', 'unread', 'medium', 0.7, go('/team', 'Open the schedule')),
  row('constraint_triggered', 'A vendor’s price is above the ceiling you set', 'Prodom Syrah–Petit Verdot 2020 was quoted at ₺1,240; your ceiling is ₺1,100.', 'unread', 'medium', 4, go('/providers', 'Open the vendor')),
  row('draft_ready', 'A reply to Suvla Gelibolu is drafted', 'They asked whether Friday before noon works for the 24 bottles.', 'unread', 'high', 0.15, { ...go('/communications?draft=1', 'Read the draft'), metadata: { provider_name: 'Suvla Gelibolu' } }),
  row('draft_ready', 'A reply to Doluca Bağcılık ve Şarapçılık A.Ş. is drafted', 'They countered at ₺820 a bottle for 36 bottles of Sarafin.', 'unread', 'high', 1.1, { ...go('/communications?draft=2', 'Read the draft'), metadata: { provider_name: 'Doluca Bağcılık ve Şarapçılık A.Ş.' } }),
  ...[
    ['order_delivered', 'Urla Şarapçılık delivered 60 bottles', 'Counted in full by Selin Aydoğan.'], ['inventory_low_stock', '5 wines dropped below par', 'Four were ordered the same evening.'], ['report', 'Weekly report ready', 'Week of 7 December: ₺588,100 in sales.'],
    ['order_pending', 'Levrek, çiftlik 400/600 was waiting for your approval', '30 kg from Balıkçı Hasan Usta ve Oğulları.'], ['service_closed', 'Saturday closed at ₺128,400', '117 checks, the best Saturday since October.'], ['vendor_reply', 'Urla Şarapçılık answered', 'Friday before noon is fine.'],
    ['invoice_received', 'Invoice from Suvla Gelibolu matched', '₺38,160, the same as the order.'], ['calendar_reminder', 'Wine tasting with Urla Şarapçılık', 'Six wines, the bar team and two waiters.'], ['menu_changed', 'The winter menu is now the current one', 'Changed by Mehmet Can Özdemir.'],
    ['goal_reached', 'Purchasing stayed under ₺420,000 in November', 'It closed at ₺398,250.'], ['system', 'Deniz Korkmaz joined as a waiter', 'Invited by you.'], ['order_delivered', 'Çeşme Hal delivered 8 of 8 lines', 'Nothing was short.'],
  ].map(([type, title, message], i) => row(type, title, message, 'read', 'low', 5.5 + i * 1.3)),
]

const held = {
  restaurant_id: HOUSE,
  held: [['Tekirdağ Rakısı Altın Seri 70cl', 'low', 0.1, 'instant_cooldown'], ['Sevilen 900 Fumé Blanc 2023', 'low', 0.2, 'prefs'], ['Prodom Syrah–Petit Verdot 2020', 'critical', 0.3, 'instant_cooldown']]
    .map(([wine_name, level, ago, reason], i) => ({ inventory_id: `h${i}`, wine_name, level, held_at: at(ago), reason })),
  summary: { count: 3, critical: 1, oldest_held_at: at(0.3) },
  digest: { low_stock_enabled: true, frequency: 'daily', hour: 12, timezone: 'Europe/Istanbul', zone_source: 'house' },
}

const cheaper = (productKey, productName, unitPrice, average, observations, vendorName, ago) => ({
  productKey, sourceClass: 'quoted', productName, currency: 'TRY', latest: { unitPrice, observedAt: at(ago), vendorName, sourceType: 'vendor_email' },
  average: { unitPrice: average, observations }, absoluteBelow: average - unitPrice, fractionBelow: (average - unitPrice) / average,
})
const market = {
  success: true,
  items: [cheaper('p1', 'Doluca Kav Boğazkere-Öküzgözü 2021', 640, 742, 6, 'Doluca Bağcılık ve Şarapçılık A.Ş.', 1), cheaper('p2', 'Sevilen 900 Fumé Blanc 2023', 710, 768, 4, null, 2), cheaper('p3', 'Chamlija Blush Rosé 2025', 455, 480, 5, 'Mey|Diageo İzmir Bayii', 3)],
  publicSiteItems: [], scanned: { observations: 148, products: 37, comparisons: 31 }, byClass: { quoted: 148 }, keyedBy: { identity: 0, wine: 31, signature: 6 },
  groupingNote: '', skipped: { noProductKey: 0, unnormalisable: 0, thinHistory: 6, mixedCurrency: 1, notBelow: 27, unrecognisedClass: 0 },
  averageExcludesLatest: true, minObservations: 3, classesRanked: ['quoted'], window: { days: 30, from: at(30) },
}

export default {
  route: '/notifications', now: NOW, storage: storageFor('owner'), ready: 'main h1',
  api(ask) {
    const { path, method, query } = ask
    if (method !== 'GET') return undefined
    if (path === '/notifications') {
      const from = query.get('dateFrom'), to = query.get('dateTo'), type = query.get('type'), status = query.get('status')
      const data = rows.filter((r) => (!type || r.type === type) && (!status || r.status === status) && (!from || r.createdAt >= from) && (!to || r.createdAt <= to))
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      return { data, total: data.length, page: 1, limit: 100, hasMore: false }
    }
    if (path === `/notifications/low-stock/held/${HOUSE}`) return held
    if (path === '/vendor-intel/below-average') return market
    // The public price list is down; the other registers still answer.
    if (path === '/price-index/me') return { __status: 503, body: { message: 'The price list did not answer' } }
    return shell(ask)
  },
}
