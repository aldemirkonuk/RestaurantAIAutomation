import { guest, signedOut } from './public-login.mjs'

/** What a stranger reads at the root. */
export default { route: '/', storage: signedOut, api: guest }
