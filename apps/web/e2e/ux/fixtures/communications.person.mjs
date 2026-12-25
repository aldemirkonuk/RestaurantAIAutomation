import base, { personKey } from './communications.mjs'
export default { ...base, route: `/communications?tab=mail&with=${encodeURIComponent(personKey)}`, ready: '[data-testid=mail-thread-row]' }
