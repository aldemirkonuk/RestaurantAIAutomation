/**
 * A busy meyhane's drinks: 500 library wines (the read's own cap), 74 of them in
 * the building, and the house's beer, whiskey, spirits and cocktail records.
 * The other cellar.* fixtures take their answers from here.
 */
const id = (n, block = 1) => `${String(block).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`
const pick = (list, n) => list[n % list.length]
const day = (n) => new Date(Date.UTC(2026, 11, 24, 18, 30) - n * 864e5).toISOString()

const MAKERS = [
  ['Kavaklıdere', 'Ankara', 'Türkiye'], ['Doluca', 'Trakya', 'Türkiye'], ['Sevilen İsabey Bağevi', 'İzmir', 'Türkiye'], ['Kayra Vintage', 'Elazığ', 'Türkiye'],
  ['Urla Şarapçılık', 'Urla', 'Türkiye'], ['Paşaeli', 'Çanakkale', 'Türkiye'], ['Chamlija', 'Kırklareli', 'Türkiye'], ['Suvla', 'Eceabat, Gelibolu Yarımadası', 'Türkiye'],
  ['Domaine de la Romanée-Saint-Vivant Père et Fils', 'Burgundy', 'France'], ['Marchesi Antinori', 'Tuscany', 'Italy'], ['Bodegas Marqués de Riscal', 'Rioja', 'Spain'], ['Weingut Dr. Loosen', 'Mosel', 'Germany'],
]
const CUVEES = [
  ['Ancyra Kalecik Karası', 'Kalecik Karası', 'red'], ['Prestige Öküzgözü-Boğazkere', 'Öküzgözü, Boğazkere', 'red'], ['Côtes d’Avanos Narince-Chardonnay', 'Narince, Chardonnay', 'white'],
  ['Nev’î Emir', 'Emir', 'white'], ['Egeo Rosé', 'Çalkarası', 'rose'], ['Sultaniye Bornova Misketi Yarı Tatlı', 'Bornova Misketi', 'dessert'],
  ['Papaskarası Tek Bağ Rezerv', 'Papaskarası', 'red'], ['Altınköpük Brut', 'Emir', 'sparkling'], ['Buzbağ Klasik', 'Öküzgözü, Boğazkere', 'red'],
  ['K2 Çakmak Bağı Sınırlı Üretim Cabernet Franc', 'Cabernet Franc', 'red'], ['Vourla', 'Boğazkere, Merlot, Syrah', 'red'],
]
export const wines = Array.from({ length: 500 }, (_, i) => {
  const [producer, region, country] = pick(MAKERS, i * 7), [cuvee, grape, category] = pick(CUVEES, i)
  const vintage = i % 9 === 0 ? null : 2012 + (i % 12)
  return {
    id: id(i + 1), name: cuvee, houseOwn: false, displayName: `${producer} ${cuvee}`, producer, vintage, price: i % 6 === 0 ? 0 : 320 + (i * 37) % 2400,
    category, region, country, appellation: i % 4 ? null : region, grapeVariety: grape, bottleSizeMl: i % 40 === 5 ? 1500 : 750, bottleSizeOz: 25.4,
    description: i % 5 === 0 ? 'Tek bağdan, elle toplanmış. On iki ay Fransız meşesinde dinlendirildi.' : null, tastingNotes: null, pairingNotes: i % 5 === 0 ? 'Kuzu tandır, eski kaşar.' : null,
    createdAt: day(90), updatedAt: day(1), beverageKind: 'wine', classificationStatus: 'classified',
    provenance: { tier: 2, reviewStatus: 'pending', knowledge: i % 5 ? 'inferred' : 'known', fieldConfidences: {}, observedAt: day(90) },
    structure: i % 3 ? { body: 'medium', acidity: 'medium-high', tannins: 'medium', sweetness: 'dry', primaryAromas: ['red cherry', 'strawberry', 'spice'], servingTempCelsius: 16, glassType: 'Burgundy', decantingRecommended: false, agingPotentialYears: 10 } : {},
  }
})
const vendors = ['Mey Diageo Dağıtım A.Ş.', 'Kavaklıdere İzmir Bölge Bayii', 'Ege Şarap ve Alkollü İçkiler Pazarlama Ltd. Şti.', 'Anadolu Efes Alsancak Deposu', 'Metro Gross Market']
export const inventory = Array.from({ length: 86 }, (_, i) => {
  const w = i < 74 ? wines[i * 6 + 1] : null
  const other = ['Yeni Rakı 70 cl', 'Tekirdağ Rakısı Altın Seri', 'Efes Pilsen 50 cl fıçı', 'Bomonti Filtresiz', 'Jameson', 'Gordon’s London Dry Gin']
  return {
    id: id(i + 1, 2), restaurantId: 'house', wineId: w?.id ?? null, wineName: w?.displayName ?? pick(other, i), itemType: w ? 'wine' : 'spirit',
    stockLive: i % 13 === 0 ? 0 : (i * 5) % 31 + 1, stockShadow: null, thresholdMin: i % 7 === 0 ? null : 6 + (i % 3) * 6, thresholdMax: null,
    providerId: id(i % 5 + 1, 3), providerName: pick(vendors, i), lastCountedAt: i % 8 === 0 ? null : day(i % 40), glassesPerBottle: 5,
    menuPriceGlass: i % 3 === 0 ? 240 + i : null, menuPriceBottle: i % 5 === 0 ? null : 980 + i * 35, velocityPerDay: i % 4 === 0 ? null : (i % 9) / 3, daysSinceSale: i % 12, analyticsReadable: i % 17 !== 0,
  }
})
const providers = vendors.map((name, i) => ({ id: id(i + 1, 3), name, status: 'active' }))

