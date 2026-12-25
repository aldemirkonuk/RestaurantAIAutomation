import { connectionsReads } from './connections.mjs'

const TITLES = ['Ege Deniz Ürünleri siparişini onayla', 'Tire Süt Kooperatifi fatura farkını sor', 'Cuma için iki garson daha çağır', 'Kavaklıdere fiyat artışını yanıtla', 'Zeynep Şahin’in izin isteğini yanıtla', 'Şarap menüsündeki tükenen iki şişeyi kaldır', 'Aralık sayımını kapat', 'Bozcaada Corvus teslimatını kontrol et']
const reads = (ask) => {
  const { path, method } = ask
  if (method === 'GET') {
    if (path === '/one-tap-actions/pending') return TITLES.map((title, i) => ({ id: `a${i}`, title, priority: ['urgent', 'high', 'normal'][i % 3] }))
    if (path === '/procurement/orders/pending/count') return { count: 7 }
    if (path === '/health/ready') return { __status: 503, body: { status: 'not_ready', checkedAt: '2026-12-25T09:00:00Z', commit: 'e0b2ef12a710', bootedAt: '2026-12-25T01:00:00Z', checks: { database: 'timeout' } } }
  }
  return connectionsReads(ask)
}
export default { route: '/help', now: '2026-12-25T09:00:00Z', api: reads }
