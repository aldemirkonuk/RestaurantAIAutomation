import receiving from './receiving.mjs'
/** A manager sent here from the bell about one order. */
export default { ...receiving, role: 'manager', storage: {}, route: '/receiving?order=9d0e0103-5c1b-4b7a-8f3e-2a6b7c8d9e0f' }
