import { readFileSync } from 'node:fs'

const recorded = JSON.parse(readFileSync(new URL('./_house.json', import.meta.url), 'utf8'))
const drive = recorded['/integrations/oauth/catalog'].integrations.find((i) => i.id === 'google_drive')
const reads = ({ path, method }) => (method === 'GET' && path === '/integrations/oauth/google_drive/disclosure'
  ? { disclosure: { version: 1, integration: { ...drive, available: true, unavailableReason: null }, retention: null, digest: 'a'.repeat(64), statements: {
    personalAccount: 'You are granting access to your own account.', providerNext: 'Google will ask you to confirm on their own screen next.',
    tokenStorage: 'Access tokens are encrypted before they are stored.', revocation: 'You can revoke this permission from your personal connections in Profile or Settings.',
    retentionCadence: 'The stored retention window is reviewed by the quarterly derivation.' } } }
  : undefined)
export default { route: '/authorize/google_drive?returnPath=/profile', legal: true, api: reads }
