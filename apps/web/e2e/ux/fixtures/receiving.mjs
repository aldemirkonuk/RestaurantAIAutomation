/** A busy meyhane on a Friday morning: trucks due, paper that disagrees, claims half settled. */
export const RID = '6f1c2b1e-3a5d-4c7e-9b21-0d4e5f6a7b8c'
export const NOW = '2026-12-25T08:30:00Z'

const VENDORS = [
  ['a11', 'Beyoğlu Şarap ve İçki Dağıtım Pazarlama Ltd. Şti.'],
  ['b22', 'Mey|Diageo Trakya Bölge Bayii'],
  ['c33', 'Karaköy Balık Hali Toptan Su Ürünleri'],
  ['d44', 'Anadolu Meze ve Süt Ürünleri San. Tic. A.Ş.'],
  ['e55', 'Urla Bağları'],
  ['f66', 'Doluca İstanbul Avrupa Yakası Dağıtım'],
]
const id = (n) => `9d0e${String(n).padStart(4, '0')}-5c1b-4b7a-8f3e-2a6b7c8d9e0f`
const vendor = (k) => (k === null ? { providerId: null, providerName: null } : { providerId: `${VENDORS[k][0]}00000-1111-4222-8333-444455556666`, providerName: VENDORS[k][1] })

const row = (n, k, wineName, quantity, unitType, bottlesTotal, requestedAt, status) => ({
  id: id(n), orderNumber: `PO-2026-${String(1180 + n)}`, restaurantId: RID, ...vendor(k),
  wineName, quantity, unitType, bottlesTotal, requestedAt, status, currency: 'TRY',
})
export const TRANSIT = [
  row(1, 1, 'Tekirdağ Rakısı Altın Seri 70 cl', 10, 'case', 120, '2026-12-24T14:10:00Z', 'IN_TRANSIT'),
  row(2, 2, 'Çupra, temizlenmiş, 400-600 g', 18, 'each', undefined, '2026-12-24T19:40:00Z', 'IN_TRANSIT'),
  row(3, 0, 'Kavaklıdere Prestige Kalecik Karası 2021 Magnum 150 cl', 4, 'case', 24, '2026-12-24T09:05:00Z', 'IN_TRANSIT'),
  row(4, 3, 'Ezine beyaz peynir, tam yağlı, 17 kg teneke', 3, 'each', undefined, '2026-12-23T16:20:00Z', 'IN_TRANSIT'),
  row(5, null, 'Efe Yaş Üzüm Rakısı 100 cl', 6, 'case', 36, '2026-12-23T11:00:00Z', 'IN_TRANSIT'),
  row(6, 5, 'Doluca Kav Boğazkere-Öküzgözü 2020', 5, 'case', 60, '2026-12-22T10:30:00Z', 'IN_TRANSIT'),
]
const CONFIRMED = [
  row(7, 4, 'Urla Vourla 2022', 8, 'case', 48, '2026-12-24T17:15:00Z', 'CONFIRMED'),
  row(8, 1, 'Yeni Rakı Âlâ 70 cl', 12, 'case', 144, '2026-12-24T12:00:00Z', 'CONFIRMED'),
  row(9, 1, 'Efes Pilsen fıçı 50 L', 4, 'keg', undefined, '2026-12-24T11:45:00Z', 'CONFIRMED'),
  row(10, 0, 'Sevilen Nativus Chardonnay-Narince 2023', 3, 'case', 18, '2026-12-23T13:30:00Z', 'CONFIRMED'),
  row(11, 3, 'Süzme yoğurt 10 kg', 5, 'each', undefined, '2026-12-23T09:10:00Z', 'CONFIRMED'),
  row(12, 5, 'Doluca DLC Sultaniye-Emir 2023', 6, 'case', 72, '2026-12-22T15:00:00Z', 'CONFIRMED'),
  row(13, 2, 'Levrek, bütün, 800-1000 g', 12, 'each', undefined, '2026-12-22T08:00:00Z', 'CONFIRMED'),
  row(14, 0, 'Chateau Kalpak BBK 2017', 2, 'case', 12, '2026-12-21T14:00:00Z', 'CONFIRMED'),
  row(15, 4, 'Urla Nero d’Avola-Urla Karası 2021', 4, 'case', 24, '2026-12-20T10:00:00Z', 'CONFIRMED'),
  row(16, null, null, 24, 'bottle', 24, '2026-12-19T10:00:00Z', 'CONFIRMED'),
]

