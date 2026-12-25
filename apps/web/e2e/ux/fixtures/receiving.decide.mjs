import receiving from './receiving.mjs'
/** The decision list, as a manager opens it from the tab. */
export default { ...receiving, role: 'manager', storage: {}, route: '/receiving?view=decide' }
