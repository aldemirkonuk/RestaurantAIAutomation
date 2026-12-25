/** /orders for a busy Izmir meyhane: 38 orders at every stage, 6 letters waiting, lira, some prices never recorded. */
export const NOW = '2026-12-25T09:30:00Z'
const ago = (d, h = 0) => new Date(Date.parse(NOW) - d * 86_400_000 - h * 3_600_000).toISOString()

const VENDORS = [
  'Yılmazlar Alkollü İçecekler Dağıtım ve Pazarlama Ltd. Şti.', 'Urla Şarapçılık A.Ş.', 'Kavaklıdere Şarapları Ege Bölge Bayii',
  'Suvla Bağcılık ve Şarapçılık', 'Anadolu Rakı ve İçecek Toptan', 'Kayra Şarapları Bölge Müdürlüğü',
  'Ege Balıkçılık ve Su Ürünleri Kooperatifi', 'Tire Süt Kooperatifi', 'Metro Toptancı Market Bornova',
]
export const providers = VENDORS.map((name, i) => ({ id: `prov-${i}`, name, isActive: true, email: `siparis${i}@example.com`, tier: 'standard' }))

// item, vendor, status, quantity, unit, bottles in a unit, price, price unit (null = nobody stated it), days since asked
const O = [
  ['Yeni Rakı Âlâ 70 cl', 0, 'PENDING', 12, 'case', 6, 5940, 'case', 0],
  ['Kavaklıdere Ancyra Kalecik Karası 2022', 2, 'PENDING_APPROVAL', 8, 'case', 6, 3180, 'case', 0],
  ['Urla Nero d’Avola & Urla Karası Tek Bağ Rezerv 2021', 1, 'PENDING', 24, 'bottle', 1, 1450, 'bottle', 1],
  ['Suvla Sur 2020', 3, 'NEGOTIATING', 5, 'case', 6, 7200, null, 1],
  ['Tekirdağ Rakısı Altın Seri 100 cl', 4, 'PENDING', 6, 'case', 6, 8340, 'case', 2],
  ['Levrek, Ege açıkları, 600–800 gr', 6, 'PENDING', 30, 'each', 1, 410, 'each', 2],
  ['Kayra Vintage Öküzgözü Elazığ 2019', 5, 'NEGOTIATING', 3, 'case', 6, null, null, 3],
  ['Tire kaymaklı yoğurt 10 kg', 7, 'PENDING', 14, 'pack', 1, 620, 'pack', 4],
  ['Efes Pilsen Fıçı 50 L', 8, 'APPROVED', 10, 'keg', 1, 4150, 'keg', 3],
  ['Doluca Kav Boğazkere–Öküzgözü 2020', 0, 'APPROVED', 6, 'case', 6, 4620, 'case', 4],
  ['Kayra Buzbağ Klasik 2021', 5, 'CONFIRMED', 10, 'case', 12, 5280, 'case', 5],
  ['Sevilen Isa Bey Narince 2023', 2, 'CONFIRMED', 4, 'case', 6, 3960, 'case', 6],
  ['Beylerbeyi Göbek 70 cl', 4, 'IN_TRANSIT', 9, 'case', 6, 7850, 'case', 6],
  ['Chamlija Thracian Karasakız 2021', 3, 'ORDERED', 18, 'bottle', 1, 1120, 'bottle', 7],
  ['Şile kapya biber turşusu 5 kg', 8, 'IN_TRANSIT', 12, 'pack', 1, 385, 'pack', 2],
  ['Ahtapot, dondurulmuş, 2–3 kg', 6, 'ORDERED', 20, 'each', 1, 1290, 'each', 3],
  ['Schweppes Tonik 20 cl', 8, 'ORDERED', 15, 'case', 24, 720, null, 8],
]
for (let i = 0; i < 16; i++) {
  const [name, vendor, , q, unit, pack, price, uom] = O[(i * 3 + 1) % 17]
  O.push([name, vendor, ['DELIVERED', 'COMPLETED', 'PARTIALLY_RECEIVED'][i % 3], q + (i % 4), unit, pack, price && price - i * 10, uom, 9 + i * 3])
}
O.push(['Suvla Blush 2023', 3, 'CANCELLED', 6, 'case', 6, 2980, 'case', 11], ['Kulüp Rakısı 70 cl', 0, 'CANCELLED', 3, 'case', 6, 5410, 'case', 20])
// What the gateway says of a confirmed order that has a date (delivery-deadline.ts).
const arrivals = {
  10: { state: 'expected', date: '2026-12-29', sentence: 'The vendor confirmed it and it is expected on 2026-12-29. Nobody has said it has left the vendor.' },
  11: { state: 'date_passed', date: '2026-12-22', sentence: 'It was expected on 2026-12-22 and nobody has recorded it arriving.' },
}
const stages = { APPROVED: 1, CONFIRMED: 1, ORDERED: 1, IN_TRANSIT: 1, DELIVERED: 2, COMPLETED: 2, PARTIALLY_RECEIVED: 2 }
const order = ([wineName, v, status, quantity, unitType, pack, price, uom, days], i) => ({
  id: `0b8e1f20-1111-4000-8000-${String(i).padStart(12, '0')}`, orderNumber: `ORD-2026-${String(418 - i).padStart(5, '0')}`, restaurantId: 'house',
  inventoryId: `inv-${i}`, providerId: `prov-${v}`, providerName: VENDORS[v], wineName, quantity, unitType, bottlesTotal: quantity * pack,
  finalPrice: price, totalCost: price === null ? null : price * quantity, currency: price === null ? null : 'TRY',
  priceUom: uom, pricePackSize: uom === null ? null : pack, allowance: i === 1 ? 900 : null, deposit: uom === 'keg' ? 6000 : null, freight: i === 0 ? 450 : null,
  status, expectedArrival: arrivals[i] ?? null, requestedAt: ago(days, i % 5), approvedAt: stages[status] ? ago(Math.max(0, days - 1)) : null, deliveredAt: stages[status] === 2 ? ago(Math.max(0, days - 4)) : null,
  isEmergency: i === 5, priorityLevel: 3,
  recurrenceFrequency: null, recurrenceAnchorDay: null, recurrenceNextDueOn: null, recurrenceStatus: null, recurrenceParentOrderId: null, recurrenceOccurrenceOn: null,
})
export const orders = O.map(order)
const repeats = [['weekly', 1, '2026-12-29', 'active'], ['monthly', 5, '2027-01-05', 'active'], ['biweekly', 3, '2026-12-31', 'paused']]
repeats.forEach(([recurrenceFrequency, recurrenceAnchorDay, recurrenceNextDueOn, recurrenceStatus], i) => {
  orders.push({ ...order(O[[0, 7, 14][i]], 35 + i), status: 'APPROVED', approvedAt: ago(30 + i), requestedAt: ago(31 + i), recurrenceFrequency, recurrenceAnchorDay, recurrenceNextDueOn, recurrenceStatus })
})
Object.assign(orders[7], { recurrenceParentOrderId: orders[36].id, recurrenceOccurrenceOn: '2026-12-25' })

