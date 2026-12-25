import { guest, signedOut } from './public-login.mjs'

export default { route: '/story', storage: signedOut, api: guest }
