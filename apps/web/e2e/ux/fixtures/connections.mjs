import { readFileSync } from 'node:fs'

const recorded = JSON.parse(readFileSync(new URL('./_house.json', import.meta.url), 'utf8'))
const hints = (readOnly) => ({ readOnlyHint: readOnly, destructiveHint: null, idempotentHint: null, openWorldHint: null })
const grant = (toolName, writes, again = false) => ({ toolName, writes, declaredRead: !writes, declaredAnnotations: hints(!writes), classificationSource: 'declared', needsReconsentAt: again ? '2026-12-20T09:00:00Z' : null, needsReconsentReason: again ? 'The server now says this tool changes things; it was granted as a read.' : null, toolListHash: 'a1', lastSeal: writes ? 'proven' : null, grantedBy: 'p0', grantedByName: 'Deniz Kaya', grantedAt: '2026-11-02T09:00:00Z' })
const tool = (name, readOnly) => ({ name, title: null, description: null, annotations: readOnly === undefined ? null : hints(readOnly) })
const server = (id, name, url, probe, over = {}) => ({ id, name, url, scopes: [], createdAt: '2026-10-01T09:00:00Z', lastUsedAt: '2026-12-24T17:20:00Z', lastProbeAt: '2026-12-25T06:00:00Z', revokedAt: null, status: 'active', declaredBy: 'p0', declaredByName: 'Mehmet Ali Yıldırım', hasSecret: true, secretSetAt: '2026-10-01T09:00:00Z', consent: { given: true, at: '2026-10-02T09:00:00Z', liveCount: 3 }, toolGrants: [], probe, ...over })
const ok = (tools) => ({ status: 'ok', detail: null, serverName: 'server', serverVersion: '1.2.0', protocolVersion: '2025-06-18', tools, toolCount: tools.length })

const SERVERS = [
  server('s1', 'Rezervasyon defteri', 'https://mcp.rezervasyon.test/izmir/meyhane-kaya', ok([tool('list_bookings', true), tool('move_booking', false), tool('cancel_booking', false), tool('guest_notes')]), { toolGrants: [grant('list_bookings', false), grant('move_booking', true)] }),
  server('s2', 'Muhasebe köprüsü (e-Fatura)', 'https://mcp.efatura-koprusu.test/v2/firma/38841', ok([tool('read_invoices', true), tool('post_entry', false)]), { toolGrants: [grant('read_invoices', false, true)], consent: { given: false, at: null, liveCount: 1 } }),
  server('s3', 'Soğuk oda ısı ölçer', 'https://sensors.sogukoda.test/mcp', { status: 'unreachable', detail: 'timeout after 8000 ms', serverName: null, serverVersion: null, protocolVersion: null, tools: null, toolCount: null }, { lastUsedAt: null }),
  server('s4', 'Eski sadakat programı', 'https://sadakat.test/mcp', null, { status: 'revoked', revokedAt: '2026-11-20T09:00:00Z', lastUsedAt: null, lastProbeAt: null }),
]
const houseGrant = (i, integrationId, label, ownerName, account, revoked) => ({ connectionId: `g${i}`, integrationId, provider: 'google', label, ownerUserId: `p${i}`, ownerName, ownerEmail: account, account, scopes: ['https://www.googleapis.com/auth/drive.file', 'openid', 'email'], connectedAt: '2026-10-11T09:00:00Z', tokenExpiresAt: '2026-12-25T18:00:00Z', houseAccess: { revoked, at: revoked ? '2026-12-12T09:00:00Z' : null, by: null, byName: revoked ? 'Deniz Kaya' : null, reason: revoked ? 'işten ayrıldı' : null } })
const card = (id, brand, last4, isDefault) => ({ id, brand, last4, expMonth: 8, expYear: 2027, isDefault })
const provider = { id: 'stripe', connected: true, reason: null, mode: 'live', secretKeyPresent: true, webhookSecretPresent: true, apiVersion: '2024-06-20', webhookLastReceivedAt: '2026-12-24T11:00:00Z', webhookLastEventType: 'payment_method.updated', webhookReason: null }

