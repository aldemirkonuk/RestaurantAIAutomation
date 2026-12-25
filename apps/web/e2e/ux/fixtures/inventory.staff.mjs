/** /inventory as a waiter opens it to count: no money, one job. */
import { api as stock, goods, NOW } from './inventory.mjs'
const bare = goods.map(({ wac: _w, costProvenance: _c, lastSettledCost: _l, previousSettledCost: _p, ...g }) => ({ ...g, wac: null }))
export default { route: '/inventory', role: 'staff', now: NOW, ready: 'text=Yeni Rakı Âlâ 70 cl', api: (ask) => (ask.path === `/inventory/${ask.house}` && ask.method === 'GET' ? bare : stock(ask)) }
