import receiving from './receiving.mjs'
/** The credits tab: requests to send, and what came back. */
export default { ...receiving, storage: {}, route: '/receiving?view=credits' }
