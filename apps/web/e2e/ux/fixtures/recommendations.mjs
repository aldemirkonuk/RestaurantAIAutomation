import { shared } from './_shared.mjs'

/** A busy meyhane on a Wednesday afternoon: most rules firing, one source unread, one goal unread. */
const NOW = '2026-12-23T13:40:00Z'
const DAY = 86_400_000
/** The app takes its house from the session's token and only a versioned uuid (`isUuid`, AuthContext). */
export const HOUSE = '7c1e5a90-3b42-4d8f-9a61-2f0d84c6b713'
const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64')
export const storage = {
  accessToken: `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: 'e2e-test-user-001', email: 'dev@wineops.test', role: 'owner', restaurantId: HOUSE, app_metadata: { roles: [] }, exp: 9999999999 })}.sig`,
  activeRestaurantId: HOUSE,
}
/** The shell's reads in a house that is resolved. */
export function shell(ask) {
  const { path, user } = ask
  if (path.endsWith('/auth/me')) return { user: { ...user, restaurantId: HOUSE } }
  if (path === '/mail/summary') return { waitingPeople: 3, inToday: 11, zone: { zone: 'Europe/Istanbul' } }
  if (path === '/procurement/documents') return { items: [], hasMore: false }
  if (path === '/notifications/unread/count') return { count: 7 }
  if (path === '/house/counter') return { readAt: NOW, house: { id: HOUSE, currency: { state: 'recorded', code: 'TRY' } }, role: 'owner', registers: [] }
  if (path === '/settings/data-terms') return { version: 3, changedSince: {}, acceptance: null, current: true, yours: { current: true }, jev: { enabled: true, effective: true, pausedBecause: null } }
  return shared({ ...ask, house: HOUSE })
}
const at = (days, h = 9) => new Date(Date.parse(NOW) - days * DAY - (13 - h) * 3_600_000).toISOString()
const date = (days) => new Date(Date.parse(NOW) + days * DAY).toISOString().slice(0, 10)

/** The keys the gateway builds: a rule with no subject and no period is keyed by the period it fired in. */
function keys(rule, urgency, subject, period) {
  if (subject) {
    const s = subject.toLowerCase()
    return { insight: `${rule}#${s}#${period ?? '*'}`, subject: `${rule}#${s}#*`, rule }
  }
  const fire = { now: 'fire:day:2026-12-23', this_week: 'fire:week:2026-W52', this_month: 'fire:month:2026-12' }[urgency]
  const k = `${rule}#*#${period ?? fire}`
  return { insight: k, subject: k, rule }
}

const rec = (ruleKey, category, urgency, score, seen, observation, recommendation, rationale, more = {}) => {
  const k = keys(ruleKey, urgency, more.subject, more.periodKey)
  return {
    ruleKey, category, urgency, score, observation, recommendation, rationale,
    subject: null, periodKey: null, pinned: false, acted: false, status: 'active', feedback: null,
    assignedTo: null, assignedName: null, updatedAt: null, firstSeenAt: seen === null ? null : at(seen),
    suppression: { key: k.insight, scope: 'insight', keys: k }, ...more,
  }
}