const q = (n, k, itemName, verdict, dollarsAtRisk, summary, extra = {}) => ({
  orderId: id(100 + n), orderNumber: `PO-2026-${1040 + n}`, verdict, summary, itemName, ...vendor(k),
  backorderBottles: null, backorderWhy: null, verifiedAt: `2026-12-${String(24 - (n % 9)).padStart(2, '0')}T10:${String(10 + n).padStart(2, '0')}:00Z`,
  dollarsAtRisk, selfEvidenced: false, openClaims: 0, currency: 'TRY', ...extra,
})
export const QUEUE = {
  items: [
    q(1, 1, 'Yeni Rakı 70 cl', 'overbilled_vs_ship', 18450, 'Invoice bills 60 bottles, their own packing slip shipped 48', { openClaims: 1, selfEvidenced: true }),
    q(2, 0, 'Kavaklıdere Prestige Öküzgözü 2020', 'price_variance', 9720.5, 'Billed at 1.215,00 per bottle, agreed 1.053,00', { openClaims: 1 }),
    q(3, 5, 'Doluca Kav Boğazkere-Öküzgözü 2020', 'qty_short', 8424, 'Billed 60, counted 54 on arrival', { backorderBottles: 6 }),
    q(4, 2, 'Deniz levreği', 'rejected', 7300, '12 refused at the door: temperature', {}),
    q(5, 3, 'Ezine beyaz peynir', 'short_shipped', 5150, 'Slip says 4, the truck brought 3', { openClaims: 1 }),
    q(6, 1, 'Efes Pilsen fıçı 50 L', 'qty_over', 4200, '5 arrived, 4 were ordered', {}),
    q(7, 4, 'Urla Vourla 2021', 'price_variance', 3960, 'Billed above the agreed price on 24 bottles', {}),
    q(8, 0, 'Chateau Kalpak BBK 2016', 'partial', 3600, '6 of 12 arrived, the rest is on the next truck', { backorderBottles: null, backorderWhy: 'the order states no pack size' }),
    q(9, null, null, 'unmatched', 0, 'No invoice has been attached to this delivery', {}),
    q(10, 1, 'Tekirdağ Rakısı Trakya Serisi', 'overbilled_vs_ship', 2880, 'Invoice bills 36, slip shipped 30', {}),
    q(11, 5, 'Doluca Sarafin Merlot 2021', 'qty_short', 2340, 'Billed 18, counted 15', { openClaims: 1 }),
    q(12, 2, 'Karides, jumbo', 'rejected', 2150, '4 refused at the door: thawed', {}),
    q(13, 0, 'Sevilen 900 Fumé Blanc 2022', 'price_variance', 1980, 'Billed 330,00 over the agreed price', { currency: 'EUR' }),
    q(14, 3, 'Haydari, 5 kg', 'unmatched', 0, 'No invoice has been attached to this delivery', {}),
    q(15, 4, 'Urla Tempus 2020', 'qty_over', 1450, '13 arrived, 12 were ordered', {}),
    q(16, 0, 'Pamukkale Anfora Shiraz 2022', 'rejected', 980, '1 broken case refused', {}),
    q(17, 1, 'Yeni Rakı Âlâ 70 cl', 'qty_short', 760, 'Billed 24, counted 23', {}),
    q(18, 0, 'Kavaklıdere Ancyra Narince 2023', 'price_variance', 540, 'Billed above the agreed price on 6 bottles', {}),
  ],
  unverified: [
    { orderId: id(201), orderNumber: 'PO-2026-1171', ...vendor(1), countedQtyBottles: 72, countedAt: '2026-12-22T07:50:00Z', ageHours: 73, severity: 'overdue', papers: 0 },
    { orderId: id(202), orderNumber: 'PO-2026-1174', ...vendor(0), countedQtyBottles: 24, countedAt: '2026-12-23T09:15:00Z', ageHours: 47, severity: 'stale', papers: 1 },
    { orderId: id(203), orderNumber: 'PO-2026-1176', ...vendor(5), countedQtyBottles: 36, countedAt: '2026-12-24T18:40:00Z', ageHours: 14, severity: 'fresh', papers: null },
  ],
  totalAtRisk: 0,
  totalAtRiskByCurrency: [{ currency: 'TRY', amount: 71904.5 }, { currency: 'EUR', amount: 1980 }],
  providerNamesUnavailable: false, itemNamesUnavailable: false,
}

