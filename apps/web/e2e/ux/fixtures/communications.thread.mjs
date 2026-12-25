import base, { personKey } from './communications.mjs'
export default { ...base, route: `/communications?tab=mail&with=${encodeURIComponent(personKey)}&thread=th-levrek`, ready: '[data-testid=mail-letter]' }
