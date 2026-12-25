/** One October Thursday in a busy house: a hundred entries over three days, two threads, and one register that did not answer. */
const TILL_CHECKS = ['A-2291', 'A-2290', 'A-2289', 'A-2288', 'A-2287', 'A-2286', 'A-2285']
const at = (dayBack, hour, minute, second = 0) => new Date(Date.UTC(2026, 9, 22 - dayBack, hour - 3, minute, second)).toISOString()
let n = 0
const row = (source, occurredAt, summary, detail, correlationId = null) => ({ id: `0f3c${String(++n).padStart(4, '0')}-3a5d-4c7e-9b21-0d4e5f6a7b8c`, source, occurredAt, correlationId, summary, detail })
const THREAD = '7d1e0a44-52c1-4f0e-8d9b-2f6a1b3c4d5e'
const RETURN = 'b81c5f20-9a37-4d62-a1e4-77c0d9e8f612'

const check = (d, h, m, id, closed = true) => row('pos_checks', at(d, h, m, 12), `POS check ${id}${closed ? ' closed' : ' opened'} (toast)`, { externalCheckId: id, source: 'toast', itemCount: 6 })
const stock = (d, h, m, type, change, uom, reason, thread) => row('inventory_transactions', at(d, h, m, 41), `Stock ${type} (${type === 'sale' ? 'pos' : 'manual'}): ${change > 0 ? '+' : '−'}${Math.abs(change)} ${uom ?? 'of an unrecorded unit'}`, { inventoryId: `i${m}`, transactionType: type, source: type === 'sale' ? 'pos' : 'manual', quantityChange: change, uom, unitRead: true, reason }, thread)
const doc = (d, h, m, type, num, status, total, thread) => row('procurement_documents', at(d, h, m, 3), `${type}${num ? ` #${num}` : ''} → ${status}`, { docType: type, docNumber: num, status, total }, thread)
const audit = (d, h, m, actor, action, entity, reason, thread) => row('system_audit_log', at(d, h, m, 27), `${actor} ${action} on ${entity}`, { actorType: actor, action, entityType: entity, entityId: `x${m}`, reason }, thread)
const agent = (d, h, m, name, type, confidence, output, thread) => row('decision_log', at(d, h, m, 55), `${name}: ${type}`, { agentName: name, decisionType: type, confidence, output }, thread)

const evening = (d) => TILL_CHECKS.map((c, i) => check(d, 21 - Math.floor(i / 3), 38 - i * 5, `${c}${d ? `-${d}` : ''}`, !(d === 0 && i === 0)))
const EVENTS = [
  ...evening(0),
  stock(0, 21, 20, 'sale', -2, 'bottle', 'Sevilen Isabey Sauvignon Blanc 2023'),
  agent(0, 20, 41, 'invoice-matcher', 'price_change_flagged', 0.92, { supplier: 'Ege Bağ Şarapçılık ve Gıda Dağıtım Ltd. Şti.', change: '+11%' }, THREAD),
  doc(0, 20, 40, 'invoice', 'EGE2026000004417', 'needs_review', 48250.75, THREAD),
  stock(0, 17, 52, 'delivery', 24, 'bottle', 'Öküzgözü Boğazkere Büyük Rezerv 2019', THREAD),
  audit(0, 17, 50, 'user', 'received', 'procurement_order', 'Selin Aydın counted 24 of 24', THREAD),
  audit(0, 14, 5, 'user', 'approved', 'procurement_order', 'Below the agreed line', THREAD),
  doc(0, 12, 14, 'receipt', null, 'verified', 1840),
  agent(0, 11, 2, 'reorder-planner', 'order_proposed', 0.81, { lines: 6 }),
  audit(0, 9, 31, 'user', 'role_changed', 'restaurant_member', 'Emre Şahin runs Sunday service from this week'),
  ...evening(1),
  stock(1, 18, 9, 'count', -3, 'bottle', 'Chamlija Papaskarası: counted 9, the ledger said 12'),
  doc(1, 16, 47, 'credit_note', 'KRD-0098', 'matched', -3120, RETURN),
  audit(1, 16, 45, 'user', 'returned', 'procurement_order', 'İki şişe mantarlı geldi, tedarikçi fotoğrafı onayladı', RETURN),
  stock(1, 15, 20, 'adjustment', -2, null, 'Breakage on the terrace', RETURN),
  agent(1, 10, 12, 'menu-advisor', 'price_advice_written', null, { wines: 4 }),
  audit(1, 9, 5, 'system', 'exported', 'generated_report', 'Through the till, 30 days'),
  ...evening(2),
  doc(2, 13, 33, 'invoice', 'MRMR-2026-10-0771', 'posted', 18960),
  stock(2, 12, 58, 'delivery', 12, 'keg', 'Haftalık fıçı teslimatı'),
  audit(2, 11, 20, 'user', 'updated', 'restaurant_feature_flag', null),
  row('system_audit_log', null, 'system migrated on procurement_document', { actorType: 'system', action: 'migrated', entityType: 'procurement_document', entityId: 'x0', reason: null }),
]

EVENTS.sort((a, b) => String(b.occurredAt ?? '').localeCompare(String(a.occurredAt ?? '')))

export function api({ path, method, query, house }) {
  if (method !== 'GET') return undefined
  const q = query instanceof URLSearchParams ? Object.fromEntries(query) : (query ?? {})
  if (path === `/logs/timeline/${house}`) {
    const thread = q.correlationId || null
    const events = EVENTS.filter((e) => (thread ? e.correlationId === thread : e.source !== 'decision_log') && (!q.before || (e.occurredAt && e.occurredAt <= q.before)))
    return { events, correlationId: thread, sourcesQueried: ['pos_checks', 'decision_log', 'inventory_transactions', 'procurement_documents', 'system_audit_log', ...(thread ? ['event_store'] : [])], failedSources: thread ? [] : ['decision_log'], window: 100, hasMore: !thread && !q.before, nextCursor: !thread && !q.before ? at(2, 11, 20, 27) : null }
  }
  if (path === '/ux/experiments/note_close_control/report') return { experimentKey: 'note_close_control', ratio: { die: 20, plain: 80 }, decidedOn: '2026-09-05', founderWords: 'lets try both, 80 percent simple 20 percent signature', question: 'Does the hold gesture on a written note help a person close it, or does it make them hesitate?', arm: 'plain', assignedAt: '2026-09-08T08:11:34Z', exposures: 46, completed: 39, abandoned: 7, since: '2026-09-08T08:11:34Z', houseScopedOnly: true, running: true, winnerArm: null }
  return undefined
}

export default { route: '/logs', now: '2026-10-22T21:40:00+03:00', api }
