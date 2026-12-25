import { connectionsReads } from './connections.mjs'

const reads = (ask) => {
  const { path, method, user } = ask
  if (method !== 'GET') return undefined
  if (path === '/auth/me') return { success: true, user: { ...user, phone: '+90 532 000 41 72', hasPassword: true, linkedProviders: { google: true, microsoft: false } } }
  if (path === '/passkeys') {
    return { readable: true, reason: null, eligible: true, eligibilityReason: null, passkeys: [
      { id: 'k1', nickname: 'Deniz’in iPhone’u', createdAt: '2026-10-02T09:00:00Z', lastUsedAt: '2026-12-24T09:00:00Z', deviceType: 'multiDevice', backedUp: true, transports: ['internal'], rpId: 'mudavym.com', revokedAt: null },
      { id: 'k2', nickname: 'Ofis bilgisayarı (kasa arkası)', createdAt: '2026-11-12T09:00:00Z', lastUsedAt: null, deviceType: 'singleDevice', backedUp: false, transports: ['internal'], rpId: 'mudavym.com', revokedAt: null },
      { id: 'k3', nickname: null, createdAt: '2026-09-12T09:00:00Z', lastUsedAt: '2026-09-20T09:00:00Z', deviceType: 'singleDevice', backedUp: false, transports: ['usb'], rpId: 'mudavym.com', revokedAt: '2026-10-01T09:00:00Z' },
    ] }
  }
  return connectionsReads(ask)
}
export default { route: '/profile', now: '2026-12-25T09:00:00Z', api: reads }
