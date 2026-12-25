/** /house/count: the first count, part way round, one good at a time. */
import { NOW } from './inventory.mjs'
import { api } from './inventory.house.mjs'
export default { route: '/house/count', now: NOW, api, ready: '[data-testid=house-count-card]' }
