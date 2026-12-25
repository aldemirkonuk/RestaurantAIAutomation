import { guest, signedOut } from './public-login.mjs'

export default {
  route: '/register?type=new', ready: '.mdv-ep-leaf-title', root: '.mdv-endpaper', storage: signedOut, api: guest,
}
