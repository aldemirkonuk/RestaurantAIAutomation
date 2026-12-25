/** /menu on a busy evening: 90 lines, till gaps, blanks, sold-out marks, six kept menus and nine locked prices. */
const NOW = '2026-12-16T18:40:00+03:00'
export const CURRENT = '1c0c6a52-51a6-4b0e-9a55-3f1a2b3c4d01'
export const DRAFT = '1c0c6a52-51a6-4b0e-9a55-3f1a2b3c4d02'

// name | producer | region | vintage | glass | bottle
const DRINKS = {
  sparkling: [
    ['Yaşasın Blanc de Blancs', 'Kavaklıdere', 'Kapadokya', '2020', 420, 1950],
    ['Vinkara Yaşasın Kalecik Karası Rosé Brut Nature Méthode Traditionnelle', 'Vinkara', 'Kalecik, Ankara', '2019', null, 2150],
    ['Prosecco Extra Dry Millesimato', 'Bottega', 'Veneto', '2023', 390, 1750],
    ['Moët & Chandon Impérial Brut', 'Moët & Chandon', 'Champagne', null, null, 6900],
  ],
  white: [
    ['Narince Reserve', 'Vinkara', 'Tokat', '2022', 380, 1680],
    ['Emir', 'Turasan', 'Nevşehir, Kapadokya', '2023', 290, 1290],
    ['Egeo Sauvignon Blanc', 'Kavaklıdere', 'Ege', '2023', 350, 1590],
    ['Kav Narince', 'Doluca', 'Tokat', '2022', 360, 1620],
    ['Bornova Misketi', 'Urla Şarapçılık', 'Urla, İzmir', '2023', 340, 1540],
    ['Chardonnay Signium', 'Doluca', 'Trakya', '2021', null, 2380],
    ['Sidus Yapıncak', 'Suvla', 'Eceabat, Gelibolu', '2022', 330, 1480],
    ['Chablis Premier Cru Montmains', 'Domaine William Fèvre', 'Bourgogne', '2021', null, null],
  ],
  rose: [
    ['Kalecik Karası Rosé', 'Vinkara', 'Kalecik, Ankara', '2023', 310, 1390],
    ['Lâl', 'Kavaklıdere', 'Denizli', '2023', 270, 1190],
    ['Rosé de Bodrum', 'Garova', 'Bodrum', '2023', 320, 1430],
    ['Blush', 'Suvla', 'Eceabat, Gelibolu', '2023', 300, 1340],
  ],
  red: [
    ['Öküzgözü Boğazkere Kırmızı', 'Kavaklıdere Selection', 'Elazığ, Diyarbakır', '2020', 460, 2090],
    ['Kalecik Karası Reserve', 'Vinkara', 'Kalecik, Ankara', '2019', 440, 1980],
    ['Karma Cabernet Sauvignon Öküzgözü', 'Doluca', 'Trakya, Elazığ', '2020', 400, 1820],
    ['Urla Karası', 'Urla Şarapçılık', 'Urla, İzmir', '2019', null, 2650],
    ['Tempus', 'Urla Şarapçılık', 'Urla, İzmir', '2018', null, 3400],
    ['Sur Kırmızı', 'Suvla', 'Eceabat, Gelibolu', '2018', null, 2980],
    ['Papaskarası', 'Chamlija', 'Kırklareli', '2021', 420, 1890],
    ['Boğazkere Premium', 'Kayra Vintage', 'Diyarbakır', '2018', null, 2750],
    ['Merlot', 'Sevilen', 'Güney, Denizli', '2021', 320, 1450],
    ['Shiraz Nodus', 'Sevilen', 'Güney, Denizli', '2020', null, 1950],
    ['Syrah Kırmızı', 'Büyülübağ', 'Avşa Adası', '2019', null, 2280],
    ['Cabernet Franc', 'Paşaeli', 'Kaynaklar, İzmir', '2020', 430, 1940],
    ['Barolo Serralunga d’Alba', 'Fontanafredda', 'Piemonte', '2017', null, 7800],
    ['Rioja Gran Reserva 904', 'La Rioja Alta', 'Rioja', '2015', null, 8900],
  ],
  spirit: [
    ['Yeni Rakı Âlâ 70 cl', 'Mey', null, null, 180, 2650],
    ['Tekirdağ Rakısı Altın Seri 70 cl', 'Mey', null, null, 190, 2790],
    ['Beylerbeyi Göbek Rakısı 70 cl', 'Sarper', null, null, 230, 3350],
    ['Efe Göbek Rakısı 70 cl', 'Elda', null, null, 210, 3100],
    ['Kulüp Rakı 70 cl', 'Mey', null, null, 185, 2700],
    ['Yeni Rakı Uzun Demleme 100 cl', 'Mey', null, null, null, 3650],
  ],
  cocktail: [
    ['Kordon Spritz', null, null, null, 380, null],
    ['Nar Ekşili Negroni', null, null, null, 420, null],
    ['Rakı Sour', null, null, null, 390, null],
    ['Bergamot Gin Tonic', null, null, null, 400, null],
    ['Limon Çiçeği Martini', null, null, null, 410, null],
    ['Mastika Mule', null, null, null, 395, null],
  ],
  beer: [
    ['Efes Pilsen 50 cl', 'Anadolu Efes', null, null, null, 170],
    ['Bomonti Filtresiz 50 cl', 'Anadolu Efes', null, null, null, 185],
    ['Gara Guzu Amber Ale 33 cl', 'Gara Guzu', 'Muğla', null, null, 240],
    ['Pablo IPA 33 cl', 'Pablo', 'İzmir', null, null, 250],
  ],
  'soft drink': [
    ['Ev yapımı limonata', null, null, null, 110, null],
    ['Şalgam suyu (acılı)', 'Doğanay', 'Adana', null, 70, null],
    ['Ayran', null, null, null, 60, null],
    ['Taze sıkılmış portakal suyu', null, null, null, 140, null],
    ['Maden suyu 20 cl', 'Kızılay', 'Afyon', null, null, 55],
    ['Su 75 cl', null, null, null, null, 60],
  ],
}
const DISHES = {
  'Soğuk mezeler': [
    ['Haydari', 160], ['Şakşuka', 170], ['Atom (acılı süzme yoğurt)', 165], ['Girit ezmesi', 190], ['Lakerda', 340], ['Deniz börülcesi', 180], ['Fava', 165],
    ['Köz patlıcan salatası', 175], ['Topik', 195], ['Muhammara', 175], ['Humus, pastırmalı', 220], ['Çerkez tavuğu', 210], ['Zeytinyağlı enginar kalbi, taze bakla ve dereotu ile', 260],
  ],
  'Ara sıcaklar': [
    ['Kalamar tava, tarator', 420], ['Karides güveç, tereyağlı', 480], ['Paçanga böreği', 260], ['Izgara ahtapot', 620], ['Arnavut ciğeri', 340], ['Midye dolma (12 adet)', 240], ['Hellim ızgara', 260], ['Yaprak ciğer', 350],
  ],
  'Izgara ve balık': [
    ['Levrek ızgara', 690], ['Çupra ızgara', 680], ['Lüfer (mevsiminde)', null], ['Kuzu pirzola', 890], ['Beyti sarma', 560], ['Adana kebap', 480],
    ['Kaymaklı yoğurtlu hünkâr beğendi, kuzu incik üzerine közlenmiş patlıcan', 720], ['Somon şiş', 740], ['Tavuk şiş', 420], ['Köfte, közlenmiş biber', 460],
  ],
  Tatlılar: [['Künefe', 280], ['Fırın sütlaç', 190], ['Kabak tatlısı, tahin ve ceviz', 210], ['Ayva tatlısı, kaymak', 230], ['Dondurma (üç top)', 180], ['Meyve tabağı', 260], ['Kazandibi', 190]],
}

