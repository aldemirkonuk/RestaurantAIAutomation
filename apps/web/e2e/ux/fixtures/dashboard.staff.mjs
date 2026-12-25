import { NOW, home, shell, storageFor } from './dashboard.mjs'

/** The same afternoon, opened by a waiter. */
export default { route: '/', now: NOW, role: 'staff', storage: storageFor('staff'), ready: 'main h1', api: (ask) => home(ask) ?? shell(ask) }