const standing = [
  rec('sales_below_weekday_baseline', 'sales', 'now', 3, 0,
    'Tuesday sales came in 27% lower than your average Tuesday (₺61.5k vs ₺84.2k, over 8 past Tuesdays).',
    'Tonight: brief the floor on top-margin picks, run one by-the-glass feature, and pair your strongest server with the weakest section.',
    'Same-weekday baselines remove day-of-week mix, so the gap is execution or traffic. The levers you control same-day are selling behavior and features.',
    { subject: 'Tuesday', periodKey: 'd:2026-12-22' }),
  rec('stockout_imminent', 'inventory', 'now', 3, 1,
    'Kavaklıdere Ancyra Kalecik Karası 2022 has a 82% chance of stocking out before a 7-day replenishment (on hand: 6).',
    'Place the order today — reorder point is 24 bottles. If the vendor is slow, split the order across two vendors.',
    "Stockout probability is computed from this wine's own demand variance; above 40%, waiting for the weekly order cycle usually means an empty slot on the list."),
  rec('weekly_demand_slide', 'sales', 'this_week', 2.5, 2,
    'Bottles sold fell 14% vs the previous 7 days (212 vs 246).',
    'Schedule a staff tasting on the two highest-margin slow movers this week and add a pairing prompt to the specials script — attach rate is the fastest week-scale lever.',
    'A week-over-week slide with stable inventory usually reflects selling energy, not assortment; tastings measurably lift server advocacy.',
    { subject: 'Overall', periodKey: 'w:2026-12-21' }),
  rec('plowhorse_repricing', 'efficiency', 'this_week', 2.5, 12,
    '7 wines sell fast but earn below-median margin (top: Doluca Kav Boğazkere-Öküzgözü 2021).',
    'Raise those prices 5–8% or renegotiate cost on the next PO — volume holds on small moves for high-velocity wines.',
    'Menu-engineering plowhorses are proven demand with underpriced margin; small price moves on high-velocity items compound faster than any new listing.',
    { assignedTo: 'm3', assignedName: 'Elif Yıldırım-Karahasanoğlu', updatedAt: at(3) }),
  rec('margin_to_target', 'pricing', 'this_week', 2.4, 5,
    '14 prices sit outside your target margin: 11 below it, 3 above it. 9 more cannot be judged (no recorded cost or no price).',
    'Yakut Kırmızı 75cl: Raise the bottle to ₺1,180. Sarafin Chardonnay 2023: Raise the bottle to ₺1,640. Villa Doluca Beyaz: Lower the glass to ₺235. Accept each on Inventory, under Your price. Nothing changes until you do.',
    "Price = cost / (1 - target) is the price that exactly earns the margin you set, from this house's recorded cost and its own target, never the market average."),
  rec('goal_behind_g1', 'goals', 'this_week', 2.2, 4,
    'Goal "Wine revenue for December" is behind its pace (58% done).',
    "Pick the single biggest lever from the insight feed for this goal's category and commit to it for 7 days before adding anything else.",
    'Behind-pace goals fail from diffusion; one measured lever per week beats five untracked ones.'),
  rec('goal_behind_g2', 'goals', 'this_week', 2.2, 1,
    'Goal "Hold purchasing spend under the winter ceiling" is on course to go over its ceiling (91% of it used, read on 22 Dec).',
    "Pick the single biggest lever from the insight feed for this goal's category and commit to it for 7 days before adding anything else.",
    'Behind-pace goals fail from diffusion; one measured lever per week beats five untracked ones.'),
  rec('puzzle_activation', 'efficiency', 'this_week', 2, 19,
    '5 high-margin wines barely move (top: Suvla Grand Reserve Karasakız 2019).',
    'Put one puzzle wine by-the-glass this week with a one-line story on the menu; rotate weekly and keep whichever converts.',
    'Puzzles already carry the margin — they only need visibility; BTG placement is the cheapest demand test you have.'),
  rec('spend_acceleration', 'purchasing', 'this_week', 2, 6,
    'Purchasing spend is up 38% vs the prior 30 days (₺412,300).',
    'Audit open orders against days-of-cover before the next PO run; push slow-mover orders a cycle and consolidate to hit vendor volume breaks.',
    'Spend accelerating faster than demand converts cash into shelf risk — days-of-cover is the arbiter of which orders can wait.'),
  rec('staff_spread', 'staff', 'this_week', 2, 8,
    'Mehmet Can Özdemir ranks #1 of 7 by average check, 47% above the group average (₺2.1k).',
    'Have the top seller run a 15-minute pre-shift on their pitch, and mirror their table-visit timing with one underperformer this week.',
    'A wide per-server spread on the same menu is trainable technique, not luck — peer shadowing closes it faster than incentives.',
    { acted: true, updatedAt: at(1) }),
  rec('pairing_promotion', 'basket', 'this_week', 1.8, 15,
    'Izgara ahtapot and Urla Karası land on the same check 2.6× more than chance — a pairing worth promoting.',
    'Print that pairing on the menu insert and add it to the server script — proven co-purchase is the cheapest upsell you own.',
    'A lift well above 1 means guests already believe in the combination; promotion just removes the discovery step.'),
  rec('weekday_gap', 'sales', 'this_week', 1.5, 41,
    'Saturday is reliably your strongest day; Monday the weakest.',
    'Move staff training, deliveries, and inventory counts to Monday; test a Monday-only offer (corkage-free, flight special) rather than discounting strong days.',
    'Weekday seasonality is structural — schedule costs into the trough and promotions where marginal demand is elastic, never where the room fills itself.'),
  rec('dead_stock_capital', 'inventory', 'this_month', 2, 33,
    '₺148,200 is locked in inventory that has not moved in 90 days (top: Corvus Rarum 2017).',
    'Build a weekend flight or staff-pick feature from the top three idle wines; if untouched after two weeks, discount to cost and reinvest the cash in A-class movers.',
    'Idle bottles pay storage and tie up cash with zero margin velocity — GMROI rises fastest by converting them back to working capital.',
    { pinned: true, updatedAt: at(2) }),
  rec('vendor_concentration', 'risk', 'this_month', 2, 62,
    'Purchasing is highly concentrated (HHI 5120 — effectively 1.9 vendors).',
    'Request quotes from one alternative vendor for your top category this month and move 10–20% of volume to establish the relationship before you need it.',
    'A single-vendor book means one delivery failure cascades into stockouts; a warm second source is cheap insurance priced in minutes of email.'),
  rec('revenue_concentration', 'risk', 'this_month', 1.8, 62,
    'Revenue rides on very few wines (Gini 0.71).',
    "Protect the top sellers' stock first (raise their service level to 98%), then use pairing prompts to spread demand to adjacent wines.",
    'Concentrated revenue makes one stockout a P&L event — buffer the heroes and diversify demand, in that order.'),
  rec('price_locks_to_review', 'pricing', 'this_month', 1.4, 9,
    '3 locked prices at this house need a look: 2 outside your target margin, 1 not on the current menu.',
    'Look at them on Menu, under Locked prices: keep, change and keep locked, move to the right wine, or release. A lock never ends by itself.',
    'A lock holds a price against every menu, correction and accepted advice until a person ends it, so the only way a lock that no longer fits is noticed is to say so.'),
  rec('margin_advice_blind', 'pricing', 'this_month', 1.2, 9,
    '9 prices cannot be judged against your target margin: this house has no recorded cost for those wines.',
    'Receive the next delivery against its invoice (or record what you paid) so each wine carries a cost. Until then those wines get no price advice, and no margin is claimed for them.',
    'A margin needs a cost. An unknown cost is reported as unknown, never as a healthy margin (ADR 0051).'),
  rec('delivery_window_clash', 'logistics', 'this_month', 1, null,
    'Three deliveries were booked inside the same service hour on two Fridays this month.',
    'Ask one vendor to move its Friday window to before 11:00.', null),
]