const claim = (n, k, state, claimed_amount, reason, extra = {}) => ({
  id: id(300 + n), restaurant_id: RID, provider_id: vendor(k).providerId, order_id: id(100 + n), document_id: id(400 + n), document_line_id: null,
  state, claimed_amount, claimed_qty: null, credited_amount: null, credit_document_id: null, currency: 'TRY', reason, summary: null, notes: null,
  self_evidenced: false, opened_at: '2026-12-22T10:20:00Z', requested_at: null, promised_at: null, settled_at: null, letters: [], ...extra,
})
export const OPEN_CLAIMS = [
  claim(1, 1, 'open', 18450, 'overbilled_vs_ship', { self_evidenced: true, claimed_qty: 12, summary: 'Invoice MD-88213 bills 60 bottles, packing slip shipped 48' }),
  claim(2, 0, 'open', 9720.5, 'price_variance', { summary: 'Billed at 1.215,00 per bottle, agreed 1.053,00 on order PO-2026-1042' }),
  claim(5, 3, 'open', 5150, 'short_shipped', { claimed_qty: 1, summary: 'Slip says 4, the truck brought 3' }),
  claim(11, 5, 'open', 2340, 'qty_short', { claimed_qty: 3, summary: 'Billed 18, counted 15' }),
  claim(21, 2, 'open', 0, 'damaged', { summary: 'Thawed shrimp refused; no price on the order' }),
]
const CREDITED = [
  claim(31, 1, 'credited', 12600, 'qty_short', { credited_amount: 12600, settled_at: '2026-12-14T09:00:00Z' }),
  claim(32, 0, 'credited', 8400, 'price_variance', { credited_amount: 7900, settled_at: '2026-12-08T09:00:00Z' }),
  claim(33, 5, 'credited', 6120, 'overbilled_vs_ship', { credited_amount: 6120, settled_at: '2026-11-20T09:00:00Z' }),
  claim(34, 2, 'credited', 240, 'damaged', { credited_amount: 240, currency: 'EUR', settled_at: '2026-11-11T09:00:00Z' }),
]
const figures = (recovered, outstanding, promised, rejected, openClaims, oldestOpenDays, settlementRate) => ({ recovered, outstanding, promised, rejected, openClaims, oldestOpenDays, settlementRate })
const STATS = {
  ...figures(92480, 48210.5, 11200, 6300, 14, 41, 0.72),
  byCurrency: { TRY: figures(92480, 46230.5, 11200, 6300, 13, 41, 0.72), EUR: figures(240, 1980, 0, 0, 1, 9, 1) },
  rowsCounted: 57, capped: false, selfEvidencedOpen: 3,
}

const ask = (n, k, daysPast, totalCost, extra = {}) => ({
  kind: 'did_it_arrive', orderId: id(500 + n), orderNumber: `PO-2026-${1090 + n}`, ...vendor(k), expectedDate: `2026-12-${25 - daysPast}`, daysPast,
  standing: 'unconfirmed', answeredAt: null, totalCost, currency: 'TRY',
  choices: [
    { key: 'receive', label: 'Yes, receive it', route: `/receiving/${id(500 + n)}/door` },
    { key: 'not_yet', label: 'Not yet', method: 'POST', endpoint: `/procurement/orders/${id(500 + n)}/still-coming` },
    { key: 'cancel', label: 'Cancel the order', sealEndpoint: `/procurement/orders/${id(500 + n)}/cancel/seal`, method: 'POST', endpoint: `/procurement/orders/${id(500 + n)}/cancel` },
  ], ...extra,
})
const ASKS = { forYou: true, sentence: null, asks: [ask(1, 0, 6, 42600), ask(2, 3, 4, 9180, { standing: 'confirmed_late', answeredAt: '2026-12-23T08:00:00Z' }), ask(3, 2, 2, null), ask(4, 1, 1, 27900)] }

