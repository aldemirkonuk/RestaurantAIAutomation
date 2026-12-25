/** One busy invoice: nine lines, a short case, a price that rose, a vintage nobody ordered, and paper beside it. */
const ID = 'd0000000-0000-4000-8000-000000000001'
const DELIVERY = 'e0000000-0000-4000-8000-000000000001'
const VENDOR = 'Ege Şarap ve İçecek Dağıtım A.Ş.'
const at = (day, time = '09:12') => `2026-09-${String(day).padStart(2, '0')}T${time}:00+03:00`
const f = (value, extra) => ({ value, unit: null, currency: null, source: value == null ? 'computed' : 'extracted', confidence: value == null ? null : 0.96, page: 1, bbox: null, verified_by: null, verified_at: null, as_printed: value == null ? null : String(value), revision: 1, ...extra })

export const GOODS = [
  // sku, name, vintage, qty, unit, pack, price, net, ordered, shipped, received, verdict, at risk
  ['EG-1101', 'Urla Karası Bağ Bozumu Sek Kırmızı Şarap', 2021, 5, 'case', 12, 4680, 23400, 60, 60, 48, 'short_ship', 4680],
  ['EG-0874', 'Bornova Misketi Yarı Sek Beyaz Şarap', 2024, 3, 'case', 12, 3920, 11760, 36, 36, 36, 'ok', null],
  ['EG-2210', 'Rakı Göbek 70cl', null, 6, 'bottle', 1, 812, 4872, 6, 6, 6, 'price_variance', 192],
  ['EG-1140', 'Kalecik Karası Rezerv', 2022, 1, 'case', 6, 2940, 2940, 6, 6, 6, 'substitution', null],
  ['EG-3301', 'Maden Suyu Sade 20cl', null, 4, 'case', 24, 312.6, 1250.4, 96, 96, 'not_counted', 'ok', null],
  ['EG-3344', 'Tonik 25cl cam şişe', null, 2, 'case', 24, 540, 1080, 48, 48, 48, 'ok', null],
  ['EG-4102', 'Şeftali likörü 50cl', null, 2, 'bottle', 1, 465, 930, null, 2, 2, 'ok', null],
  ['EG-0911', 'Narince Fıçıda Olgunlaştırılmış Beyaz Şarap', 2023, 1, 'case', 6, 3180, 3180, 6, 6, 6, 'ok', null],
  ['EG-9001', 'Kasa depozitosu', null, 8, 'each', 1, 45, 360, null, null, 'not_counted', 'ok', null],
]
const party = (name, vat, address) => ({ name: f(name), vatIdentifier: f(vat), identifier: f(null), address: f(address), electronicAddress: f(null) })

const canonical = {
  documentId: ID, restaurantId: 'house', docType: 'invoice', direction: 'issued_by_vendor', jurisdiction: 'TR', revision: 3,
  layer1: {
    documentNumber: f('EGE2026000041207'), issueDate: f('2026-09-28'), typeCode: f('380'), currency: f('TRY'), paymentDueDate: f('2026-10-28'), paymentTerms: f('30 gün vadeli'),
    seller: party(VENDOR, '1234567890', 'Kemalpaşa OSB 114. Sokak No 8, Kemalpaşa, İzmir'), buyer: party('Meyhane Kaya', '9876543210', 'Alsancak, İzmir'),
    purchaseOrderReference: f('PO-2026-2209'), despatchAdviceReference: f('IRS-2026-8841'), precedingInvoiceReference: f(null), actualDeliveryDate: f('2026-09-28'), deliveryLocation: f('Alsancak, İzmir'),
    lines: GOODS.map(([sku, name, vintage, qty, unit, , price, net], i) => ({
      lineId: f(String(i + 1)), description: f(name), sellerItemId: f(sku), quantity: f(qty), unit: f(unit),
      netPrice: f(price, i === 2 ? { source: 'human_corrected', verified_by: 'Deniz Kaya', verified_at: at(28, '10:02'), as_printed: '812,00' } : i === 5 ? { confidence: 0.55 } : {}),
      priceBaseQuantity: f(1), priceBaseUnit: f(unit), netAmount: f(net), lineKind: f(i === 8 ? 'deposit' : 'goods'), allowancesCharges: [], vatCategory: f('S'), vatRate: f(i === 8 ? 0 : 20),
      vintage: f(vintage), lot: f(null), formatMl: f(750), freeGoodsQty: f(i === 1 ? 2 : null),
    })),
    allowancesCharges: [{ isCharge: f(true), amount: f(450), reasonCode: f('FC'), reason: f('Nakliye') }],
    totals: { linesNetTotal: f(49772.4), allowancesTotal: f(null), chargesTotal: f(450), taxExclusiveAmount: f(50222.4), taxAmount: f(9972.48), taxInclusiveAmount: f(60194.88), paidAmount: f(null), roundingAmount: f(null), amountDue: f(60194.88) },
    vatBreakdown: [{ category: f('S'), rate: f(20), taxableAmount: f(49862.4), taxAmount: f(9972.48) }, { category: f('Z'), rate: f(0), taxableAmount: f(360), taxAmount: f(0) }],
  },
  layer2: {
    providerId: 'v0', vendorResolution: { state: 'matched', reason: 'The tax number on the paper is this vendor’s.', providerName: VENDOR, matchedOn: 'vat_identifier', scheme: 'VKN', provisional: false },
    lines: GOODS.map(([, , vintage, qty, , pack], i) => ({
      lineIndex: i, lineId: `line-${i + 1}`, inventoryId: i === 6 || i === 8 ? null : `inv-${i + 1}`, inventoryIdSource: i === 6 || i === 8 ? null : i % 2 ? 'line' : 'order',
      proposedInventoryId: i === 6 ? 'inv-7' : null, proposedSentence: i === 6 ? 'You linked EG-4102 to Şeftali likörü on 2 August.' : null, proposalUnavailable: false, proposalUnavailableReason: null,
      masterWineId: null, canonicalUom: 'bottle', packSize: pack, qtyBottles: qty * pack, matchMethod: 'vendor_sku', matchConfidence: 0.95, vintage, lot: null,
    })),
  },
  layer3: {
    lines: GOODS.map(([, , , qty, , pack, , , ordered, shipped, received, verdict, moneyAtRisk], i) => ({ lineIndex: i, ordered, shipped, received, billed: qty * pack, verdict, reason: null, moneyAtRisk })),
    tiesOut: true, tieOutDeltaCents: 0,
    verdicts: [{ id: 'BR-CO-10', rule: 'BR-CO-10', path: 'totals.linesNetTotal', holds: true, expected: 49772.4, found: 49772.4, explanation: 'The lines add up to the printed line total.' }],
  },
}

