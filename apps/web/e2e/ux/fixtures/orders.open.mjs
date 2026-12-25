import { NOW, api, orders } from './orders.mjs'

/** An order opened to approve it, reached from a link in an email. */
export default { route: `/orders?order=${orders[1].id}`, now: NOW, api, ready: 'text=Hold to approve' }
