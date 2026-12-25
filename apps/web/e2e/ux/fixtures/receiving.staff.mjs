import { NOW, receivingApi } from './receiving.mjs'
/** The porter: no prices, and nothing a price could be read from. */
export default { route: '/receiving', role: 'staff', now: NOW, api: (ask) => (/credits|arrival-asks|queue/.test(ask.path) ? { __status: 403, body: { message: 'Your role does not open this.' } } : receivingApi(ask)) }
