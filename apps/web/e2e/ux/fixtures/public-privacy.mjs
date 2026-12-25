import { guest, signedOut } from './public-login.mjs'

export default { route: '/privacy', legal: true, storage: signedOut, api: guest }
