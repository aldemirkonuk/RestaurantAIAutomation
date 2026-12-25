import base from './communications.mjs'
export default { ...base, route: '/communications?tab=mail&setup=1', ready: '[data-testid=mail-tab]' }
