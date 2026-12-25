/** /vendor-prices on one bottle many vendors sell: 19 sightings, two set aside, one with no size, one with a failed paper read. */
import { shell, storage } from './providers.mjs'
const NOW = '2026-12-25T09:30:00Z'
const WINE = 'wine-urla-vourla'
const ago = (d) => new Date(Date.parse(NOW) - d * 86_400_000).toISOString()
const none = { document: null, documentLine: null, message: null, person: null, sentences: [] }
const doc = (n, line, price, qty) => ({
  ...none,
  document: { id: `doc-${n}`, docType: 'invoice', docNumber: `YLM2026000${n}`, docDate: ago(n).slice(0, 10), sourceChannel: 'upload', status: 'verified' },
  documentLine: { id: `line-${n}`, lineNo: line, description: 'URLA VOURLA KIRMIZI 2021 75CL', unitPrice: price, qty, uom: 'şişe' },
})
const mail = (d, who, excerpt) => ({
  ...none,
  message: { id: `msg-${d}`, channel: 'whatsapp', direction: 'inbound', at: ago(d), subject: null, excerpt, textDeletedAt: null, orderId: null },
  person: { name: who, address: null, role: 'Satış temsilcisi', basis: 'message_sender' },
})
// vendor, source, price of the pack, pack, days ago, tier, extras
const Q = [
  ['Yılmazlar Alkollü İçecekler Dağıtım ve Pazarlama Ltd. Şti.', 'invoice', 5880, 6, 12, 1, { sourceRef: 'receipt_verified:ord-311', provenance: doc(12, 4, 980, 12) }],
  ['Anadolu Rakı ve İçecek Toptan', 'quote', 5970, 6, 3, 2, { provenance: mail(3, 'Mehmet Aksoy', 'Urla Vourla 2021 koli 5.970, bu hafta sonuna kadar geçerli abi.') }],
  ['Kayra Şarapları Bölge Müdürlüğü', 'quote', 1010, 1, 9, 2, { sourceRef: 'order_confirmed:ord-318', provenance: none }],
  ['Metro Toptancı Market Bornova', 'invoice', 1049.9, 1, 20, 1, { sourceRef: 'receipt_verified:ord-290', provenance: doc(20, 11, 1049.9, 3) }],
  ['Urla Şarapçılık A.Ş.', 'quote', 6480, 6, 26, 2, { provenance: { ...none, sentences: ['The paper could not be read just now (timeout). This is a failed read, not a missing paper.'] } }],
  ['Yılmazlar Alkollü İçecekler Dağıtım ve Pazarlama Ltd. Şti.', 'invoice', 6600, 6, 48, 1, { sourceRef: 'receipt_verified:ord-255', provenance: doc(48, 2, 1100, 6) }],
  ['Tekirdağ Rakı Bölge Bayii Öztürk Gıda', 'chat', 1120, 1, 31, 5, { provenance: mail(31, 'Selin Öztürk', 'Stokta 4 koli var, 1.120 ₺ + KDV') }],
  ['Yılmazlar Alkollü İçecekler Dağıtım ve Pazarlama Ltd. Şti.', 'invoice', 6720, 6, 82, 1, { sourceRef: 'receipt_verified:ord-201', provenance: doc(82, 3, 1120, 6) }],
  ['Kavaklıdere Şarapları Ege Bölge Bayii', 'manual', 1150, 1, 64, 7, { note: 'Telefonda söyledi, yazılı teyit gelmedi.', provenance: none }],
  ['Efes Pazarlama İzmir Kuzey', 'manual', 1200, 1, 15, 7, { unitVolumeMl: null, provenance: none }],
  ['Metro Toptancı Market Bornova', 'invoice', 1149.9, 1, 140, 1, { sourceRef: 'receipt_verified:ord-150', provenance: doc(140, 7, 1149.9, 2) }],
  ['Özgür Gıda Toptan', 'manual', 98, 1, 5, 7, { isOutlier: true, outlierReason: 'one tenth of the trailing median — read as a missing digit', provenance: none }],
  ['Kayra Şarapları Bölge Müdürlüğü', 'quote', 12960, 1, 70, 2, { isOutlier: true, outlierReason: '12x the trailing median — a case price read as a bottle price', provenance: none }],
].map((r) => ['quoted', ...r])
const P = [
  ['La Cave Şarap Evi', 'website_scrape', 1290, 1, 2, 4, { sourceUrl: 'https://lacave.example/urla-vourla', provenance: none }],
  ['Migros Sanal Market', 'website_scrape', 1349.95, 1, 1, 4, { sourceUrl: 'https://migros.example/vourla', provenance: none }],
  ['Solera Winery İnternet Mağazası', 'website_scrape', 1385, 1, 8, 4, { sourceUrl: 'https://solera.example/vourla', provenance: none }],
  ['La Cave Şarap Evi', 'website_scrape', 1250, 1, 44, 4, { sourceUrl: 'https://lacave.example/urla-vourla', provenance: none }],
  ['CarrefourSA Online', 'website_scrape', 1420, 1, 17, 4, { sourceUrl: 'https://carrefoursa.example/vourla', provenance: none }],
  ['Solera Winery İnternet Mağazası', 'website_scrape', 1310, 1, 95, 4, { sourceUrl: 'https://solera.example/vourla', provenance: none }],
].map((r) => ['public_site', ...r])