const event = (n, kind, extra) => ({
  id: id(600 + n), kind, stage: kind, occurredAt: `2026-12-2${4 - n}T10:1${n}:00Z`, outcome: null, refusalReason: null, countedQtyInCountedUom: null, countedUom: null,
  countedBottles: null, rejectedQtyInCountedUom: null, rejectedBottles: null, expectedBottles: null, invoiceBottles: null, notes: null, driverName: null, signedByInitials: null, recordedBy: null, ...extra,
})
const HISTORY = (orderId) => ({
  orderId, orderNumber: 'PO-2026-1041', total: 12, hasMore: true, nextBefore: '2026-12-20T10:10:00Z', recordedByUnavailable: false, matchVerifiedAt: '2026-12-23T10:11:00Z',
  entries: [
    event(0, 'desk_verified', { countedBottles: 48, invoiceBottles: 60, recordedBy: 'Deniz Kaya' }),
    event(1, 'door_count', { countedQtyInCountedUom: 4, countedUom: 'case', countedBottles: 48, expectedBottles: 60, outcome: 'short', signedByInitials: 'MŞ', driverName: 'Hakan', recordedBy: 'Mehmet Şahin', notes: 'One pallet missing, driver says it is on the afternoon truck' }),
  ],
  received: { readable: true, why: null, words: '48 of 60 bottles on the shelf', quantityInStockUom: 48, stockUom: 'bottle', orderedBottles: 60, backorderBottles: 12, rejectedAtDoorBottles: 0, rejectedAtDeskBottles: 0, invoicedBottles: 60, verifiedAt: '2026-12-23T10:11:00Z' },
})

const DAY = { readAt: NOW, house: { id: RID, timezone: 'Europe/Istanbul' }, hours: { state: 'recorded', windows: [{ startAt: '2026-12-25T14:00:00Z', endAt: '2026-12-25T23:00:00Z' }] }, registers: [
  { key: 'deliveryArrived', readAt: NOW, ms: 90, state: 'answered', count: 1, complete: true, ticks: [{ id: 't1', at: '2026-12-25T06:40:00Z', label: 'Mey|Diageo Trakya Bölge Bayii', href: null }] },
  { key: 'calendar', readAt: NOW, ms: 90, state: 'answered', count: 1, complete: true, ticks: [{ id: 't2', at: '2026-12-25T16:00:00Z', label: 'Yılbaşı menüsü tadımı', href: '/calendar' }] },
  { key: 'reminders', readAt: NOW, ms: 90, state: 'unreadable', status: 503, sentence: 'Reminders could not be read.' },
] }

export function receivingApi({ path, method, query }) {
  if (path === '/house/day') return DAY
  if (path === '/procurement/orders' && query.get('status')) {
    const orders = query.get('status') === 'IN_TRANSIT' ? TRANSIT : CONFIRMED
    return { orders, total: query.get('status') === 'IN_TRANSIT' ? 6 : 31, page: 1, limit: 25, hasMore: query.get('status') !== 'IN_TRANSIT' }
  }
  if (path === '/procurement/receiving/queue') return QUEUE
  if (path === '/procurement/arrival-asks') return ASKS
  if (path === '/procurement/credits/stats') return STATS
  if (path === '/procurement/credits' && method === 'GET') return { items: query.get('state') === 'credited' ? CREDITED : OPEN_CLAIMS, lettersError: null, lettersCapped: false, hasMore: false }
  const history = path.match(/^\/procurement\/receiving\/orders\/([^/]+)\/history$/)
  if (history) return HISTORY(history[1])
  return undefined
}
export const drops = { [`mudavym.receiving.outboxDrops.${RID}`]: JSON.stringify([{ id: 'd1', orderLabel: 'PO-2026-1138', droppedAt: '2026-12-21T18:05:00Z', reason: 'auth' }]) }

/** The theme question can arrive after the page has settled; it is not this page. */
export const act = (page) => page.getByRole('button', { name: 'Not now' }).click({ timeout: 1500 }).catch(() => {})
export default { route: '/receiving', now: NOW, storage: drops, api: receivingApi, act }
