/** /promotions with 24 offers: good, bad, bundled, ungradable, passed over and put away. */
import { shell, storage } from './providers.mjs'
const NOW = '2026-12-25T09:30:00Z'
const day = (d) => new Date(Date.parse(NOW) + d * 86_400_000).toISOString().slice(0, 10)
const VENDORS = [
  ['v1', 'Yılmazlar Alkollü İçecekler Dağıtım ve Pazarlama Ltd. Şti.'], ['v2', 'Kavaklıdere Şarapları Ege Bölge Bayii'], ['v3', 'Suvla Bağcılık ve Şarapçılık'],
  ['v4', 'Kayra Şarapları Bölge Müdürlüğü'], ['v5', 'Anadolu Rakı ve İçecek Toptan'], ['v6', 'Metro Toptancı Market Bornova'], ['v7', 'Efes Pazarlama İzmir Kuzey'],
]
const line = (v, price, date, over = {}) => ({ kind: 'paid', ref: `r-${v[0]}-${price}`, providerId: v[0], providerName: v[1], productKey: null, identityId: null, productName: null, price, unit: 'bottle', currency: 'TRY', date, source: 'receipt_verified', scope: 'house', quantity: 24, note: null, ...over })
/** One bottle: what it was, what it would be, the lowest other vendor, and what that is worth. */
function wine(name, v, was, now, other, otherPrice, amount, over = {}) {
  const delta = otherPrice ? Math.round(((now - otherPrice) / otherPrice) * 1000) / 10 : null
  return {
    wine: name, matchedAs: name, baseline: line(v, was, day(-40)), offered: { price: now, unit: 'bottle', currency: 'TRY', derivation: `the stated discount off ${was} per bottle, this vendor’s last landed price to you` },
    bestElsewhere: otherPrice ? line(other, otherPrice, day(-22)) : null, market: null, reference: null, deltaPct: delta, verdict: delta === null ? 'no_elsewhere' : delta < 0 ? 'beats' : delta > 0 ? 'above' : 'matches',
    worth: amount === null ? null : { amount, currency: 'TRY', quantity: 96, invoiceLines: 11, windowDays: 540, comparisonDate: day(-22), comparisonAgeDays: 22, maxAgeDays: 180 },
    worthWithheld: null, skipped: [{ ref: 's1', reason: 'A 1.5 l bottle was left out: a different size is not the same price.' }], ...over,
  }
}
let n = 0
function offer(vi, name, wines, over = {}) {
  n += 1
  const [provider_id, provider_name] = VENDORS[vi]
  const status = over.status ?? 'graded'
  const { status: _s, scope: s, low, cats, ...rest } = over
  const names = wines.map((w) => w.wine)
  const scope = s ?? (n % 3 === 0 ? 'stock' : n % 5 === 0 ? 'other' : 'menu')
  return {
    id: `offer-${n}`, provider_id, provider_name, name, promo_type: 'seasonal', description: null, conditions: n % 4 === 0 ? { code: `YILBASI${n}` } : { min_qty: 6 }, discount_value: { percent: 10 + (n % 6) * 2 },
    applicable_wines: names, start_date: day(-10), end_date: day(3 + ((n * 5) % 40)), confidence: 0.84, created_at: NOW, dismissed_at: null, dismissed_by: null, state: 'open',
    grade: { status, qualification: null, wines, tally: { beats: 0, matches: 0, above: 0, ungraded: 0 }, vendor: { lastPurchaseDate: day(-40), paidLines: 11 } }, bundle: null,
    scope: { scope, wines: Math.max(1, wines.length), winesOnMenu: scope === 'menu' ? 1 : 0, menuMatches: scope === 'menu' ? [{ wine: names[0] ?? name, menuLineId: `ml-${n}`, menuLine: `${names[0] ?? name} (şişe)` }] : [], categories: cats ?? ['wine'], runningLow: low ? [{ wine: names[0], stockLive: 2, thresholdMin: 12, countedAt: '2026-12-22T21:00:00Z' }] : [] },
    ...rest,
  }
}
const W = VENDORS
const one = (vi, title, name, was, now, oi, op, amt, over) => offer(vi, title, [wine(name, W[vi], was, now, W[oi], op, amt, over?.wine)], over && { ...over, wine: undefined })
const offers = [
  one(0, 'Yılbaşı kırmızı kampanyası, 12 şişe ve üzeri', 'Urla Vourla 2021', 1120, 952, 5, 1049.9, 9398, { low: true }),
  one(1, 'Prestige serisi yıl sonu indirimi', 'Kavaklıdere Prestige Öküzgözü 2020', 861, 706, 0, 742, 3456),
  one(4, 'Rakı koli kampanyası', 'Yeni Rakı 70 cl', 1130, 1005, 0, 1042, 3552, { cats: ['spirits'] }),
  one(2, 'Bozcaada beyazları', 'Suvla Sur Bozcaada Çavuş 2023', 569, 484, 5, 512, 2688, { low: true }),
  one(3, 'Buzbağ depo eritme', 'Kayra Buzbağ Klasik 2022', 344, 296, 5, 311, 1440),
  one(0, 'Kalecik Karası haftası', 'Vinkara Kalecik Karası 2021', 702, 640, 1, 655, 1210),
  one(5, 'Metro kasa fiyatı', 'Sevilen Isabey Narince 2022', 415, 388, 0, 402, 980),
  one(6, 'Fıçı bira kış anlaşması', 'Efes Pilsen 50 l fıçı', 4900, 4650, 5, 4790, 840, { cats: ['beer'] }),
  one(1, 'Selection serisi', 'Kavaklıdere Selection Boğazkere 2019', 1240, 1130, 0, 1090, -1120),
  one(3, 'Vintage ikinci şişe yarı fiyat', 'Kayra Vintage Öküzgözü 2020', 1460, 1390, 0, 1310, -2300),
  one(2, 'Kabatepe roze ön satış', 'Suvla Kabatepe Roze 2025', 505, 454, 5, null, null),
  one(5, 'Köpüklü sezonu', 'Vinkara Yaşasın Köpüklü', 1142, 1040, 0, 1088, null, { wine: { worthWithheld: 'the comparison price is 214 days old; a price older than 180 days cannot carry a figure' } }),
  one(4, 'Tekirdağ Altın Seri', 'Tekirdağ Rakısı Altın Seri 70 cl', 1405, 1320, 0, 1330, 460, { cats: ['spirits'], end_date: null, state: 'undated' }),
  one(0, 'Likör ve vermut', 'Martini Rosso 1 l', 890, 800, 5, 815, 190, { cats: ['spirits'] }),
  one(6, 'Şişe bira 24’lü', 'Bomonti Filtresiz 50 cl', 62, 57, 5, 59.5, 620, { cats: ['beer'] }),
  offer(1, 'Meyhane kasası: 3 kırmızı, 2 beyaz, 1 roze', [
    wine('Kavaklıdere Yakut 2022', W[1], 420, 360, W[0], 381, 1900), wine('Kavaklıdere Çankaya 2023', W[1], 398, 342, W[0], 360, 1100), wine('Kavaklıdere Lal 2023', W[1], 405, 350, W[5], 372, 900),
    wine('Kavaklıdere Ancyra Narince 2022', W[1], 610, 540, W[0], 566, 800), wine('Kavaklıdere Ancyra Kalecik Karası 2021', W[1], 640, 570, W[0], 590, 500), wine('Kavaklıdere Egeo Syrah 2021', W[1], 780, 700, W[0], 722, 400),
  ], { promo_type: 'bundle', bundle: { amount: 5600, currency: 'TRY', linesCounted: 6 }, scope: 'menu' }),
  offer(3, 'Yılbaşı masası paketi', [wine('Kayra Leona Blush 2023', W[3], 380, 330, W[0], 349, 700), wine('Kayra Cameo Köpüklü', W[3], 890, 800, W[0], null, null)], { promo_type: 'bundle', scope: 'stock' }),
  offer(5, 'Ücretsiz teslimat, 15.000 ₺ üzeri', [], { status: 'not_a_price', discount_value: { free_shipping: true }, conditions: { min_amount: 15000 }, scope: 'menu', cats: ['not_classified'] }),
  offer(2, 'Tadım günü daveti ve özel fiyatlar', [], { status: 'no_wines', discount_value: {}, scope: 'menu', cats: ['not_classified'] }),
  offer(6, 'Kış kampanyası: bütün ürünlerde sürpriz', [], { status: 'no_wines', discount_value: { percent: 15 }, scope: 'other', cats: ['not_classified'] }),
  offer(0, 'Meşe fıçı hediyeli kampanya', [], { status: 'not_a_price', discount_value: {}, scope: 'stock', cats: ['not_classified'] }),
  one(3, 'Ekim kampanyası', 'Kayra Allure 2022', 350, 330, 0, 325, null, { state: 'dismissed', dismissed_at: '2026-12-02T10:00:00Z' }),
  one(4, 'Votka kampanyası', 'Istanblue 70 cl', 720, 700, 0, 690, null, { state: 'dismissed', dismissed_at: '2026-11-20T10:00:00Z', cats: ['spirits'] }),
]

function api({ path, method, user }) {
  if (method !== 'GET') return undefined
  const own = shell({ path, user })
  if (own) return own
  if (path !== '/promotions') return undefined
  return {
    read_at: '2026-12-25T09:28:00Z', offers,
    ledger: { window_days: 540, since: day(-540), paid_lines: 1418, house_sightings: 212, market_sightings: 389, skipped_sightings: 37, caps: { paid_lines: { cap: 5000, reached: false }, sightings: { cap: 500, reached: true } } },
    house: { menus: [{ menu_id: 'm1', name: 'Kış menüsü', read_at: '2026-12-01T00:00:00Z' }], coverage: { lines: 96, drinkLines: 74, linked: 58, notLinked: 16, otherLines: 22 }, shelf: { rows: 140, active: 121, counted: 64 } },
  }
}

export default { route: '/promotions', now: NOW, api, storage, ready: 'text=Urla Vourla 2021' }
