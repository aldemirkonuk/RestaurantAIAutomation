/**
 * /ask for an owner with a small book of earlier asks. The readings are the
 * gateway's own catalogue (READING_CATALOGUE), so the shelf has its real length.
 */
const READINGS = [
  {"id":"inventory.position","version":1,"title":"The recorded stock","question":"What stock is recorded for this item?","subject":"item","window":false,"meaning":"Live, shadow and in-transit quantities stay in the item's recorded ledger unit."},
  {"id":"inventory.low_stock","version":1,"title":"Below the recorded threshold","question":"Which active items are below their threshold?","subject":"none","window":false,"meaning":"Strictly below par; an unconfigured threshold is an assumption, including when its number looks ordinary."},
  {"id":"inventory.in_transit","version":1,"title":"Recorded in transit","question":"Which items have stock recorded in transit?","subject":"none","window":false,"meaning":"Positive quantities by item and unit; missing quantities remain unknown."},
  {"id":"inventory.locations","version":1,"title":"Where the stock is held","question":"Where is this item's recorded stock held?","subject":"item","window":false,"meaning":"Lot quantities by location and stock lane. A missing location is unassigned."},
  {"id":"inventory.movements","version":1,"title":"The movement record","question":"What changed this item's stock in this period?","subject":"item","window":true,"meaning":"Recorded net movements, keeping live and shadow lanes separate; not a reconstructed stock balance."},
  {"id":"orders.open","version":1,"title":"The open orders","question":"Which orders are still open?","subject":"none","window":false,"meaning":"Orders outside the current closed-status family, grouped by their actual state."},
  {"id":"orders.lines","version":1,"title":"What the order contains","question":"What does this order contain?","subject":"order","window":false,"meaning":"Recorded line quantities and units. Legacy header-only orders are labelled; an unproven case pack is not a physical bottle count."},
  {"id":"orders.late_deliveries","version":1,"title":"Past the stated delivery date","question":"Which open deliveries are past the date I specify?","subject":"none","window":true,"meaning":"Open orders with a stated date in the selected past-date window; a planned date is not a supplier promise."},
  {"id":"receipts.verified_line","version":1,"title":"The last verified receipt line","question":"What did the last verified receipt record for this item?","subject":"item","window":false,"meaning":"An explicitly linked line on a verified receipt or invoice, with its recorded price basis and currency provenance. No inferred freight allocation."},
  {"id":"sales.check_activity","version":1,"title":"The recorded checks","question":"How many closed checks and covers were recorded in this period?","subject":"none","window":true,"meaning":"Nonvoid closed checks and known covers. Missing covers are counted separately; no currency or revenue inference."},
  {"id":"sales.consumption","version":1,"title":"The consumption record","question":"What consumption was recorded for this item in this period?","subject":"item","window":true,"meaning":"Recorded millilitres and separate serving counts by glass/bottle; no unstated bottle-volume conversion."},
  {"id":"calendar.upcoming","version":1,"title":"The house calendar","question":"What is in the house calendar for this period?","subject":"none","window":true,"meaning":"Stored entries and supported recurring occurrences, applying cancellations and replacements once; no demand forecast."},
  {"id":"vendors.active","version":1,"title":"The attached vendors","question":"Which vendors are attached and active?","subject":"none","window":false,"meaning":"Owned vendors plus active authorized links; explicit revocation wins, and unlinked shared providers stay private."},
  {"id":"documents.waiting","version":1,"title":"Documents awaiting review","question":"Which documents are waiting for review?","subject":"none","window":false,"meaning":"Received, extracting and needs-review remain different states; documents are not all invoices."},
  {"id":"goals.targets","version":1,"title":"The posted targets","question":"What goals and targets are posted?","subject":"none","window":false,"meaning":"Active targets and deadlines, not progress inferred from a default zero."},
  {"id":"orders.due_today","version":1,"title":"Today's deliveries","question":"Which open deliveries are expected today?","subject":"none","window":false,"meaning":"Open orders whose stated delivery date is today (UTC), with their recorded state; a planned date is not a supplier promise."}
].map((r) => ({ ...r, shelves: [], shows: [], classes: [], allowedRoles: ['owner', 'manager'] }))

const cell = (id, label, value, unit) => ({ id, label, value, unit, provenance: 'stated' })
const folio = (n, utterance, reading_id, rows, at) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  origin: 'page', utterance, status: 'complete', reading_id, reading_version: 1, reading_args: {},
  reply_kind: 'reading',
  answer: { kind: 'reading', focus: rows.map((c) => ({ cellId: c.id })), finding: { readingId: reading_id, readingVersion: 1, outcome: 'complete', reason: null, asOf: at, trace: [], rows: [{ key: 'r', cells: rows }] } },
  failure_reason: null, previous_folio_id: null, created_at: at, completed_at: at,
  reading_chosen_by: 'page', pick_model: null, compose_model: null,
})
const FOLIOS = [
  folio(1, 'Which active items are below their threshold?', 'inventory.low_stock', [cell('c1', 'Items below', 4, 'items')], '2026-12-24T16:05:00Z'),
  folio(2, 'Which orders are still open?', 'orders.open', [cell('c2', 'Open orders', 6, 'orders')], '2026-12-24T09:40:00Z'),
  folio(3, 'Which open deliveries are expected today?', 'orders.due_today', [cell('c3', 'Due today', 2, 'orders')], '2026-12-23T08:15:00Z'),
]

// The app takes a house from the token only when its id is a real UUID; the
// measurer's default house id is not one, and without a house nothing is read.
const HOUSE = '11111111-1111-4111-8111-111111111111'
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64')
const TOKEN = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'e2e-test-user-001', email: 'dev@wineops.test', role: 'owner', restaurantId: HOUSE, app_metadata: { roles: [] }, exp: 9999999999 })}.sig`

export default {
  route: '/ask',
  storage: { accessToken: TOKEN, activeRestaurantId: HOUSE },
  now: '2026-12-25T09:30:00Z',
  // The book is the last thing to land: the house has to be known before it is asked for.
  ready: '.ak-entry',
  api({ path, method, user }) {
    if (path.endsWith('/auth/me')) return { user: { ...user, restaurantId: HOUSE } }
    if (path === '/organizations/branches') return [{ id: HOUSE, name: 'Meyhane Kaya', city: 'Izmir', country: 'TR', currency: 'TRY', role: 'owner', is_active: true, isActive: true }]
    if (path === '/ask/catalogue') return { readings: READINGS }
    if (path === '/ask/folios' && method === 'GET') return FOLIOS
    if (path === '/notifications/unread/count') return { count: 0 }
    if (path === '/house/counter') return { readAt: '2026-12-25T09:29:00Z', house: { id: HOUSE, currency: { state: 'recorded', code: 'TRY' } }, role: 'owner', registers: [] }
    if (path === '/settings/data-terms') return { readable: false }
    if (path === '/mail/summary') return { flag: false, mailbox: 'none', unread: 0 }
    if (path === '/procurement/documents') return { documents: [], total: 0 }
    return undefined
  },
}
