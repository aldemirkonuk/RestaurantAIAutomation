import { guest, signedOut } from './public-login.mjs'

export default { route: '/notes/gmail-session', storage: signedOut, api: guest }
