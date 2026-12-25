import { GOODS, paperImage, reading } from './documents.mjs'

/** Ten days of paper in a busy Izmir meyhane: some read cleanly, some do not add up, one could not be read. */
const at = (day, time = '11:20') => `2026-09-${String(day).padStart(2, '0')}T${time}:00+03:00`

const VENDORS = [
  'Ege Şarap ve İçecek Dağıtım A.Ş.',
  'Urla Bağcılık Kooperatifi',
  'Karaburun Balıkçılık ve Su Ürünleri Ltd. Şti.',
  'Marmara Rakı ve Alkollü İçecekler Pazarlama A.Ş.',
  'Bornova Meşrubat',
  'Çeşme Zeytinyağı ve Gıda Sanayi',
  'Kemeraltı Kuruyemiş',
  'Foça Buz ve Soğuk Depo',
]

const paper = (n, p) => ({
  id: `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  doc_type: 'invoice', source_channel: 'photo', doc_number: `EGE2026${String(41200 + n)}`, doc_date: '2026-09-27',
  status: 'needs_review', currency: 'TRY', moneyState: { priced: true }, total: 18460, freight: 450, fuel_surcharge: null,
  split_case_fee: null, delivery_fee: null, tax: 3076.67, other_charges: null, ties_out: true, tie_out_delta: 0,
  extraction_confidence: 0.94, notes: null, created_at: at(27), storage_path: `papers/${n}.jpg`, provider_id: `v${n % 8}`,
  vendorName: VENDORS[n % 8], order_id: null, line_count: 6, filename: `irsaliye-${n}.jpg`, content_type: 'image/jpeg', ...p,
})

export const papers = [
  paper(1, { doc_number: 'EGE2026000041207', total: 48250.4, tax: 8041.73, ties_out: false, tie_out_delta: -1240, extraction_confidence: 0.81, vendorName: VENDORS[0], line_count: 9, created_at: at(28, '09:12'), doc_date: '2026-09-28' }),
  paper(2, { doc_number: 'KBR-2026-0882', total: 12380, ties_out: false, tie_out_delta: 60.5, extraction_confidence: 0.72, vendorName: VENDORS[2], line_count: 7, created_at: at(28, '07:40'), doc_date: '2026-09-28' }),
  paper(3, { doc_number: null, doc_type: 'unknown', vendorName: null, total: null, tax: null, currency: null, moneyState: { priced: false, reason: 'The paper prints no currency, so its amounts are not filed as money.' }, ties_out: null, tie_out_delta: null, extraction_confidence: 0, line_count: 0, created_at: at(27, '22:51'), doc_date: null, notes: 'The reader is switched off right now. The paper is kept; it can be read again later.' }),
  paper(4, { doc_number: 'MRK-119043', total: 96420, vendorName: VENDORS[3], ties_out: true, line_count: 14, created_at: at(27, '15:02') }),
  paper(5, { doc_number: 'BM-7741', doc_type: 'packing_slip', total: null, tax: null, vendorName: VENDORS[4], ties_out: null, tie_out_delta: null, line_count: 11, created_at: at(26, '10:20'), doc_date: '2026-09-26' }),
  paper(6, { doc_number: 'URL-2026-318', total: 27600, vendorName: VENDORS[1], ties_out: false, tie_out_delta: 2300, line_count: 5, created_at: at(25, '12:12'), doc_date: '2026-09-25' }),
]
export const clean = Array.from({ length: 11 }, (_, i) => paper(20 + i, {
  status: 'received', total: 3200 + i * 1475.5, tax: null, vendorName: VENDORS[(i + 3) % 8], line_count: 3 + (i % 6),
  doc_number: ['MRK-118990', 'BM-7702', 'CZG-55120', 'KKY-0091', 'FB-2207', 'EGE2026000041101', 'URL-2026-301', 'KBR-2026-0861', 'MRK-118871', 'BM-7688', 'CZG-55093'][i],
  created_at: at(26 - i, '10:05'), doc_date: `2026-09-${String(26 - i).padStart(2, '0')}`,
}))
export const verified = Array.from({ length: 34 }, (_, i) => paper(60 + i, {
  status: 'verified', total: 2150 + i * 911.3, vendorName: VENDORS[i % 8], line_count: 4 + (i % 7),
  doc_number: `${['EGE', 'URL', 'KBR', 'MRK', 'BM', 'CZG', 'KKY', 'FB'][i % 8]}-26-${1400 - i}`,
  created_at: new Date(Date.parse(at(18)) - i * 20 * 3600e3).toISOString(),
  doc_date: new Date(Date.parse(at(18)) - i * 20 * 3600e3).toISOString().slice(0, 10),
}))
export const memos = [
  paper(90, { doc_type: 'credit_memo', status: 'verified', doc_number: 'EGE-IADE-0091', total: 2480, vendorName: VENDORS[0], line_count: 1, created_at: at(21) }),
  paper(91, { doc_type: 'credit_memo', status: 'received', doc_number: 'MRK-IADE-77', total: 1350, vendorName: VENDORS[3], line_count: 2, created_at: at(24) }),
]
const all = [...papers, ...clean, ...verified, ...memos]

const detail = (d) => ({
  document: {
    ...d,
    imageUrl: paperImage,
    // The first paper has a quantity nobody read and a price the reader doubts.
    ...(d.id === papers[0].id && {
      extracted: {
        lines: GOODS.slice(0, d.line_count).map(([, , , qty, , pack, price, sum], i) => ({ lineNo: i + 1, qty: i === 2 ? 0 : qty, packSize: pack, unitPrice: price, lineTotal: sum, ...(i === 2 && { unreadQty: true }) })),
        fieldChecks: [
          { lineNo: 3, field: 'qty', why: 'the quantity could not be read. It is filed as 0, which is an unread quantity and not a count of none.' },
          { lineNo: 1, field: 'unitPrice', why: 'the quantity times the price does not come to the line total printed beside it.' },
          { lineNo: null, field: 'docDate', why: 'the date can be read as 9 October or 10 September.' },
        ],
      },
    }),
  },
  lines: GOODS.slice(0, d.line_count).map(([sku, name, vintage, qty, uom, pack, price, sum], i) => ({
    id: `line-${i + 1}`, line_no: i + 1, vendor_sku: sku, description: name, vintage, uom, pack_size: pack,
    ...(d.id === papers[0].id && i === 2 ? { qty: 0, qty_bottles: 0 } : { qty, qty_bottles: qty * pack }),
    free_goods_qty: i === 1 ? 2 : 0, unit_price: price, line_total: sum, price_base_qty: 1, price_base_uom: uom, allowance: i === 0 ? 500 : null,
    order_line_id: i < 3 ? `ol-${i + 1}` : null, match_confidence: i < 3 ? 0.95 - i * 0.2 : null, match_method: i < 3 ? 'vendor_sku' : null,
  })),
  links: d.id === papers[0].id ? [{ order_id: 'ord-2209' }] : [],
})
const order = {
  id: 'ord-2209', orderNumber: 'PO-2026-2209', status: 'DELIVERED', quantity: 60, wineName: 'Urla Karası Bağ Bozumu Sek Kırmızı Şarap 2021',
  providerName: VENDORS[0], provider: { id: 'v0', name: VENDORS[0] }, totalCost: 47010.4, currency: 'TRY', createdAt: at(22), expectedDate: '2026-09-28', items: [],
}

export const door = [
  { orderId: 'ord-2214', orderNumber: 'PO-2026-2214', providerId: 'v2', providerName: VENDORS[2], countedQtyBottles: 38, countedAt: at(28, '06:50'), ageHours: 12, severity: 'fresh', papers: 0 },
  { orderId: 'ord-2198', orderNumber: 'PO-2026-2198', providerId: 'v4', providerName: VENDORS[4], countedQtyBottles: 288, countedAt: at(25, '09:30'), ageHours: 81, severity: 'stale', papers: 1 },
  { orderId: 'ord-2171', orderNumber: 'PO-2026-2171', providerId: null, providerName: null, countedQtyBottles: 24, countedAt: at(19, '10:00'), ageHours: 225, severity: 'overdue', papers: null },
]

export const credits = [
  ['c1', 'v0', papers[0].id, 'open', 1240, 'qty_short', 'Billed 5 cases of Urla Karası Bağ Bozumu, counted 4 at the door.', null, 28],
  ['c2', 'v3', verified[3].id, 'requested', 3860, 'price_variance', 'Rakı Göbek 70cl billed at 812.00, agreed 780.00.', null, 14],
  ['c3', 'v2', verified[2].id, 'promised', 2150, 'damaged', 'Two crates of sea bream arrived with melted ice.', null, 9],
  ['c4', 'v4', verified[4].id, 'requested', 640.5, 'short_shipped', 'One case of tonic missing from the delivery.', null, 2],
  ['c5', null, null, 'open', 415, 'other', null, null, 25],
  ['c6', 'v0', verified[8].id, 'credited', 2480, 'overbilled_vs_ship', 'Billed 14 cases, shipped 12.', 2480, 4],
  ['c7', 'v1', verified[9].id, 'credited', 1800, 'price_variance', 'Case price differs from the September list.', 1500, 6],
  ['c8', 'v5', verified[13].id, 'rejected', 720, 'damaged', 'Three tins dented; the vendor says they left whole.', null, 3],
  ['c9', 'v6', verified[14].id, 'written_off', 95, 'qty_short', 'Half a kilo short on roasted chickpeas.', null, 1],
].map(([id, provider_id, document_id, state, claimed_amount, reason, summary, credited_amount, day]) => ({
  id, restaurant_id: 'house', provider_id, order_id: id === 'c1' ? 'ord-2209' : null, document_id, document_line_id: null, state, claimed_amount, claimed_qty: null,
  credited_amount, credit_document_id: credited_amount ? memos[0].id : null, currency: 'TRY', reason, summary, notes: null, self_evidenced: id === 'c1', opened_at: at(day),
  requested_at: ['requested', 'promised', 'credited', 'rejected'].includes(state) ? at(Math.min(28, day + 1)) : null,
  promised_at: state === 'promised' ? at(day + 3) : null, settled_at: ['credited', 'rejected', 'written_off'].includes(state) ? at(day + 12) : null,
  letters: id === 'c4' ? null : state === 'requested' ? [{ id: `l-${id}`, status: 'SENT', to: 'muhasebe@example.test', sentAt: at(day + 1), createdAt: at(day + 1) }] : [],
}))
const figures = { recovered: 3980, outstanding: 6155.5, promised: 2150, rejected: 720, openClaims: 5, oldestOpenDays: 26, settlementRate: 0.67 }

const MONTHS = [['2026-09', false], ['2026-08', false], ['2026-07', true], ['2026-06', true]]

export function answer({ path, method, query, house }) {
  if (method !== 'GET') return undefined
  const q = query instanceof URLSearchParams ? Object.fromEntries(query) : query ?? {}
  if (path === '/procurement/documents') {
    if (q.docType === 'credit_memo') return { items: memos, hasMore: false }
    if (q.status === 'needs_review') return { items: papers, hasMore: false }
    if (q.status === 'received') return { items: clean, hasMore: false }
    if (q.status === 'verified') return { items: verified, hasMore: false }
    return { items: all, hasMore: false }
  }
  if (path === '/procurement/receiving/unverified') return { items: door, summary: null, overdue: 1 }
  if (path === '/procurement/credits') return { items: credits, lettersError: null, lettersCapped: false, hasMore: false }
  if (path === '/procurement/credits/stats') return { ...figures, byCurrency: { TRY: figures }, rowsCounted: credits.length, capped: false, selfEvidencedOpen: 1 }
  if (path === '/procurement/documents/sale-cost-coverage') {
    return { days: Number(q.days ?? 7), currency: 'TRY', food: 'Food costs are not drawn yet.', total: '86420.50', checked: '61200.00', partial: '9320.50', estimate: '14100.00', other: '1800.00', sales: 1284, notKept: 37, voided: 6, estimateDeliveries: [
      { orderId: 'ord-2214', vendor: VENDORS[2], deliveredAt: at(28, '06:50'), cost: '9100.00', sales: 212, paper: { state: 'in_review', documentId: papers[1].id } },
      { orderId: 'ord-2198', vendor: VENDORS[4], deliveredAt: at(25), cost: '5000.00', sales: 96, paper: { state: 'none', documentId: null } },
    ] }
  }
  if (path === `/pos-hub/under-cost/${house}`) {
    return { days: Number(q.days ?? 7), from: '2026-09-22', to: '2026-09-28', currency: 'TRY', buttons: [
      { button: 'Urla Karası Bağ Bozumu, kadeh', lines: 14, underCents: 82400, worst: { checkId: '8812', underCents: 9200 } },
      { button: 'Personel rakı duble', lines: 6, underCents: 31000, worst: { checkId: '8790', underCents: 7100 } },
    ], linesUnder: 20, underCents: 113400, given: { lines: 4, costCents: 64000 }, apart: { taxWithheld: 0, costNotKept: 37, priceNotKept: 2, voided: 6, notOnACheck: 0, discountNotStated: 3 }, checks: 412 }
  }
  if (path === '/procurement/cost-periods') {
    return { timeZoneMissing: false, timeZone: 'Europe/Istanbul', months: MONTHS.map(([month, closed], i) => ({ month, closed, closedAt: closed ? at(4 + i) : null, closedBy: closed ? 'Deniz Kaya' : null, salesCost: String(201400 + i * 9100), adjustments: '0.00', corrections: i, costOfGoods: String(201400 + i * 9100), salesUncosted: i === 1 ? 12 : 0, note: null })), latestClosed: '2026-07', nextToClose: '2026-08', canClose: true, canReopen: true }
  }
  if (path === '/procurement/documents/price-movers') {
    const up = [['Rakı Göbek 70cl', '780.00', '812.00', '1920.00', 4], ['Zeytinyağı Naturel Sızma 5L', '1450.00', '1610.00', '1280.00', 3], ['Maden Suyu Sade 20cl', '12.40', '13.05', '312.00', 5]]
    const down = [['Bornova Misketi Yarı Sek Beyaz Şarap 2024 75cl', '334.00', '326.60', '-266.40', 2]]
    const row = ([name, first, last, impact, lines], i) => ({ inventoryId: `inv-${name.length}-${i}`, formatMl: 700, name, currency: 'TRY', taxBasis: 'exclusive', first, last, impact, lines })
    return { from: q.from, to: q.to, increases: up.map(row), decreases: down.map(row), all: [...up, ...down].map(row), hiddenUnderThreshold: 6, totals: [{ currency: 'TRY', taxBasis: 'exclusive', impact: '3245.60' }], notCompared: [], papers: 41, lines: 188, unmapped: 9, creditsNotApplied: 1 }
  }
  if (path === '/procurement/documents/deposits-held') return { vendors: [{ vendorId: 'v4', vendor: VENDORS[4], currency: 'TRY', held: 486000, crv: 0, papers: 9 }], papersWithoutCurrency: 1 }
  if (path === '/procurement/documents/export/account-codes') return { classes: ['Wine', 'Beer', 'Spirits', 'Cider/Sake', 'N/A drinks', 'Food', 'Other', 'Not classed', 'freight', 'deposit', 'discount'], codes: [{ class: 'Wine', account_code: '153.01', tax_type: 'KDV20' }] }
  if (path === '/providers') return VENDORS.map((name, i) => ({ id: `v${i}`, restaurantId: house, name, isActive: true }))
  if (path === '/procurement/documents/arrivals') return { items: [], more: false }
  if (path === '/procurement/orders/ord-2209') return order
  if (path === `/inventory/${house}`) return GOODS.slice(0, 8).map((g, i) => ({ id: `inv-${i + 1}`, wineName: g[1], vintage: g[2], quantity: 24, unit: 'bottle' }))
  const m = path.match(/^\/procurement\/documents\/([^/]+)(?:\/(.+))?$/)
  const d = m && all.find((x) => x.id === m[1])
  if (!d) return undefined
  const lines = detail(d).lines
  switch (m[2]) {
    case undefined: return detail(d)
    case 'canonical': return reading(d.id, d.line_count)
    case 'line-mappings': return { entries: [] }
    case 'parts': return { parts: [] }
    case 'split-choices': return { orderLines: [] }
    case 'held-costs': return { taxBasisKnown: true, held: d.id === papers[0].id ? [{ deliveryIds: ['del-9'], inventoryId: 'inv-1', why: 'The cost of Rakı Göbek 70cl is held: its line has no agreed pack size.', cause: 'lines' }] : [] }
    case 'price-moves': return { thresholdPct: 2, paperCurrency: 'TRY', houseCurrency: 'TRY', lines: lines.slice(0, 3).map((l, i) => i === 2 ? { lineId: l.id, lineNo: l.line_no, description: l.description, compared: true, moved: true, pct: 4.1, sentence: 'was 780.00, now 812.00, up 4.1 percent' } : { lineId: l.id, lineNo: l.line_no, description: l.description, compared: true, moved: false, pct: 0, sentence: null }) }
    case 'vendor-prices': return { paperCurrency: 'TRY', providerId: 'v0', notCompared: null, lines: lines.slice(0, 1).map((l) => ({ lineId: l.id, lineNo: l.line_no, description: l.description, compared: true, cheaper: true, thisPaper: 390, sentence: 'Bought for 372.00 a bottle from Urla Bağcılık Kooperatifi on 9 Sep (this paper 390.00)' })) }
    case 'recipe-impact': return { drinks: [], held: [], sentence: 'No drink on the menu changes cost if this paper is sealed.', scope: 'Drinks only.' }
    case 'changes': return { stockValueDelta: '412.30', bottles: 24, salesCostDelta: '-8.40', sales: 6, notKnown: 0, status: 'done', currency: 'TRY', orders: [], deliveries: 1, otherPapers: 0, salesList: [], salesUnnamed: 0 }
    default: return undefined
  }
}

export default { route: '/receipts', now: '2026-09-28T19:05:00+03:00', api: answer }