const line = (id, at, over) => ({
  id, name: '', producer: null, category: null, vintage: null, region: null, country: null, grape_variety: null, by_glass_price: null, bottle_price: null,
  wine_library_id: null, inventory_item_id: null, source: 'scan', status: 'approved', price_flag: null, price_flag_note: null, flag_reason: null, flag_field: null,
  line_no: at, description: null, printed_name_alt: null, printed_marks: null, printed_sizes: null, printed_options: null, sold_out_until: null,
  created_at: '2026-12-01T12:10:00Z', kitchen_line: false, ...over,
})
const uid = (n) => `7a000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export const LINES = []
for (const [category, rows] of Object.entries(DRINKS)) {
  for (const [name, producer, region, vintage, glass, bottle] of rows) {
    const n = LINES.length + 1
    LINES.push(line(uid(n), n, { name, producer, region, vintage, category, by_glass_price: glass, bottle_price: bottle, inventory_item_id: `inv-${n}`, wine_library_id: vintage ? `lib-${n}` : null }))
  }
}
export const DRINK_COUNT = LINES.length
for (const [category, rows] of Object.entries(DISHES)) {
  for (const [name, price] of rows) {
    const n = LINES.length + 1
    LINES.push(line(uid(n), n, { name, category, bottle_price: price, kitchen_line: true }))
  }
}
const at = (name) => LINES.find((l) => l.name.startsWith(name))
const set = (name, over) => Object.assign(at(name), over)
const tonight = '2026-12-17T03:00:00Z'
set('Chablis', { status: 'in_review', price_flag: 'blank_no_house_price', price_flag_note: 'No price on the menu and none at the house: a manager can set one.' })
set('Moët', { sold_out_until: tonight })
set('Lüfer', { sold_out_until: tonight, price_flag: 'blank_no_house_price', price_flag_note: 'No price on the menu and none at the house: a manager can set one.' })
set('Sur Kırmızı', { bottle_price: null, price_flag: 'blank_kept_last_known', price_flag_note: 'Blank on the menu: the house kept its last price, ₺2.980,00.' })
set('Shiraz Nodus', { bottle_price: null, price_flag: 'blank_kept_last_known', price_flag_note: 'Blank on the menu: the house kept its last price, ₺1.950,00.' })
set('Emir', { status: 'flagged', flag_reason: 'corrected', flag_field: 'by_glass_price' })
set('Kordon', { status: 'flagged', flag_reason: 'added_by_hand', source: 'manual', description: 'Mandalina likörü, köpüklü şarap, portakal kabuğu ve bir tutam adaçayı' })
set('Mastika', { status: 'flagged', flag_reason: 'past_free_limit', source: 'manual' })
set('Pablo', { status: 'in_review' })
set('Yeni Rakı Âlâ', { printed_sizes: [{ label: '4 cl', ml: 40, price: 180 }, { label: '20 cl', ml: 200, price: 850 }, { label: '35 cl', ml: 350, price: 1420 }, { label: '70 cl', ml: 700, price: 2650 }] })
set('Tekirdağ', { printed_sizes: [{ label: '4 cl', ml: 40, price: 190 }, { label: '35 cl', ml: 350, price: 1480 }, { label: '70 cl', ml: 700, price: 2790 }] })
set('Girit', { printed_marks: ['V', 'GF'], description: 'Lor peyniri, Antep fıstığı, fesleğen ve sızma zeytinyağı', printed_name_alt: 'Cretan cheese paste' })
set('Haydari', { printed_marks: ['V'], printed_name_alt: 'Strained yoghurt with garlic and mint' })
set('Topik', { printed_marks: ['VG'], description: 'Nohut, tahin, kuş üzümü ve soğan dolgusu' })
set('Adana', { printed_marks: ['🌶'], printed_options: [{ label: 'ekstra lavaş', delta_minor: 4000, price_kind: 'add' }, { label: 'acısız', delta_minor: null, price_kind: null }] })
set('Kuzu pirzola', { description: 'Dört parça, közlenmiş biber, domates ve kekikli tereyağı' })

const TILL = [['Egeo', 380, 350, 41, 44], ['Kalecik Karası Reserve', 2100, 1980, 12, 13], ['Bomonti', 195, 185, 160, 171], ['Rakı Sour', 410, 390, 22, 30], ['Kalamar', 450, 420, 38, 40], ['Künefe', 300, 280, 51, 52]]
const person = (name) => ({ userId: `u-${name}`, name })

const version = (over) => ({
  menuId: '', name: 'Wine List', status: 'archived', current: false, cadence: 'monthly', menuDate: null, menuDatePrecision: null, sourceMethod: 'scan',
  source: { kept: true, mime: 'application/pdf', bytes: 2_400_000, failure: null }, linesExtracted: 88, readWarnings: [], readState: 'done', readFailure: null,
  extractedAt: null, extractedBy: person('Deniz Kaya'), madeCurrentAt: null, madeCurrentBy: null, retiredAt: null, retiredBy: null, createdAt: null, sourceHost: null, ...over,
})
export const VERSIONS = [
  version({ menuId: DRAFT, status: 'draft', menuDate: '2027-01', menuDatePrecision: 'month', linesExtracted: 96, extractedAt: '2026-12-15T09:12:00Z', extractedBy: person('Selin Yıldırım'), readWarnings: [{ kind: 'chunk_failed', pages: { first: 7, last: 8 } }] }),
  version({ menuId: '1c0c6a52-51a6-4b0e-9a55-3f1a2b3c4d03', status: 'draft', cadence: null, extractedAt: '2026-12-14T20:41:00Z', readState: 'failed', readFailure: 'The photo was too dark to read.', linesExtracted: null, source: { kept: true, mime: 'image/jpeg', bytes: 3_100_000, failure: null } }),
  version({ menuId: CURRENT, status: 'active', current: true, menuDate: '2026-12', menuDatePrecision: 'month', linesExtracted: LINES.length, extractedAt: '2026-12-01T12:10:00Z', madeCurrentAt: '2026-12-02T08:00:00Z', madeCurrentBy: person('Deniz Kaya') }),
  version({ menuId: '1c0c6a52-51a6-4b0e-9a55-3f1a2b3c4d04', menuDate: '2026-11', menuDatePrecision: 'month', extractedAt: '2026-11-02T10:05:00Z', retiredAt: '2026-12-02T08:00:00Z', madeCurrentAt: '2026-11-03T08:00:00Z' }),
  version({ menuId: '1c0c6a52-51a6-4b0e-9a55-3f1a2b3c4d05', cadence: null, sourceMethod: 'csv', source: { kept: true, mime: 'text/csv', bytes: 14_000, failure: null }, extractedAt: '2026-10-04T16:22:00Z', retiredAt: '2026-11-03T08:00:00Z', sourceHost: 'meyhanekaya.com.tr', linesExtracted: 81 }),
  version({ menuId: '1c0c6a52-51a6-4b0e-9a55-3f1a2b3c4d06', cadence: null, sourceMethod: 'manual', source: { kept: false, mime: null, bytes: null, failure: null }, extractedAt: '2026-09-04T09:30:00Z', retiredAt: '2026-10-05T08:00:00Z', linesExtracted: 34, extractedBy: null }),
]

const lock = (n, wine, kind, price, over = {}) => ({
  lockId: `lock-${n}`, inventoryId: `inv-${n}`, kind, lockedPrice: price, lockedAt: '2026-11-10T10:00:00Z', ageDays: 36, note: null, movedFromLockId: null, lockedBy: person('Deniz Kaya'),
  wine: { name: wine, vintage: null, masterWineId: null, active: true, housePrice: price }, dormant: false, menuPrice: price, markers: [], advice: null, adviceUnknownReason: null, ...over,
})
export const LOCKS = [
  lock(1, 'Barolo Serralunga d’Alba', 'bottle', 7400, { menuPrice: 7800, markers: ['menu_differs'], note: 'Agreed with the Rotary table until New Year', wine: { name: 'Barolo Serralunga d’Alba', vintage: 2017, masterWineId: null, active: true, housePrice: 7400 } }),
  lock(2, 'Öküzgözü Boğazkere Kırmızı', 'glass', 420, { menuPrice: 460, markers: ['menu_differs', 'off_target'], advice: { state: 'raise', sentence: '', advisedPrice: 510, gapPct: 21.4, price: 420, currentMarginPct: 58.2, targetPct: 68 } }),
  lock(3, 'Yeni Rakı Âlâ 70 cl', 'bottle', 2650, { ageDays: 4, lockedBy: person('Selin Yıldırım') }),
  lock(4, 'Kalecik Karası Reserve', 'bottle', 1980, { markers: ['advice_unknown'], adviceUnknownReason: 'no cost is recorded for this wine' }),
  lock(5, 'Bomonti Filtresiz 50 cl', 'bottle', 185),
  lock(6, 'Lâl', 'glass', 270, { ageDays: 121 }),
  lock(7, 'Emir', 'bottle', 1290),
  lock(8, 'Corvus Karga', 'bottle', 2200, { dormant: true, menuPrice: null, ageDays: 88, markers: ['not_on_current_menu'] }),
  lock(9, 'Pamukkale Anfora Trio', 'bottle', 1480, { dormant: true, menuPrice: null, ageDays: 210, lockedBy: person(null), markers: ['not_on_current_menu', 'wine_removed', 'author_without_access'] }),
]

export const DIFF = {
  changed: [
    { name: 'Izgara ahtapot', section: 'Ara sıcaklar', priceKind: 'bottle', wasMinor: 58000, nowMinor: 62000, how: 'moved' },
    { name: 'Kuzu pirzola', section: 'Izgara ve balık', priceKind: 'bottle', wasMinor: 82000, nowMinor: 89000, how: 'moved' },
    { name: 'Levrek ızgara', section: 'Izgara ve balık', priceKind: 'bottle', wasMinor: 64000, nowMinor: 69000, how: 'moved' },
    { name: 'Kalamar tava, tarator', section: 'Ara sıcaklar', priceKind: 'bottle', wasMinor: 39000, nowMinor: 42000, how: 'moved' },
    { name: 'Dondurma (üç top)', section: 'Tatlılar', priceKind: 'bottle', wasMinor: null, nowMinor: 18000, how: 'now_priced' },
    { name: 'Lüfer (mevsiminde)', section: 'Izgara ve balık', priceKind: 'bottle', wasMinor: 95000, nowMinor: null, how: 'no_longer_priced' },
  ],
  added: [{ name: 'Topik', section: 'Soğuk mezeler' }, { name: 'Ayva tatlısı, kaymak', section: 'Tatlılar' }, { name: 'Somon şiş', section: 'Izgara ve balık' }],
  gone: [{ name: 'Hamsi tava', section: 'Izgara ve balık' }, { name: 'İrmik helvası', section: 'Tatlılar' }],
  notCompared: [{ name: 'Mevsim salata', section: 'Soğuk mezeler', why: 'twice' }],
}

const kind = (k, l, over = {}) => {
  const price = k === 'glass' ? l.by_glass_price : l.bottle_price
  return { kind: k, menuPrice: price, housePrice: price, result: price === null ? 'blank_never_priced' : 'unchanged', lastSet: null, setAfterRead: false, lock: null, margin: null, ...over }
}
/** The plan of a menu: `moves` prices still to reach the house, or none. */
export function planOf(menuId, moves) {
  const drinks = LINES.filter((l) => !l.kitchen_line)
  const lines = drinks.map((l, i) => {
    const move = moves && i % 4 === 0 && l.bottle_price !== null
    const held = moves && l.name.startsWith('Barolo')
    const last = { by: person('Deniz Kaya'), at: '2026-11-03T08:00:00Z', source: i % 8 === 0 ? 'manual' : 'import' }
    const margin = { atHouseNow: { marginPct: 62.4, state: 'raise' }, atThisMenu: { marginPct: i % 8 === 0 ? 64.1 : 70.2, state: i % 8 === 0 ? 'raise' : 'on_target' }, targetPct: 68 }
    const bottle = held
      ? kind('bottle', l, { housePrice: 7400, result: 'held_by_lock', lock: { lockId: 'lock-1', lockedPrice: 7400, lockedBy: person('Deniz Kaya'), lockedAt: '2026-11-10T10:00:00Z' } })
      : kind('bottle', l, move ? { housePrice: Math.round(l.bottle_price * 0.93), result: 'change', lastSet: last, setAfterRead: i === 8, margin } : {})
    return { menuItemId: l.id, name: l.name, category: l.category, producer: l.producer, vintage: l.vintage, wineLibraryId: l.wine_library_id, inventoryId: l.inventory_item_id, house: { wineName: l.name, vintage: l.vintage ? Number(l.vintage) : null, active: true }, bottle, glass: kind('glass', l), flag: l.price_flag, returned: false, vintageMismatch: false }
  })
  const counts = { change: 0, unchanged: 0, held_by_lock: 0, blank_kept: 0, blank_never_priced: 0, not_linked: 0, new_wine: 0 }
  for (const l of lines) for (const k of [l.bottle, l.glass]) counts[k.result]++
  return {
    menuId, current: menuId === CURRENT, marginReason: null, readAt: '2026-12-15T09:12:00Z', timezone: 'Europe/Istanbul', timezoneReason: null, generatedAt: NOW, fingerprint: 'f1', lines, counts,
    dormantLocks: moves ? [{ lockId: 'lock-8', inventoryId: 'inv-8', kind: 'bottle', lockedPrice: 2200, lockedBy: person('Deniz Kaya'), lockedAt: '2026-09-19T10:00:00Z', wineName: 'Corvus Karga', active: true }] : [],
    namesReadable: true, namesReason: null, kitchenLines: LINES.filter((l) => l.kitchen_line).map((l) => ({ menuItemId: l.id, name: l.name })), kitchenChanges: moves ? DIFF : null,
    misread: moves ? [{ menuItemId: at('Beylerbeyi').id, name: at('Beylerbeyi').name, section: 'spirit', line: 'wine', kind: 'bottle', menuMinor: 3350, baseMinor: 335000, how: 'decimal', factor: 100, times: 100, lower: true }] : [],
    notOnThisFile: moves ? [{ menuItemId: 'gone-1', name: 'Corvus Karga', producer: 'Corvus', vintage: '2016', wineLibraryId: 'lib-g', inventoryId: 'inv-8', bottle: 2200, glass: null, locked: ['bottle'], active: true }] : [],
  }
}

/** A settled house: its setup is done and the owner's theme is chosen, so nothing covers the page. */
export function settledHouse({ path, house, user }) {
  if (path === `/users/${user.userId}/preferences`) return { preferences: { ground: 'paper' } }
  if (path === '/onboarding/progress') return { id: 'o1', user_id: user.userId, restaurant_id: house, menu_uploaded: true, menu_current: true, vendor_added: true, team_member_invited: true, checklist_dismissed: true, completed_at: '2026-09-04T09:00:00Z', threshold_configured: true, activated: true }
  return undefined
}

export function menuApi(ask) {
  const { path, method, house } = ask
  if (method !== 'GET') return undefined
  const settled = settledHouse(ask)
  if (settled) return settled
  if (path === `/menus/${house}`) return { menuId: CURRENT, name: 'Wine List', status: 'active', items: LINES, changedSince: '2026-12-02T08:00:00Z', changedSinceUnread: false }
  if (path === `/menus/${house}/discarded`) return { lines: [{ id: 'off-1', name: 'Hamsi tava' }, { id: 'off-2', name: 'Corvus Karga 2016' }, { id: 'off-3', name: 'İrmik helvası' }], truncated: false }
  if (path === '/menu-versions') {
    const current = VERSIONS.find((v) => v.current)
    return { current, lastUsed: VERSIONS[3], versions: VERSIONS, namesReadable: true, namesReason: null, timezone: 'Europe/Istanbul', timezoneReason: null, due: { state: 'due', cadence: 'monthly', daysSince: 34 }, takenOff: [version({ menuId: 'off-read', status: 'draft', readState: 'failed', extractedAt: '2026-10-20T10:00:00Z', retiredAt: '2026-10-21T10:00:00Z', retiredBy: person('Selin Yıldırım') })] }
  }
  if (path === `/menu-versions/${house}/till-prices`) {
    return { menuId: CURRENT, timezone: 'Europe/Istanbul', timezoneReason: null, currency: 'TRY', exponent: 2, since: '2026-12-02T08:00:00Z', checksRead: 1840, said: null, reason: null, lines: TILL.map(([name, till, menu, sales, of]) => ({ menuItemId: at(name).id, name: at(name).name, tillMinor: till * 100, menuMinor: menu * 100, sales, of, firstSale: '2026-12-02T18:10:00Z', pairedBy: 'good' })) }
  }
  if (path === `/menu-versions/${house}/till-coverage`) {
    return { menuId: CURRENT, timezone: 'Europe/Istanbul', timezoneReason: null, reason: null, since: '2026-11-18T08:00:00Z', checksRead: 3120, said: null, tillOnly: [{ name: 'Kuver', rings: 1490 }, { name: 'Mevsim salata', rings: 61 }], tillOnlyMore: 3, notCompared: [{ name: 'Rakı duble', rings: 340 }], notComparedMore: 0, notRung: [{ menuItemId: at('Tempus').id, name: 'Tempus', kind: 'drink' }], judgedKinds: ['drink', 'kitchen'], unjudgedKinds: [], notRungWhy: null, judgedLines: 80, unknownAge: 0 }
  }
  const one = path.match(/^\/menu-versions\/([^/]+)\/(plan|changes|source|guest-preview|read|read-pages)$/)
  if (one?.[2] === 'plan') return planOf(one[1], one[1] !== CURRENT)
  if (one?.[2] === 'read-pages') return { menuId: one[1], state: 'none', missed: [{ first: 7, last: 8 }], unranged: 0, outcome: null }
  if (one?.[2] === 'changes') return { since: '2026-12-02T08:00:00Z', diff: DIFF }
  if (path === '/pricing/locks') {
    return { restaurantId: house, generatedAt: NOW, readable: true, reason: null, scope: 'this house', currentMenus: [{ menuId: CURRENT, name: 'Wine List' }], locks: LOCKS, counts: { open: LOCKS.length, onCurrentMenu: 7, notOnCurrentMenu: 2, toReview: 5 }, namesReadable: true, namesReason: null, markersReadable: true, markersReason: null }
  }
  return undefined
}

export default { route: '/menu', now: NOW, api: menuApi }