const spineDoc = (documentId, role, docType, docNumber, total, isSelected) => ({ documentId, role, docType, docNumber, docDate: '2026-09-28', status: 'needs_review', total, currency: total == null ? null : 'TRY', createdAt: at(28), isSelected })
const documents = [
  spineDoc('d-po', 'purchase_order', 'purchase_order', 'PO-2026-2209', 47010.4, false),
  spineDoc('d-irs', 'despatch_advice', 'packing_slip', 'IRS-2026-8841', null, false),
  spineDoc('d-door', 'door_count', 'door_count', null, null, false),
  spineDoc(ID, 'invoice', 'invoice', 'EGE2026000041207', 60194.88, true),
]
const delivery = { deliveryId: DELIVERY, state: 'disputed', provenance: 'order', deliveredAt: at(28, '08:40'), agreedAt: null, verifiedAt: null, jurisdiction: 'TR', providerId: 'v0', selectedRole: 'invoice', documents }

const row = (y, a, b, bold) => `<text x="40" y="${y}" font-size="13"${bold ? ' font-weight="700"' : ''}>${a}</text><text x="560" y="${y}" font-size="13" text-anchor="end"${bold ? ' font-weight="700"' : ''}>${b}</text>`
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" font-family="sans-serif"><rect width="600" height="800" fill="#fff"/>${row(50, 'EGE SARAP VE ICECEK DAGITIM A.S.', 'FATURA', true)}${row(80, 'EGE2026000041207', '28.09.2026')}${GOODS.map((g, i) => row(140 + i * 34, `${g[3]} ${g[4]}  ${g[1]}`, g[7].toFixed(2))).join('')}${row(520, 'KDV', '9972.48')}${row(560, 'TOPLAM', '60194.88 TL', true)}</svg>`

export const paperImage = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`

export const reading = (id = ID, count = GOODS.length) => ({
  canonical: { ...canonical, documentId: id, layer1: { ...canonical.layer1, lines: canonical.layer1.lines.slice(0, count) }, layer2: { ...canonical.layer2, lines: canonical.layer2.lines.slice(0, count) }, layer3: { ...canonical.layer3, lines: canonical.layer3.lines.slice(0, count) } },
  deliveries: [delivery], siblings: documents.filter((d) => !d.isSelected),
  original: { imageUrl: paperImage, reason: null, contentType: 'image/jpeg', filename: 'fatura-41207.jpg', pages: null },
  intake: { status: 'needs_review', verdict: 'ok', reason: null, sourceChannel: 'photo', extractionModel: null, sha256: '90430b51d1d221bcdc66d641b1184d2041a71ab46c03aafb13bc6eab1b57458c', createdAt: at(28) },
  corrections: [{ revision: 2, kind: 'correction', path: 'lines[2].netPrice', label: 'Unit price, line 3', before: f(182, { as_printed: '182,00' }), after: f(812), reason: 'The 8 was read as a 1.', correctedBy: 'u1', correctedByName: 'Deniz Kaya', correctedAt: at(28, '10:02') }],
  money: { paperCurrency: 'TRY', houseCurrency: 'TRY' }, notes: [], failedRead: [],
})

export default {
  route: `/documents/${ID}`,
  now: '2026-09-28T19:05:00+03:00',
  api({ path, method, house }) {
    if (method !== 'GET') return undefined
    if (path === `/procurement/documents/${ID}/canonical`) return reading()
    if (path === `/procurement/documents/${ID}/line-mappings`) return { entries: [] }
    if (path === `/inventory/${house}`) return GOODS.slice(0, 8).map((g, i) => ({ id: `inv-${i + 1}`, wineName: g[1], wine_name: g[1], vintage: g[2], quantity: 24, unit: 'bottle', bottleSizeMl: 750 }))
    if (path === `/procurement/deliveries/${DELIVERY}`) {
      return { event: { id: DELIVERY, provider_id: 'v0', order_id: 'ord-2209', state: 'disputed', provenance: 'order', jurisdiction: 'TR', delivered_at: at(28, '08:40'), agreed_at: null, agreed_rule: null, verified_at: null, verified_by: null, lapsed_at: null, lapse_deemed: null, amended_at: null }, delivery }
    }
    if (path === `/procurement/deliveries/${DELIVERY}/proposals`) {
      return { proposals: [{ id: 'p1', delivery_id: DELIVERY, document_id: ID, line_no: 1, side: 'restaurant', reason: 'SHORT_SHIP', qty_proposed: 48, unit_price_proposed: null, money_at_risk: 4680, evidence: [], note: 'Four cases at the door, five on the invoice.', status: 'open', counters_proposal_id: null, proposed_by: 'u1', proposed_at: at(28, '10:20'), responded_at: null, responded_by: null }] }
    }
    return undefined
  },
}