const goal = (id, name, metric_key, target_value, current_value, deadline, more = {}) =>
  ({ id, name, metric_key, target_value, current_value, deadline, direction: 'at_least', status: 'active', source_rule_key: null, ...more })
const goals = [
  goal('g1', 'Wine revenue for December', 'wine_revenue', '980000.00', '568400.00', '2026-12-31'),
  goal('g2', 'Hold purchasing spend under the winter ceiling', 'purchase_spend', '450000.00', '409500.00', '2026-12-31', { direction: 'at_most', source_rule_key: 'spend_acceleration' }),
  goal('g3', 'Average check across the floor', 'avg_check', '1650.00', '1588.00', '2027-01-15'),
  goal('g4', 'Keep the cellar near forty days', 'days_of_inventory', '40.00', null, null, { direction: 'at_most' }),
]
const progress = {
  total: 4, truncated: false,
  goals: [
    { goal: goals[0], unit: 'currency', current: 568400, target: 980000, progressPct: 0.58, onTrack: false, daysLeft: 8 },
    { goal: goals[1], unit: 'currency', current: 409500, target: 450000, progressPct: 0.91, onTrack: false, daysLeft: 8 },
    { goal: goals[2], unit: 'currency', current: 1588, target: 1650, progressPct: 0.96, onTrack: true, daysLeft: 23 },
    { goal: goals[3], unreadable: true, reason: 'inventory counts did not answer' },
  ],
}

// Mondays the house is shut carry no row: the window is sparse, never zero.
const dailySeries = Array.from({ length: 23 }, (_, i) => i).filter((i) => new Date(date(i - 22)).getUTCDay() !== 1)
  .map((i) => ({ date: date(i - 22), revenue: 58000 + ((i * 7919) % 61000), checks: 40 + (i % 9) * 6 }))

const scenario = (id, name, metricKey, metricLabel, range, more = {}) => ({
  id, name, question: `Hold ${name.toLowerCase()} by a date.`, metricKey, metricLabel, needsMetric: metricKey ? null : 'a measure the engine does not keep',
  direction: 'at_least', period: 'month', range, cuttingId: null, cuttingWhy: 'No cutting draws this figure yet.', cuttingAnswers: null, producer: null, ruleKeys: [], servable: !!metricKey, ...more,
})
const none = { kind: 'none', why: 'A level depends on the size of the room, so no operator source publishes one.' }
const scenarios = {
  caveat: 'These ranges come from operators elsewhere, not from this house.', basis: 'The book reads no house.',
  counts: { total: 4, servable: 3, needsAMetric: 1 },
  scenarios: [
    scenario('wine-revenue-lift', 'Lift wine revenue', 'wine_revenue', 'Wine revenue', none),
    scenario('hold-purchasing-spend', 'Hold purchasing spend', 'purchase_spend', 'Purchasing spend', none, { direction: 'at_most' }),
    scenario('wine-attach-rate', 'More checks leave with wine', 'wine_attach_rate', 'Wine attach rate', none),
    scenario('table-turn', 'Turn the terrace faster', null, null, none),
  ],
}

