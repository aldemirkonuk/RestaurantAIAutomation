import { guest, signedOut } from './public-login.mjs'

/** The link opened on a phone that is not signed in. */
export default { route: '/verify-email?token=0123456789abcdef', storage: signedOut, api: guest }
