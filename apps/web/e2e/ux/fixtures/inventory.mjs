/** /inventory: a busy meyhane's cellar and stock room, in the shapes the gateway sends. */
const NOW = '2026-12-25T15:30:00Z'
const daysAgo = (n) => new Date(Date.parse(NOW) - n * 86400000).toISOString()

const zones = [
  ['z-cellar', 'Mahzen, alt kat', 420], ['z-bar', 'Bar arkası', 96], ['z-cold', 'Soğuk oda 2', null],
  ['z-dry', 'Kuru depo', 200], ['z-terrace', 'Teras servis dolabı', 48],
].map(([id, name, capacity]) => ({ id, name, capacity, currentCount: 40, color: '#1a5e6b', temperature: null, humidity: null }))

// name, producer, year, style, kind, live, shadow, par, a day, bottle price, cost, zones, counted days ago, extra
const G = [
  ['Yeni Rakı Âlâ 70 cl', 'Mey Diageo', null, null, 'spirit', 0, 0, 24, 6.4, 1850, 742.5, [], 2],
  ['Kavaklıdere Selection Öküzgözü Boğazkere', 'Kavaklıdere Şarapları', 2021, 'Red', 'wine', 0, 12, 18, 2.8, 1450, 512, [], 3],
  ['Doluca DLC Kalecik Karası Rosé', 'Doluca', 2023, 'Rosé', 'wine', 0, 0, 12, 1.1, 980, 344, [], 9],
  ['Efes Pilsen 50 cl', 'Anadolu Efes', null, null, 'beer', 18, 0, 120, 46, 190, 58.4, [['z-bar', 18]], 1],
  ['Tekirdağ Rakısı Altın Seri 100 cl', 'Mey Diageo', null, null, 'spirit', 3, 0, 12, 2.6, 2600, 1105, [['z-bar', 3]], 2],
  ['Urla Vourla Bornova Misketi Yarım Sek', 'Urla Şarapçılık', 2022, 'White', 'wine', 4, 6, 12, 1.4, 1280, 466, [['z-cold', 4]], 6],
  ['Suvla Sur Merlot Cabernet Sauvignon Petit Verdot', 'Suvla', 2020, 'Red', 'wine', 5, 0, 12, 0.9, 1650, 610, [['z-cellar', 5]], 11],
  ['Sarafin Fumé Blanc', 'Sarafin', 2022, 'White', 'wine', 7, 0, 10, 0.6, 1350, 498, [['z-cold', 7]], 11],
  ['Hanımeli zeytinyağı 5 L teneke', null, null, null, 'food', 1, 0, 4, 0.4, null, 1890, [['z-dry', 1]], 14, { uom: 'each' }],
  ['Chamlija Papaskarası', 'Chamlija', 2021, 'Red', 'wine', 24, 0, 12, 0.8, 1900, 702, [['z-cellar', 18], ['z-bar', 6]], 11],
  ['Kayra Vintage Öküzgözü Single Vineyard', 'Kayra', 2019, 'Red', 'wine', 16, 0, 12, 0.5, 2850, 1140, [['z-cellar', 16]], 28, { last: 1140, prev: 980 }],
  ['Pendore Boğazkere', 'Kavaklıdere Şarapları', 2020, 'Red', 'wine', 14, 0, 6, 0.3, 2950, 1210, [['z-cellar', 14]], 28],
  ['Corvus Karga Kuntra', 'Corvus', 2021, 'Red', 'wine', 9, 0, 6, 0.4, 1100, 389, [['z-cellar', 9]], 41],
  ['Paşaeli Yapıncak', 'Paşaeli', 2023, 'White', 'wine', 11, 0, 6, 0.4, 1420, 530, [['z-cold', 11]], 41],
  ['Likya Podalia Acıkara', 'Likya', 2020, 'Red', 'wine', 8, 0, 6, 0.2, 2200, 890, [['z-cellar', 8]], 41],
  ['Château Kalpak BBK Tekirdağ Şarköy', 'Château Kalpak', 2018, 'Red', 'wine', 6, 0, 4, 0.1, 4200, 1980, [['z-cellar', 6]], 67],
  ['Yedi Bilgeler Anaxagoras', 'Yedi Bilgeler', 2020, 'Red', 'wine', 13, 0, 6, 0.3, 1750, 655, [['z-cellar', 13]], 41],
  ['Arcadia Finesse Sauvignon Gris', 'Arcadia', 2022, 'White', 'wine', 10, 0, 6, 0.5, 1380, 501, [['z-cold', 10]], 11],
  ['Bomonti Filtresiz 50 cl', 'Anadolu Efes', null, null, 'beer', 144, 0, 96, 21, 210, 61.2, [['z-bar', 48], ['z-cold', 96]], 1],
  ['Uludağ Gazoz 25 cl', 'Uludağ İçecek', null, null, 'non_alcoholic', 210, 0, 96, 17, 95, 16.8, [['z-dry', 210]], 6],
  ['Beylerbeyi Göbek Rakısı 70 cl', 'Antalya Alkollü İçecek', null, null, 'spirit', 15, 0, 12, 1.2, 2100, 880, [['z-bar', 15]], 2],
  ['Prodom Shiraz Cabernet Franc', 'Prodom', 2019, 'Red', 'wine', 12, 0, 6, 0, 1980, 760, [['z-cellar', 12]], 95, { dead: true, sold: 74 }],
  ['Mozaik Mahrem', 'Mozaik', 2017, 'Red', 'wine', 5, 0, 3, 0, 3650, 1610, [['z-cellar', 5]], 95, { dead: true, sold: 112 }],
  ['Vinkara Yaşasın Blanc de Noirs Köpüklü', 'Vinkara', 2020, 'Sparkling', 'wine', 9, 0, 6, 0.2, 2400, 930, [['z-cold', 9]], null],
  ['Leona Bubble Pet-Nat', 'Leona', 2023, 'Sparkling', 'wine', 6, 0, null, 0.1, 1700, null, [['z-cold', 6]], null],
  ['Aperol 70 cl', 'Campari Group', null, null, 'spirit', 7, 0, 4, 0.6, null, 690, [['z-bar', 7]], 14],
  ['Campari 70 cl', 'Campari Group', null, null, 'spirit', 5, 0, 4, 0.4, null, 720, [['z-bar', 5]], 14],
  ['Gordon’s London Dry Gin 70 cl', 'Diageo', null, null, 'spirit', 6, 0, 4, 0.7, null, 655, [['z-bar', 6]], 14],
  ['Kaya tuzu, öğütülmemiş', null, null, null, 'food', 18000, 0, 5000, 420, null, 0.02, [['z-dry', 18000]], 14, { uom: 'g' }],
  ['Çanakkale domates salçası 4,3 kg', null, null, null, 'food', 9, 0, 6, 0.7, null, 265, [['z-dry', 9]], 14, { uom: 'each' }],
  ['Kâğıt peçete, 40×40 çift kat', null, null, null, 'supply', 46, 0, 20, 3.1, null, 74, [['z-dry', 46]], 30, { uom: 'each' }],
  ['Barbare Prestige', 'Barbare', 2018, 'Red', 'wine', 0, 0, 3, null, 2700, null, [], null, { never: true }],
  ['Nif Bağları Nero d’Avola', 'Nif Bağları', 2021, 'Red', 'wine', null, null, 6, null, 1250, null, null, 41],
  ['Şişe suyu, cam 75 cl', 'Sırma', null, null, 'non_alcoholic', 260, 0, 144, 38, 120, 14.5, [['z-dry', 180], ['z-terrace', 80]], 6],
]
export const goods = G.map(([name, producer, year, style, kind, live, shadow, par, pace, price, cost, at, counted, x = {}], i) => {
  const id = `00000000-0000-4000-8000-0000000002${String(i).padStart(2, '0')}`
  const own = kind === 'food' || kind === 'supply'
  return {
    id, wineId: own ? null : `00000000-0000-4000-8000-0000000003${String(i).padStart(2, '0')}`,
    wineName: own ? null : name, display_name: own ? name : null, item_kind: own ? kind : null, itemKind: own ? kind : null, kind: own ? kind : undefined, uom: x.uom ?? null,
    wineProducer: producer, wineVintage: year, libraryType: style, libraryKind: own ? null : kind, libraryGrape: null, libraryProducer: producer, libraryVintage: year, libraryDisplayName: own ? null : name,
    stockLive: live, shadowStock: shadow, thresholdMin: par, thresholdMax: par ? par * 2 : null,
    bottleSizeMl: own ? null : 750, menuPriceBottle: price, menuPriceGlass: kind === 'wine' && price && price < 1500 ? Math.round(price / 5) : null, pourSizeMl: 150,
    wac: cost, costProvenance: cost ? 'invoice' : null, rollupReadable: live !== null, lotLiveQty: live, openMl: i === 9 ? 420 : 0, analyticsReadable: true,
    velocityPerDay: pace, daysOfCover: pace ? live / pace : null, reorderPoint: par, abcClass: i < 6 ? 'A' : i < 16 ? 'B' : 'C',
    deadStock: x.dead === true, daysSinceSale: x.sold ?? 1, usageSource: pace ? 'sales' : null, usageSince: daysAgo(30), usageUntil: NOW, usageQty: pace ? Math.round(pace * 30) : null,
    settledCostsReadable: true, lastSettledCost: x.last ?? cost, previousSettledCost: x.prev ?? cost, settledCostTaxBasis: 'net',
    lastCountedAt: counted === null ? null : daysAgo(counted), neverMoved: x.never === true, is_active: true,
    locationsReadable: at !== null, locations: (at ?? []).map(([locationId, qty]) => ({ locationId, qty })), storage_location_id: at?.[0]?.[0] ?? null,
    providerId: null, providerName: null,
  }
})
const dishNames = ['Kalamar tava', 'Atom', 'Haydari', 'Negroni', 'Aperol Spritz', 'Kuzu tandır']
const useCounts = {
  counts: Object.fromEntries(goods.map((g, i) => [g.id, i === 8 ? 14 : i === 28 ? 31 : i >= 25 && i <= 27 ? 2 : i % 4 === 0 ? 1 : 0])),
  recipes: Object.fromEntries(dishNames.map((n, i) => [`r${i}`, n])),
  usedBy: Object.fromEntries(goods.filter((_, i) => i % 4 === 0).map((g, i) => [g.id, [`r${i % 6}`]])),
}
const advised = (price, unitCost, kind) => price === null ? null : ({ kind, state: 'on_target', price, unitCost, currentMarginPct: 62, targetPct: 65, bandPct: 5, advisedPrice: null, gapPct: null, sentence: 'On target.', locked: null })
const insight = (sentence, category, score, entity) => ({ sentence, category, score, candidate_key: `inv.${score}`, entity_key: entity, entity_label: entity, effect_pct: null, z_score: null })