const BEERS = [
  ['Efes Pilsen fıçı 50 cl', 'Anadolu Efes'], ['Bomonti Filtresiz 33 cl', 'Anadolu Efes'], ['Tuborg Gold fıçı', 'Türk Tuborg'], ['Tuborg Amber', 'Türk Tuborg'], ['Gara Guzu Blonde Ale', 'Gara Guzu Brewery, Muğla'],
  ['Pera Çiftlik Bira Sorumlu Yudum IPA', 'Pera'], ['Weihenstephaner Hefeweissbier', 'Bayerische Staatsbrauerei Weihenstephan'], ['Erdinger Dunkel', 'Erdinger Weißbräu'], ['Chimay Bleue', 'Bières de Chimay'], ['Guinness Draught', 'Guinness'],
]
const WHISKEYS = [
  ['Jameson', 'Irish Distillers'], ['Chivas Regal 12 Yıl', 'Chivas Brothers'], ['Johnnie Walker Black Label', 'Diageo'], ['Lagavulin 16', 'Lagavulin'], ['Maker’s Mark', 'Beam Suntory'], ['Woodford Reserve Distiller’s Select', 'Brown-Forman'],
  ['The Macallan Double Cask 12 Years Old', 'The Macallan'], ['Nikka From the Barrel', 'Nikka'], ['Bulleit Bourbon', 'Bulleit'], ['Talisker Storm', 'Talisker'],
]
const SPIRITS = [
  ['Yeni Rakı 70 cl', 'Mey Diageo'], ['Tekirdağ Rakısı Altın Seri', 'Mey Diageo'], ['Beylerbeyi Göbek Rakısı', 'Antalya Alkollü İçecek'], ['Efe Rakı Yaş Üzüm', 'Efe'], ['Sarı Zeybek Fıçıda Dinlendirilmiş', 'Allied Domecq'], ['Gordon’s London Dry Gin', 'Gordon’s'],
  ['Hendrick’s Gin', 'William Grant & Sons'], ['Absolut Vodka', 'Absolut'], ['Patrón Silver', 'Patrón'], ['Havana Club Añejo 7 Años', 'Havana Club'],
]
/** One register: 34 lines of the house's own, 120 more the shared catalogue holds. */
export function register(which, names, types, over = {}) {
  const rows = Array.from({ length: 154 }, (_, i) => {
    const [name, producer] = pick(names, i), ours = i < 34, n = i < 10 ? '' : ` ${1 + Math.floor(i / 10)}`
    const books = ours ? ['menu', 'invoice', 'order', 'quote', 'pos'].filter((_, b) => (i + b) % 3 !== 0 || b === 0) : []
    const has = (b) => books.includes(b)
    return {
      key: id(i + 1, 4), name: name + n, producer: i % 11 === 0 ? null : producer,
      catalogue: ours && i % 5 === 4 ? null : { id: id(i + 1, 5), beverageType: pick(types, i), country: pick(['Türkiye', 'Germany', 'Belgium', 'Ireland', 'Unknown'], i), region: i % 3 ? null : 'İzmir', abvPct: i % 2 ? 5 : null, volumeMl: i % 2 ? 500 : null, packageFormat: null, priceReference: 8, matchedBy: ours ? (i % 6 === 0 ? 'contains' : 'exact') : null },
      house: !ours ? null : {
        books, firstSeen: day(200 + i),
        onMenu: { lines: 1, bottlePrice: i % 7 ? 180 + i * 12 : null, glassPrice: i % 7 ? null : 95, sections: ['Fıçı ve şişe'] },
        bought: has('invoice') ? { lines: 4, doorChecked: i % 8 === 1 ? 1 : 0, first: day(180), firstDoorChecked: false, last: day(i), lastDoorChecked: i % 8 === 1, bottles: 24 * (i + 1), paidTotal: 2150.5 * (i + 1), lastUnitPrice: 74.5, lastFrom: pick(vendors, i) } : null,
        ordered: has('order') ? { lines: 3, lastAt: day(i + 2), lastPrice: 74.5, lastFrom: pick(vendors, i) } : null,
        quoted: has('quote') ? { count: 2, lastAt: day(i + 9), lastPrice: 71.9, lastSource: 'email', lastFrom: pick(vendors, i + 1) } : null,
        poured: has('pos') ? { lines: 40, qty: 12 * (i + 1), revenue: 2280 * (i + 1), firstAt: day(170), lastAt: day(i % 6) } : null,
      },
    }
  })
  return {
    restaurantId: 'house', register: which, rows, counts: { total: 154, houseRows: 34, matched: 27, matchedLoosely: 6, catalogueOnly: 120 },
    catalogue: { readable: true, reason: null, rows: 400, truncated: true, limit: 400, matchedTypes: types, servedByThisTable: true },
    house: { readable: true, reason: null, rows: 34, truncated: false, limit: 600 },
    stocking: { available: false, decision: 'OD-113', reason: 'Nothing in this register can be counted into the cellar yet. The cellar keeps stock only for wines in the wine library, so a keg, a bottle of rye and a case of cola have no stock row to write to. How they would get one is not decided yet, so adding to inventory is withheld rather than faked.' },
    scopeNote: "Rows with a record are this house's own, read from its menu, invoices, the prices checked at its door, orders, quotes and till. Rows without one are the shared reference catalogue (public.beverages has no restaurant_id) and belong to nobody.",
    unregistered: [{ label: 'Şalgam suyu acılı', books: ['menu'] }, { label: 'Boza', books: ['menu', 'pos'] }], ...over,
  }
}
const REGISTERS = {
  beer: () => register('beer', BEERS, ['beer', 'ale', 'lager']),
  whiskey: () => register('whiskey', WHISKEYS, ['whiskey', 'bourbon']),
  spirits: () => register('spirits', SPIRITS, ['spirit', 'gin', 'vodka', 'rum']),
  non_alcoholic: () => register('non_alcoholic', [['Ev yapımı limonata', 'Mutfak'], ['Uludağ Gazoz', 'Uludağ']], ['non_alcoholic']),
  cocktails: () => register('cocktails', [['Rakılı Negroni', 'Bar'], ['Fesleğenli Smash', 'Bar'], ['Zeytinyağlı Martini', 'Bar']], ['cocktail'], { stocking: { available: false, decision: 'OD-113', reason: 'A cocktail is poured from other bottles, so it has no stock of its own.' } }),
}

