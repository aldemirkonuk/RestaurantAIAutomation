/** /vendors with a busy Izmir meyhane's book: 28 vendors, some late, some never read. */
const NOW = '2026-12-25T09:30:00Z'

// The app takes a house from the token only when its id is a real UUID; the
// measurer's default id is not one, and without a house these pages read nothing.
const HOUSE = '11111111-1111-4111-8111-111111111111'
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64')
export const storage = {
  accessToken: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'e2e-test-user-001', email: 'dev@wineops.test', role: 'owner', restaurantId: HOUSE, app_metadata: { roles: [] }, exp: 9999999999 })}.sig`,
  activeRestaurantId: HOUSE,
}
/** The shell's reads, for that house. */
export function shell({ path, user }) {
  if (path === '/auth/me') return { user: { ...user, restaurantId: HOUSE } }
  if (path === '/auth/me/role') return { role: user.role }
  if (path === '/organizations/branches') return [{ id: HOUSE, name: 'Meyhane Kaya', city: 'Izmir', country: 'TR', currency: 'TRY', role: user.role, is_active: true, isActive: true }]
  if (path === '/settings/currency') return { restaurantId: HOUSE, code: 'TRY', country: 'TR', readable: true, reason: null, statedAt: '2026-09-01T09:00:00Z' }
  if (path === '/notifications/unread/count') return { count: 0 }
  if (path === '/house/counter') return { readAt: NOW, house: { id: HOUSE, currency: { state: 'recorded', code: 'TRY' } }, role: user.role, registers: [] }
  if (path === '/settings/data-terms') return { readable: false }
  if (path === '/mail/summary') return { waitingPeople: 3, inToday: 11, zone: { zone: 'Europe/Istanbul' } }
  if (path === '/procurement/documents') return { items: [], hasMore: false }
  return undefined
}

const ago = (d) => new Date(Date.parse(NOW) - d * 86_400_000).toISOString()

// name, type, open orders, lead days, last contact (days ago), menu wines, landed, on time, overdue [confirmed, unconfirmed], agreed lines [at, of], open claims
const V = [
  ['Yılmazlar Alkollü İçecekler Dağıtım ve Pazarlama Ltd. Şti.', 'Distributor', 4, 2, 1, 14, 22, 17, [2, 1], [61, 68], 2],
  ['Ege Balıkçılık ve Su Ürünleri Kooperatifi', 'Wholesaler', 3, 1, 0, 0, 61, 58, [0, 0], [118, 121], 0],
  ['Urla Şarapçılık A.Ş.', 'Winery Direct', 2, 4, 3, 9, 14, 13, [0, 1], [33, 33], 0],
  ['Kavaklıdere Şarapları Ege Bölge Bayii', 'Distributor', 2, 3, 6, 11, 18, 12, [1, 0], [40, 47], 1],
  ['Tire Süt Kooperatifi', 'Wholesaler', 2, 1, 2, 0, 34, 34, [0, 0], [77, 77], 0],
  ['Suvla Bağcılık ve Şarapçılık', 'Winery Direct', 1, 5, 9, 7, 9, 8, [0, 0], [21, 22], 0],
  ['Özkan Kardeşler Et ve Et Mamulleri San. Tic.', 'Wholesaler', 1, 1, 1, 0, 40, 31, [0, 2], [80, 92], 3],
  ['Kalecik Karası Üreticileri Birliği', undefined, 1, null, 21, 3, 3, 3, [0, 0], [4, 4], 0],
  ['Anadolu Rakı ve İçecek Toptan', 'Distributor', 1, 2, 4, 6, 12, 12, [0, 0], [30, 30], 0],
  ['Sevilen Grubu Şarapçılık', 'Winery Direct', 0, 6, 34, 8, 7, 6, [0, 0], [12, 13], 0],
  ['Alaçatı Ot ve Yeşillik Pazarı', undefined, 0, 1, 1, 0, 28, 27, [0, 0], [0, 0], 0],
  ['Bornova Ambalaj Sanayi', 'Wholesaler', 0, 4, 60, 0, 5, 5, [0, 0], [9, 9], 0],
  ['Chamlija Bağları', 'Winery Direct', 0, 7, 48, 4, 2, 2, [0, 0], [2, 2], 0],
  ['Datça Zeytinyağı Üretim Çiftliği', 'Producer', 0, 5, 75, 0, 4, 4, [0, 0], [4, 4], 0],
  ['Diren Şarapları Tokat', 'Winery Direct', 0, 8, 90, 3, 1, 1, [0, 0], [1, 1], 0],
  ['Efes Pazarlama İzmir Kuzey', 'Distributor', 0, 2, 8, 2, 16, 15, [0, 0], [38, 38], 0],
  ['Gürbüz Buz ve Soğuk Zincir', undefined, 0, 1, 12, 0, 20, 20, [0, 0], [0, 0], 0],
  ['Isparta Gül Kahve Kavurma', 'Other', 0, 3, 40, 0, 3, 3, [0, 0], [3, 3], 0],
  ['Kayra Şarapları Bölge Müdürlüğü', 'Distributor', 0, 4, 15, 10, 8, 5, [0, 0], [17, 24], 1],
  ['Kemeraltı Baharatçılar Çarşısı No. 14', undefined, 0, null, null, 0, 0, 0, [0, 0], [0, 0], 0],
  ['Likya Şarapları Elmalı', 'Winery Direct', 0, 9, 110, 2, 0, 0, [0, 0], [0, 0], 0],
  ['Menemen Çömlekçilik', 'Other', 0, null, null, 0, 0, 0, [0, 0], [0, 0], 0],
  ['Metro Toptancı Market Bornova', 'Wholesaler', 0, 0, 5, 1, 25, 25, [0, 0], [140, 144], 0],
  ['Paşaeli Şarapçılık', 'Winery Direct', 0, 6, 55, 5, 5, 4, [0, 0], [11, 11], 0],
  ['Seferihisar Mandalina Üreticileri', undefined, 0, 2, 30, 0, 4, 4, [0, 0], [0, 0], 0],
  ['Tekirdağ Rakı Bölge Bayii Öztürk Gıda', 'Distributor', 0, 3, 19, 4, 6, 6, [0, 0], [14, 14], 0],
  ['Vinkara Şarapları Kalecik', 'Winery Direct', 0, 7, 44, 6, 0, 0, [0, 0], [0, 0], 0],
  ['Yedi Bilgeler Selçuk', 'Winery Direct', 0, 5, 66, 3, 2, 1, [0, 0], [3, 3], 0],
]
const id = (i) => `prov-${String(i + 1).padStart(2, '0')}`

const providers = V.map(([name, type, , lead, last], i) => ({
  id: id(i), name, primaryBusinessType: type, winePortfolio: '', phone: `+90 232 4${10 + i} 22 ${10 + i}`, email: i % 7 === 5 ? '' : `siparis@vendor${i + 1}.example`,
  physicalAddress: 'İzmir', website: '', restaurantId: '00000000-0000-0000-0000-000000000001', catalogueVendorId: i === 3 ? 'cat-3' : null,
  leadTimeDays: lead ?? undefined, lastContactDate: last === null ? undefined : ago(last), regionsCovered: ['İzmir', 'Aydın'],
}))

const tally = (hits, sample, over = {}) => sample >= 5
  ? { outcome: 'answered', sample, hits, value: hits / sample, percent: `%${Math.round((hits / sample) * 100)}`, money: null, ...over }
  : { outcome: 'too_few', sample, hits, value: null, percent: null, money: null, ...over }
const m = (key, label, noun, hits, sample, days, over = {}) => {
  const t = tally(hits, sample)
  return {
    key, label, ...t, minimum: 5, minimumNoun: noun, excluded: [], open: 0, rows: sample, reason: null,
    sentence: t.outcome === 'answered' ? `${t.percent} ${label.toLowerCase()} — ${hits} of ${sample}.` : `${sample} ${noun} in ${days} days — too few to score; 5 are needed.`,
    prior: tally(Math.max(0, hits - 2), Math.max(0, sample - 1)), priorSentence: sample > 5 ? `prior ${days} d · %${Math.round((Math.max(0, hits - 2) / (sample - 1)) * 100)} · ${hits - 2} of ${sample - 1}` : `prior ${days} d · nothing to compare with`, listed: null, ...over,
  }
}
const house = { zone: 'Europe/Istanbul', zoneSource: 'house', locale: 'tr-TR', localeSource: 'country', deadline: 'A delivery is on time when it lands before midnight at the end of its expected day in Europe/Istanbul, this house’s time zone.' }
const alerting = { built: false, sentence: 'No alert is sent from these figures. A labelled set and a shadow run come first, and neither is built yet.' }
const windowOf = (days) => ({ days, from: ago(days), to: NOW, priorFrom: ago(days * 2) })
function card(i, days) {
  const [name, , , , , , landed, ok, [late, unsure], [at, of], claims] = V[i]
  const unread = i === 11
  const noPrice = { outcome: 'could_not_read', sample: 0, hits: null, value: null, percent: null }
  const onTime = m('onTime', 'On time', 'orders that landed or fell due', ok, landed, days, { open: late + unsure, overdue: { confirmed: late, unconfirmed: unsure, incomplete: 0 } })
  return {
    providerId: id(i), providerName: name, window: windowOf(days), house, quiet: landed === 0, alerting,
    measures: [
      onTime,
      m('linesAsOrdered', 'Lines as ordered', 'lines with a door verdict', Math.max(0, landed * 3 - claims * 2), landed * 3, days),
      m('priceAsAgreed', 'Price as agreed', 'compared invoice lines', at, of, days, unread ? { ...noPrice, rows: 0, reason: '502 upstream', sentence: 'The verified invoices did not answer (502 upstream). This line is unknown, not zero.', prior: { ...noPrice, money: null }, priorSentence: `prior ${days} d · could not be read` } : {}),
      m('replyTime', 'Reply time', 'answered messages', null, landed > 6 ? 9 : 2, days, landed > 6 ? { value: 2 + i * 0.7, percent: null, hits: null } : { hits: null }),
      m('credits', 'Credits', 'claims', 0, claims, days, { open: claims, listed: [] }),
    ],
    fact: landed >= 5
      ? { text: `%${Math.round((ok / landed) * 100)} on time · ${ok} of ${landed}`, outcome: 'answered' }
      : { text: landed === 0 ? `nothing in ${days} days` : `${landed} order${landed === 1 ? '' : 's'} — too few to score`, outcome: 'too_few' },
  }
}
const suppliers = V.map((v, i) => ({ providerId: id(i), menuWines: v[5], priced: Math.ceil(v[5] / 2), ordered: v[6] > 0 ? 1 : 0, stocked: v[5] > 4 ? 2 : 0 })).filter((s) => s.menuWines > 0)
const catalogue = ['Vino Dessera Bağcılık', 'Büyülübağ Avşa Adası', 'Kavaklıdere Şarapları Ege Bölge Bayii', 'Nif Bağları Kemalpaşa', 'Barbare Tekirdağ', 'Gali Bağları', 'Arcadia Lüleburgaz', 'Prodom Aydın', 'Lucien Arkas Bağları', 'Perdix Çeşme'].map((name, i) => ({
  id: `cat-${i + 1}`, name, type: i % 3 ? 'winery_direct' : 'distributor', country: 'TR', state: null, city: ['Tekirdağ', 'Avşa', 'İzmir', 'Kemalpaşa'][i % 4], wine_specialties: i % 2 ? 'Öküzgözü, Boğazkere, Narince' : null,
}))

export function api({ path, method, query, user }) {
  if (method !== 'GET') return undefined
  const own = shell({ path, user })
  if (own) return own
  if (path === '/providers') return providers
  if (path === '/procurement/orders/open/by-vendor') return { byVendor: Object.fromEntries(V.map((v, i) => [id(i), v[2]]).filter(([, n]) => n)), total: V.reduce((n, v) => n + v[2], 0) }
  if (path === '/providers/menu-supply') return { menu: { current: true, menus: 1, readAt: ago(24), lines: 62, linkedLines: 41, wines: 41 }, windowDays: 180, since: ago(180).slice(0, 10), suppliers }
  if (path === '/providers/usual-currency/coverage') {
    return { stated: 9, total: 28, unstated: providers.slice(9).map((p, i) => ({ id: p.id, name: p.name, recorded: i === 4 ? 'TL' : null })), sentence: '9 of your 28 vendors have stated a usual currency.' }
  }
  if (path === '/vendor-scorecard') {
    const days = Number(query.get('window') ?? 90)
    const vendors = V.map((_, i) => card(i, days)).sort((a, b) => b.measures[0].sample - a.measures[0].sample)
    return { window: windowOf(days), house, vendors, alerting }
  }
  if (path === '/vendor-catalogue/search') return { data: catalogue, total: 37, limit: 20, offset: 0 }
  return undefined
}

export default { route: '/vendors', now: NOW, api, storage, ready: 'text=Urla Şarapçılık A.Ş.' }