const observations = [...Q, ...P].map(([cls, vendorName, sourceType, rawPrice, packSize, days, trustTier, over], i) => {
  const unitVolumeMl = over.unitVolumeMl === undefined ? 750 : over.unitVolumeMl
  return {
    id: `obs-${i + 1}`, vendorName, providerId: `prov-${i + 1}`, sourceType, sourceUrl: null, sourceRef: null, comparisonClass: cls, rawPrice, currency: 'TRY', trustTier,
    packSize, observedAt: ago(days), parseConfidence: 0.9, isOutlier: false, outlierReason: null, note: null, identityId: i < 6 ? 'ident-vourla' : null, identityLabel: i < 6 ? 'Urla Vourla 2021 750 ml' : null,
    normalizedUnitPrice: unitVolumeMl === null ? null : Math.round((rawPrice / packSize) * 100) / 100, ...over, unitVolumeMl,
  }
})
const consensus = (cls, price, best, vendor, confidence, sourceBreakdown, notes) => {
  const rows = observations.filter((o) => o.comparisonClass === cls)
  return { consensusPrice: price, bestPrice: best, bestVendorName: vendor, observationCount: rows.length, admittedCount: rows.filter((r) => !r.isOutlier).length, outlierCount: rows.filter((r) => r.isOutlier).length, sourceBreakdown, ladder: [], confidence, notes }
}
const trend = (windowDays, pctChange, currentCount) => ({ windowDays, current: 1010, previous: 1120, absoluteChange: -110, pctChange, note: `${currentCount} sightings in the last ${windowDays} days`, currentCount, previousCount: 4 })
const quoted = consensus('quoted', 1034.2, 980, V0(), 0.82, { invoice: 5, quote: 3, chat: 1, manual: 2 }, ['One sighting states no bottle size and was not ranked.', 'Two sightings were set aside as outliers.'])
const publicSite = consensus('public_site', 1341.5, 1290, 'La Cave Şarap Evi', 0.58, { website_scrape: 6 }, ['All six come from one kind of source.'])
function V0() { return 'Yılmazlar Alkollü İçecekler Dağıtım ve Pazarlama Ltd. Şti.' }

const deals = [
  ['Kavaklıdere Prestige Öküzgözü 2020', 742, 861, 9], ['Suvla Sur Bozcaada Çavuş 2023', 498, 569, 7], ['Yeni Rakı 70 cl', 1012, 1130, 14],
  ['Paşaeli Kaz Dağları Merlot-Karasakız 2019', 1204, 1310, 4], ['Sevilen Isabey Narince 2022', 388, 415, 6], ['Tekirdağ Rakısı Altın Seri 70 cl', 1330, 1405, 8],
  ['Chamlija Papaskarası 2021', 910, 955, 5], ['Vinkara Yaşasın Kalecik Karası Köpüklü', 1090, 1142, 3], ['Doluca Kav Boğazkere-Öküzgözü 2020', 655, 681, 11],
].map(([productName, now, mean, n], i) => ({
  productKey: i === 7 ? 'sig:8f31' : `wine:w-${i}`, keyedBy: i === 7 ? 'signature' : 'wine', sourceClass: 'quoted', productName, currency: 'TRY',
  latest: { unitPrice: now, observedAt: ago(i + 1), vendorName: observations[i].vendorName, sourceType: 'invoice' },
  average: { unitPrice: mean, observations: n, from: ago(90), to: ago(i + 6) }, absoluteBelow: mean - now, fractionBelow: (mean - now) / mean,
}))

export function api({ path, method, user }) {
  if (method !== 'GET') return undefined
  const own = shell({ path, user })
  if (own) return own
  if (path === '/vendor-intel/compare') {
    return {
      productName: 'Urla Vourla 2021', consensus: quoted, consensusByClass: { quoted, public_site: publicSite }, trends: [],
      trendsByClass: { quoted: [trend(7, null, 2), trend(30, -0.074, 6), trend(90, -0.098, 9)], public_site: [trend(7, null, 2), trend(30, null, 4), trend(90, 0.031, 5)] },
      observations, complete: true, windowDays: 365,
    }
  }
  if (path === `/wines/${WINE}`) return { id: WINE, name: 'Vourla', producer: 'Urla Şarapçılık', vintage: 2021 }
  if (path === '/providers') return []
  if (path === '/vendor-intel/below-average') return { items: deals, publicSiteItems: deals.slice(0, 2).map((d) => ({ ...d, sourceClass: 'public_site' })), scanned: { observations: 1284, products: 212, comparisons: 96 }, minObservations: 3, window: { days: 90, from: ago(90) } }
  if (path === '/vendor-intel/identity/status') return { identities: 412, keys: 988, candidates: { pending: 17, confirmed: 230, rejected: 41 }, notes: [] }
  if (path === '/price-index/status') return { armed: false, sources: [{ key: 'tapdk', rows: 412 }, { key: 'tuik', rows: 96 }, { key: 'pa_plcb', rows: 0, silentBecause: 'not fetched' }] }
  if (path === '/vendor-intel/site-sweep/status') return { armed: false, lastRun: null, vendors: Array.from({ length: 12 }, (_, i) => ({ rowsWritten: i < 7 ? 20 : 0 })) }
  if (path === '/vendor-intel/shop-sweep/status') return { __status: 503, body: { message: 'The shop sweep did not answer (timeout)' } }
  return undefined
}

export default { route: `/vendor-prices?wine=${WINE}`, now: NOW, api, storage, ready: 'text=Metro Toptancı Market Bornova' }