const gate = {
  callerRole: 'manager', policySet: true, policyNote: 'a manager may approve up to 50,000 TRY; an owner above that', readable: true, reason: null,
  orders: orders.filter((o) => /PENDING|NEGOTIATING/.test(o.status)).map((o, i) => {
    const over = o.totalCost > 50_000
    return {
      orderId: o.id, requiredRole: over ? 'owner' : null, firedBy: over ? ['amount'] : [], reasons: [], untestable: i === 3 ? ['price jump'] : [], mayApprove: !over,
      sentence: over ? `This order is over the 50000 ceiling this house set for a manager, so it waits for an owner to seal it.` : null,
    }
  }),
}

const LETTER = `Merhaba Serkan Bey,

Yılbaşı haftası için aşağıdaki siparişimizi iletmek isteriz. Fiyat geçen ayki anlaşmamızla aynı, teslimat 29 Aralık Salı sabah 10:00'a kadar mutfak kapısından olursa seviniriz.

Koli içi adet değiştiyse lütfen yanıtlayın, sevkiyattan önce düzeltelim.

Teşekkürler,
Meyhane Kaya`
const letter = (i, extra = {}) => {
  const o = orders[i]
  return {
    id: `conv-${i}`, orderId: o.id, providerId: o.providerId, emailType: i % 2 ? 'NEGOTIATION_COUNTER' : 'INITIAL_ORDER', roundCount: 1 + (i % 3), createdAt: ago(0, 2 + i),
    constraintFlags: null, draftContent: LETTER, orderNumber: o.orderNumber, quantity: o.quantity, quotedPrice: o.finalPrice, wineName: o.wineName,
    providerName: o.providerName, providerEmail: `siparis${i}@example.com`, subject: `Sipariş ${o.orderNumber}`, sendRequest: null, ...extra,
  }
}
export const letters = [
  letter(0), letter(1, { sendRequest: { requestedBy: 'u2', requestedByName: 'Ayşe Demirtaş', requestedAt: ago(0, 3), current: true, ccEmails: [] } }),
  letter(3, { draftContent: `${LETTER}\n\n[Delivery Date]` }), letter(4), letter(8), letter(9),
]

