import promotions from './promotions.mjs'
/** Every offer on the table, matched to the house or not. */
export default { ...promotions, route: '/promotions?scope=all' }