const subscription = {
  armed: true, armedFlag: 'DIGEST_SENDER', served: true, servedReason: null, unsubscribeLinkReady: true,
  house: { set: true, enabled: true, hour: 7, urgencyFloor: 'this_week' },
  timeZone: { zone: 'Europe/Istanbul', isFallback: false }, isMember: true,
  subscription: { frequency: 'weekly', weekday: 1, subscribedAt: at(60), updatedAt: at(60), unsubscribedAt: null, unsubscribedVia: null },
  preferences: { email: true, quietHours: { enabled: false, start: '22:00', end: '07:00' }, usingDefaults: false },
  willReceive: true, blockers: [], nextDueAt: '2026-12-28T04:00:00Z',
  lastSend: { periodKey: '2026-12-21', frequency: 'weekly', dueAt: at(2, 4), claimedAt: at(2, 4), finishedAt: at(2, 4), sentAt: at(2, 4), outcome: 'sent', reason: null, entriesCount: 11 },
  lastLetter: { periodKey: '2026-12-21', sentAt: at(2, 4), ruleKeys: ['plowhorse_repricing', 'margin_to_target', 'goal_behind_g1', 'puzzle_activation', 'spend_acceleration', 'staff_spread', 'pairing_promotion', 'weekday_gap', 'table_turn_slowdown', 'waste_spike', 'stock_count_overdue'] },
  houseLastPost: { periodKey: '2026-12-21', sent: 4, atCap: false },
}

export default {
  route: '/recommendations',
  now: NOW,
  ready: '[data-testid="rc-entry"]',
  storage,
  api(ask) {
    const { path, method, query, user } = ask, house = HOUSE
    if (method !== 'GET') return undefined
    const base = `/analytics/recommendations/${house}`
    if (path === base) {
      return {
        recommendations: standing, rulesEvaluated: 21, generatedAt: NOW,
        stateCounts: { active: standing.length, snoozed: 3, dismissed: 6, done: 14 },
        suppressed: 4, suppressionsReadable: true, hiddenForYou: 2, personalSnoozesReadable: true,
        priceAdviceReadable: true, priceAdviceReason: null, sourcesUnread: ['pour history'],
      }
    }
    if (path === `${base}/actions`) {
      const status = query.get('status')
      const some = { snoozed: standing.slice(3, 6), dismissed: standing.slice(6, 12), done: standing.slice(2, 9) }[status] ?? []
      return { items: some.map((r) => ({ ...r, ruleKey: r.suppression.key, status, reason: status === 'dismissed' ? 'not_relevant' : null, snoozeUntil: status === 'snoozed' ? `${date(4)}T09:00:00Z` : null, updatedAt: at(3), firstSeenAt: null, suppression: undefined, ruleWide: false, undoableByYou: true })) }
    }
    if (path === `${base}/history`) return { items: standing.slice(6, 14).map((r, i) => ({ ...r, ruleKey: r.suppression.key, status: i % 3 ? 'done' : 'dismissed', reason: i % 3 ? null : 'not_relevant', updatedAt: at(3 + i), firstSeenAt: null, suppression: undefined, ruleWide: false })) }
    if (path === `${base}/snoozed-for-me`) return { items: [] }
    if (path === `${base}/digest`) return { set: true, digestEnabled: true, digestHour: 7, digestMinUrgency: 'this_week', recipientEmail: null, lastSentAt: at(2, 4) }
    if (path === `/analytics/exclusions/${house}`) return { items: [{ businessDate: '2026-12-09', reason: 'private_event', createdAt: at(13) }, { businessDate: '2026-12-15', reason: 'pos_outage', createdAt: at(7) }], readable: true, problem: null }
    if (path === `/analytics/goals/${house}/progress`) return progress
    if (path === `/analytics/goals/${house}`) return goals
    if (path === '/analytics/goal-scenarios') return scenarios
    if (path === `/analytics/pos-revenue/${house}`) return { posConnected: true, from: date(-22), to: date(0), dailySeries, salesWithheld: false }
    if (path === `/analytics/insights/${house}`) return { insights: [], suppressionsReadable: true }
    if (path === '/recommendations/digest/subscription') return subscription
    if (/^\/(team|restaurants)\/.*(team|members)/.test(path) || path.startsWith('/team')) {
      return [{ id: 'm1', display_name: user.name, role: 'owner' }, { id: 'm2', display_name: 'Mehmet Can Özdemir', role: 'manager' }, { id: 'm3', display_name: 'Elif Yıldırım-Karahasanoğlu', role: 'manager' }]
    }
    return shell(ask)
  },
}
