import { NOW, api, orders } from './orders.mjs'

/** A confirmed order whose day has gone by, opened. */
export default { route: `/orders?order=${orders[11].id}`, now: NOW, api, ready: 'text=nobody has recorded it arriving' }
