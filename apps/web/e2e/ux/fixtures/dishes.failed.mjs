/** /dishes when the list did not answer. */
import { api as dishes, NOW } from './dishes.mjs'
export default { route: '/dishes', now: NOW, ready: '[data-testid=dishes-unread]', api: (ask) => (ask.path === `/recipes/${ask.house}/dishes` ? { __status: 503, body: { message: 'upstream unavailable' } } : dishes(ask)) }