const BASIS = 'Read off this house’s own cellar and its current menu, and confirmed by an owner on 4 September 2026.'
const readout = (which, carried, inventoryRows, menuRows, catalogueRows, over = {}) => ({ id: which, carried, decidedBy: carried ? 'confirmed' : 'inferred', confidence: 'high', basis: BASIS, evidence: { inventoryRows, menuRows, catalogueRows, nameOnly: false, ...(which === 'cocktails' ? { listRows: 24 } : {}) }, needsEvidence: false, strandedItems: 0, ...over })
export const registers = {
  restaurantId: 'house',
  registers: [
    readout('wines', true, 74, 61, 4404), readout('beer', true, 4, 18, 129), readout('whiskey', true, 3, 22, 312), readout('spirits', true, 5, 34, 1082), readout('cocktails', true, 0, 24, 0),
    readout('non_alcoholic', true, 0, 0, 38, { needsEvidence: true }), readout('soft_drinks', false, 0, 3, 0, { strandedItems: 3 }),
  ],
  menuLines: { read: 214, placed: 203, notPlaced: 11, currentMenus: 1 }, carried: ['wines', 'beer', 'whiskey', 'spirits', 'cocktails', 'non_alcoholic'], decidedBy: 'mixed', awaitingConfirmation: false, needsEvidence: ['non_alcoholic'], stranded: ['soft_drinks'],
  sources: Object.fromEntries(['answers', 'inventory', 'menu', 'cocktails', 'catalogue'].map((k) => [k, { readable: true, reason: null, rows: 7 }])), unmappedKinds: {}, unmappedCatalogueTypes: { sake: 39, cider: 4 },
}
const zone = (i, name, confirmed) => ({ id: id(i, 6), name, zone: 'cellar', section: null, capacityBottles: i % 2 ? 240 : null, itemsAssigned: i === 4 ? null : i * 9, confirmedAt: confirmed ? day(30) : null, confirmedBy: null, provenance: confirmed ? 'confirmed' : 'unconfirmed' })
const zones = {
  restaurantId: 'house', confirmed: [zone(1, 'Alt kat mahzen', true), zone(2, 'Bar arkası dolap', true), zone(3, 'Teras barı buzdolabı', true), zone(4, 'Asma kat raf 2', true)], unconfirmed: [zone(5, 'Zone B', false), zone(6, 'Walk-in 2', false)],
  counts: { confirmed: 4, unconfirmed: 2, total: 6 }, readable: true, reason: null, confirmable: true,
  scopeNote: "A zone is drawn on the floor only once somebody in this house has confirmed its name. Every row here was written by a seeder or an import until a manager says otherwise, so an unconfirmed zone is counted in words and never drawn as a room. Capacity is the row's own figure; what is in it is counted from the inventory rows assigned to it, not from the zone's own stored occupancy figure, which disagrees with them.",
}

