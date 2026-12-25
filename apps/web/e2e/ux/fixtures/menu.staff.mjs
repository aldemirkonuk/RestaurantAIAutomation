/** /menu for a waiter: reads everything, marks sold out, changes no price. */
import menu from './menu.mjs'

export default { ...menu, role: 'staff', api: (ask) => (/till-(prices|coverage)$|\/discarded$/.test(ask.path) ? { __status: 403, body: { message: 'Managers only.' } } : menu.api(ask)) }
