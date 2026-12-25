import { guest, signedOut } from './public-login.mjs'

export default { route: '/terms', legal: true, storage: signedOut, api: guest }