const DRINKS = ['Rakılı Negroni', 'Fesleğenli Smash', 'Zeytinyağlı Martini', 'Nar Ekşili Whiskey Sour', 'Ege Spritz', 'Lavantalı Gin Fizz', 'Old Fashioned', 'Kavun Margarita', 'Bergamotlu Highball', 'Sakızlı Daiquiri', 'Dut Mule', 'Kahveli Espresso Martini']
const cocktails = Array.from({ length: 24 }, (_, i) => ({
  id: id(i + 1, 7), name: DRINKS[i % 12] + (i > 11 ? ' (Terrace, summer list)' : ''), display_name: null, menu_section: pick(['İmza kokteyller', 'Klasikler', 'Aperitif'], i), method: pick(['Stirred', 'Shaken', 'Built in the glass'], i), glass: pick(['Rocks', 'Coupe', 'Highball'], i),
  garnish: i % 5 ? 'Orange peel, dehydrated' : null, price: i % 8 === 3 ? null : 360 + i * 15, description: i % 4 ? null : 'Tekirdağ rakısı, kırmızı vermut ve Campari.', created_at: day(60 + i),
}))
const FOURTEEN = ['gluten', 'crustaceans', 'eggs', 'fish', 'peanuts', 'soy', 'milk', 'nuts', 'celery', 'mustard', 'sesame', 'sulphites', 'lupin', 'molluscs']
const figures = {
  costsUnread: false, goodsUnread: false,
  drinks: cocktails.map((c, i) => ({
    cocktailId: c.id, price: c.price, hasRecipe: i % 6 !== 5, yieldServes: 1, lineCount: 4,
    cost: i % 6 === 5 ? null : { perServe: i % 7 === 2 ? null : 62 + i * 4, perServeExact: i % 7 === 2 ? null : 62.4 + i * 4, priced: i % 7 === 2 ? 2 : 4, of: 4, complete: i % 7 !== 2, partial: 0 },
    allergens: i % 6 === 5 ? null : { readable: true, status: Object.fromEntries(FOURTEEN.map((a, n) => [a, a === 'sulphites' && i % 3 === 0 ? 'contains' : n % 5 === i % 5 ? 'not_stated' : 'free'])), unstatedBy: i % 5 ? ['Campari', 'Sakız likörü'] : [] },
    goods: [{ inventoryId: id(75, 2), name: 'Yeni Rakı 70 cl', via: null, gone: null }, { inventoryId: id(80, 2), name: 'Gordon’s London Dry Gin', via: null, gone: i === 4 ? 'archived' : null }],
  })),
}
const sold = {
  readable: true, zone: 'Europe/Istanbul', from: '2026-11-25', to: '2026-12-24', buttons: 22, retiredSold: 6, source: 'pos_checks', totals: { sold: 1893, given: 41, unreadLines: 3 },
  drinks: Object.fromEntries(cocktails.map((c, i) => [c.id, { sold: i % 9 === 8 ? 0 : 160 - i * 6, given: i % 5, unreadLines: i === 2 ? 3 : 0, added: '2026-09-20', recent: [['2026-12-24', 5, 0, 0], ['2026-12-23', 7, 1, 0]], buttons: i % 9 === 8 ? 0 : 1 }])),
}
const menuClass = {
  readable: true, from: '2026-11-25', to: '2026-12-24', drinks: 22, sold: 1893, popularAt: 0.032, marginAt: 290, taxSaid: 'Of the price as your list has it; whether that price includes tax is not recorded.', unreadLines: 3, source: 'pos_checks',
  rows: cocktails.map((c, i) => ({ cocktailId: c.id, name: c.name, sold: 160 - i * 6, share: 0.05, popular: i < 12, margin: i % 7 === 2 ? null : 300 + i, cls: i % 7 === 2 ? null : pick(['star', 'plowhorse', 'puzzle', 'dog'], i), notClassed: i % 7 === 2 ? 'Its recipe cost is not complete.' : null })),
}
const loose = {
  lineCount: 7, drinkCount: 4, groups: [{ key: 'campari', label: 'Campari', lines: [0, 1, 2, 3].map((n) => ({ cocktailId: cocktails[n].id, index: 1, baseUnit: 'ml10' })), drinkCount: 4, proposed: null, sameName: 0 }, { key: 'sakiz', label: 'Sakız likörü', lines: [4, 5, 6].map((n) => ({ cocktailId: cocktails[n].id, index: 2, baseUnit: 'ml10' })), drinkCount: 3, proposed: null, sameName: 0 }],
  drinks: [],
}
const pouredVsCounted = {
  goods: ['Yeni Rakı 70 cl', 'Gordon’s London Dry Gin', 'Jameson'].map((name, i) => ({ inventoryId: id(75 + i, 2), name, uom: 'bottle', withheld: i === 2 ? 'few_counts' : null, byTheGlass: false, dishes: 0, waiting: 0, since: '2026-12-01', until: '2026-12-22', countedUse: i === 2 ? null : 18, sold: i === 2 ? null : 14, voidedBack: 0, wasted: 0, comped: 1, booked: i === 2 ? null : 15, gap: i === 2 ? null : 3 - i, unitCost: 910, costBasis: 'invoice_lot_wac', gapCost: i === 2 ? null : (3 - i) * 910, byDrink: [{ cocktailId: cocktails[0].id, name: cocktails[0].name, qty: 8 }] })),
}

