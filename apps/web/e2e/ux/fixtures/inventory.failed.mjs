/** /inventory when the stock did not answer. */
import { api as stock, NOW } from './inventory.mjs'
export default { route: '/inventory', now: NOW, ready: '[data-testid=inventory-failed]', api: (ask) => (ask.path === `/inventory/${ask.house}` ? { __status: 503, body: { message: 'upstream unavailable' } } : stock(ask)) }