export const low = (g) => g.stockLive !== null && g.stockLive < (g.thresholdMin ?? 0)
/** The reads of the stock and of what hangs on it, for every page in this lane. */
export function api({ path, method, house }) {
  if (method !== 'GET') return undefined
  if (path === `/inventory/${house}`) return goods
  if (path === `/inventory/${house}/low-stock`) return goods.filter(low)
  if (path === `/inventory/${house}/use-counts`) return useCounts
  if (path === `/inventory/${house}/nutrition/coverage`) return { recordedItemIds: goods.slice(0, 7).map((g) => g.id), houseItems: 4 }
  if (path === `/storage-locations/${house}`) return zones
  if (path === `/storage-locations/${house}/mappings`) return []
  if (path === '/pricing/advice') {
    return {
      restaurantId: house, generatedAt: NOW, target: { bottlePct: 65, glassPct: 70, bandPct: 5, set: true, pourConfirmed: true, pourMl: 150 },
      wines: goods.filter((g) => g.wineId).map((g, i) => ({
        inventoryId: g.id, wineName: g.wineName, costBasis: 'wac', costBasisLabel: 'average cost', bottleCost: g.wac,
        bottle: i % 7 === 3 && g.menuPriceBottle ? { ...advised(g.menuPriceBottle, g.wac, 'bottle'), state: 'raise', advisedPrice: Math.round(g.menuPriceBottle * 1.12), gapPct: -11, sentence: 'Raise the bottle price to reach your target.' } : advised(g.menuPriceBottle, g.wac, 'bottle'),
        glass: advised(g.menuPriceGlass, g.wac ? g.wac / 5 : null, 'glass'), pour: { ml: 150, source: 'house' },
      })),
      counts: { no_target: 0, pour_unconfirmed: 0, no_price: 0, no_cost: 2, on_target: 24, raise: 4, lower: 0 }, locks: { readable: true, reason: null, held: 0 },
    }
  }
  if (path === '/procurement/documents/count') return { count: 7 }
  if (path === '/procurement/items-to-name') {
    return { viewer: { mayName: true, mayNameReason: null }, deliveries: [
      { orderId: 'o-1', orderNumber: 'SP-2026-0418', why: 'no_item', bottlesResolved: 12, orderInventoryId: null, raisedAt: daysAgo(1) },
      { orderId: 'o-2', orderNumber: 'SP-2026-0421', why: 'zero_bottles', bottlesResolved: 0, orderInventoryId: goods[1].id, raisedAt: daysAgo(0) },
    ] }
  }
  if (path.startsWith('/pos-hub/unresolved/')) return { restaurant_id: house, summary: { open_lines: 23, distinct_items: 6, unmapped: 5, no_sale_volume: 1, qty_total: 41, revenue_total: 9870, truncated: false }, items: [] }
  if (path === `/recipes/${house}/drinks/loose-lines`) return { lineCount: 9, dishCount: 4, groups: [['süzme yoğurt', 3], ['dereotu', 2]].map(([label, dishCount]) => ({ key: label, label, lines: [], dishCount, drinkCount: 0, proposed: null, sameName: 0 })), dishes: [] }
  if (path === '/inventory/research') return { items: [] }
  if (path === '/goods-imports') return { sheets: [{ id: 's1', fileName: 'mahzen-listesi-kasim.csv', createdAt: daysAgo(3), goods: 31, names: goods.slice(9, 12).map((g) => g.wineName), takenBackAt: null, removed: 0 }] }
  if (path === `/recipes/${house}/dishes`) return [{ id: 'd-made', name: 'Ev yapımı nar ekşisi', section: 'Hazırlık', price: null, madeBatch: { qtyBase: 2000, baseUnit: 'ml' } }]
  if (path.startsWith('/analytics/insights/')) {
    return { restaurantId: house, source: 'stored', suppressionsReadable: true, personalSnoozesReadable: true, insights: [
      insight('Efes Pilsen 50 cl sells fastest on Friday, and Friday starts with 18 on hand.', 'inventory', 92, goods[3].id),
      insight('Prodom Shiraz Cabernet Franc has not sold for 74 days.', 'risk', 71, goods[21].id),
    ] }
  }
  return undefined
}
export { NOW, daysAgo, zones }
export default { route: '/inventory', now: NOW, api, ready: 'text=Yeni Rakı Âlâ 70 cl' }