export function connectionsReads({ path, method, house, user }) {
  if (method !== 'GET') return undefined
  if (path === `/users/${user.userId}/preferences`) return { preferences: { ground: 'paper' }, updatedAt: '2026-11-04T09:00:00Z' }
  if (path === '/mcp-connections') return SERVERS
  if (path === '/billing/provider') return provider
  if (path === '/payment-methods') return { provider, methods: [card('pm1', 'Visa', '4242', true), card('pm2', 'Mastercard', '0119', false), card('pm3', 'Troy', '7781', false)] }
  if (path === `/pos-hub/status/${house}`) return { windowDays: 30, unavailable: false, totalChecks: 3184, generatedAt: '2026-12-25T08:32:00Z', sources: [{ source: 'adisyo', providerName: 'Adisyo', checks: 3021, open: 12, latest: '2026-12-25T08:20:00Z' }, { source: 'csv_import', providerName: 'CSV / JSON Import', checks: 163, open: 0, latest: '2026-12-01T21:00:00Z' }] }
  if (path === '/integrations/oauth/house-grants') return { success: true, unattributed: 2, grants: [houseGrant(1, 'google_drive', 'Google Drive', 'Ayşe Nur Demircioğlu', 'aysenur@meyhanekaya.test', false), houseGrant(2, 'gmail_send', 'Gmail — sending only', 'Mehmet Ali Yıldırım', 'siparis@meyhanekaya.test', false), houseGrant(3, 'google_drive', 'Google Drive', 'Kemal Tunç', 'kemal.tunc@meyhanekaya.test', true)] }
  if (path === '/integrations/oauth/connections') return { success: true, connections: recorded[path].connections.map((c) => (c.integrationId === 'google_drive' ? { ...c, connected: true, account: 'dev@wineops.test', scopes: ['https://www.googleapis.com/auth/drive.file'], connectedAt: '2026-10-11T09:00:00Z' } : c)) }
  if (path === '/communications/mail-setup') return { ...recorded[path], senders: { failed: null, chosenConnectionId: 'g2', choices: [{ connectionId: 'g2', integrationId: 'gmail_send', address: 'siparis@meyhanekaya.test', personName: 'Mehmet Ali Yıldırım', mine: false, sending: true, chosen: true }] } }
  if (path === '/communications/letters/sender') return { ...recorded[path], reader: { granted: false, enabled: true, lastReadAt: '2026-12-21T06:00:00Z', lastError: 'invalid_grant' } }
  if (path === '/communications/text-senders') {
    const sender = (channel, state, identity) => ({ id: channel, channel, path: 'mudavym_registers', state, stateDetail: null, identity, identityKind: identity ? 'e164' : null, displayName: 'Meyhane Kaya', market: 'TR', provider: 'meta', lastProbeAt: state === 'connected' ? '2026-12-24T09:00:00Z' : null, lastProbeResult: state === 'connected' ? 'The number answered.' : null, feeStated: null, timelineStated: null })
    return { ...recorded[path], senders: { whatsapp: sender('whatsapp', 'connected', '+90 232 000 11 22'), sms: sender('sms', 'in_review', null) } }
  }
  if (path === '/communications/archive') {
    const base = recorded[path]
    return { ...base, archive: { ...base.archive, restaurantId: house, mode: 'own_cloud', chosen: true, armed: true, connectionId: 'g1', driveFolderPath: 'Mudavym / Tedarikçi yazışmaları', says: 'Each vendor reply is copied into this restaurant’s own Drive folder every night.', owner: { userId: 'p1', name: 'Ayşe Nur Demircioğlu', unreadableBecause: null, keptIn: 'aysenur@meyhanekaya.test’s Google Drive' } } }
  }
  if (path.startsWith('/distributor-feed/codes/')) return { rows: [], conflicted: [], live: 0, withdrawn: 0, readFailed: path.length % 5 === 0, note: 'No price code has been stated for this distributor.' }
  return undefined
}
export default { route: '/connections', now: '2026-12-25T09:00:00Z', api: connectionsReads }