const said = (id, body, extra) => ({
  id, orderId: orders[1].id, status: 'RECEIVED', direction: 'INBOUND', emailType: 'VENDOR_REPLY', roundCount: 2, createdAt: ago(0, 5), sentAt: null, draftContent: body,
  rollingSummary: null, detectedIntent: null, specialConditions: [], orderNumber: orders[1].orderNumber, quantity: 8, quotedPrice: 3180, wineName: orders[1].wineName, providerName: orders[1].providerName,
  providerEmail: 'siparis2@example.com', senderVerified: true, ...extra,
})
export const thread = [
  said('m-3', 'Deniz Hanım merhaba,\n\n8 koliyi koli başı 3.180 TL’den verebiliriz. Salı günü İzmir dağıtımımız var, sabah 09:00–11:00 arası teslim ederiz. 2023 rekoltesine geçtik, etiket farklı görünecektir.\n\nSaygılarımla,\nSerkan Aydoğan', {
    rollingSummary: 'Offers all 8 cases at 3,180 TRY a case, delivered Tuesday 09:00 to 11:00. The vintage changes from 2022 to 2023.',
    detectedIntent: 'counter_offer', specialConditions: ['Vintage changes to 2023', 'Payment within 14 days instead of 30'], summaryModel: 'reader', summaryAnalyzedAt: ago(0, 4),
  }),
  said('m-2', 'Maalesef bu hafta stoğumuzda yok.', { createdAt: ago(1), detectedIntent: 'out_of_stock', senderVerified: false, roundCount: 1 }),
  { ...said('m-1', LETTER, { direction: 'OUTBOUND', status: 'SENT', createdAt: ago(2), roundCount: 1 }), sentAt: ago(2), sentBy: 'u1', sentByName: 'Deniz Kaya' },
]
const inventory = [...new Set(O.map((o) => o[0]))].map((wineName, i) => ({ id: `inv-${i}`, wineName, wineVintage: null, producer: VENDORS[i % 6], quantity: 6 + i, parLevel: 12, unit: 'bottle' }))

export function api({ path, method, house, query }) {
  if (method !== 'GET') return undefined
  if (path === '/procurement/orders') return { orders, total: orders.length, page: 1, limit: 50, hasMore: false }
  if (path === '/procurement/order-approval-gate') return { restaurantId: house, ...gate }
  if (path === '/procurement/conversations/active') return letters
  if (path === '/providers') return providers
  if (path === `/inventory/${house}`) return inventory
  const at = path.match(/^\/procurement\/orders\/([^/]+)\/(draft|conversations|deal-proposal)$/)
  if (at) {
    const own = letters.find((l) => l.orderId === at[1])
    if (at[2] === 'conversations') return at[1] === orders[1].id ? thread : own ? [{ ...said(own.id, LETTER, { direction: 'OUTBOUND', status: 'PENDING_APPROVAL' }), orderId: at[1] }] : []
    if (at[2] === 'deal-proposal') return at[1] === orders[1].id ? { orderId: at[1], conversationId: 'm-3', deliveryEstimate: 'Tuesday 29 December, 09:00 to 11:00' } : null
    return {
      draft: own ? { id: own.id, content: own.draftContent, send_request: own.sendRequest, at_send: { unfillable: own.draftContent.includes('[') ? ['[Delivery Date]'] : [], fills: [] } } : null,
      sendOrAsk: { readable: true, maySend: true, mode: 'send', basis: 'owner', grant: null, sentence: null },
    }
  }
  if (path === '/procurement/agreement-currency') {
    return query.get('providerId')
      ? { code: 'TRY', basis: 'vendor_usual', sentence: 'This vendor usually bills in Turkish lira, so this order starts in TRY.', alsoKnown: { vendorPaper: 'TRY', house: 'TRY' } }
      : { code: null, basis: null, sentence: 'Choose a vendor to see what they usually bill in.', alsoKnown: { vendorPaper: null, house: 'TRY' } }
  }
  if (path === '/procurement/last-agreement') return { state: 'found', price: 3180, priceUom: 'case', pricePackSize: 6, currency: 'TRY', sentence: 'Last agreed 3 Dec: 3,180 TRY per case of 6 bottles.' }
  if (path === '/procurement/deliveries') return { deliveries: [] }
  return undefined
}

export default { route: '/orders', now: NOW, api, ready: 'text=Yeni Rakı' }