/** Every read a page of the cellar makes, whichever register it opens. */
export function answer({ path, method, house }) {
  if (method !== 'GET') return undefined
  const at = (p) => path === p.replace(':h', house)
  if (at('/wines')) return wines
  if (at('/wines/count')) return { total: 4404 }
  if (at('/inventory/:h')) return inventory
  if (path.startsWith('/providers') && path.endsWith('/recommended')) return { primary: providers[1], alternatives: [providers[2]] }
  if (at('/providers')) return providers
  if (at('/cellar/:h/registers')) return registers
  if (at('/cellar/:h/registers/unplaced')) return { restaurantId: house, read: 214, lines: [] }
  if (at('/cellar/:h/settings')) return { restaurantId: house, holdCeremony: 'hold', holdCeremonyConfigured: true, gazetteerMeasures: ['bottles', 'titles', 'par', 'offbook', 'parUnset', 'registers'], gazetteerMeasuresConfigured: true, setBy: null, setAt: null, readable: true, readError: null }
  if (at('/cellar/:h/zones')) return zones
  const reg = path.match(/^\/beverages\/[^/]+\/registers\/(\w+)$/)
  if (reg && REGISTERS[reg[1]]) return REGISTERS[reg[1]]()
  if (at('/cocktails/:h')) return { rows: cocktails, count: 24, truncated: false, referenceRows: 312, recipesAvailable: false, scopeNote: 'Every row here is this house’s own cocktail list.' }
  if (at('/recipes/:h/drinks/figures')) return figures
  if (at('/recipes/:h/cocktails/sold')) return sold
  if (at('/recipes/:h/drinks/menu-class')) return menuClass
  if (at('/recipes/:h/drinks/loose-lines')) return loose
  if (at('/recipes/:h/drinks/poured-vs-counted')) return pouredVsCounted
  if (at('/recipes/:h/drinks/from-menu')) return { currentMenus: 1, drinks: [{ name: 'İncirli Boulevardier', section: 'Klasikler', price: 420, pricesDiffer: false }, { name: 'Tarçınlı Penicillin', section: 'İmza kokteyller', price: null, pricesDiffer: true }] }
  if (at('/recipes/:h/menu-prices')) return { amountsWithheld: false, currentMenus: 1, dishes: [], drinks: cocktails.map((c, i) => ({ cocktailId: c.id, menu: i % 6 === 1 ? { found: 'none' } : { found: 'one', prices: [i % 4 ? c.price ?? 390 : 410], agrees: i % 4 !== 0 } })) }
  return undefined
}

export default { route: '/cellar', now: '2026-12-24T21:30:00+03:00', api: answer }
