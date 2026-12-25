import { HOUSE, shell, storage } from './recommendations.mjs'

/** The catalogue as the gateway builds it: every valid dimension, measure and comparator, a few dozen built. */
const dim = (key, label, entityScoped, requires) => ({ key, label, entityScoped, requires })
const dimensions = [
  dim('overall', 'Overall', false, []), dim('day_of_week', 'Day of week', true, []), dim('daypart', 'Daypart', true, ['checks']),
  dim('table', 'Table', true, ['checks', 'tables']), dim('table_zone', 'Table zone', true, ['checks', 'tables']),
  dim('waiter', 'Server', true, ['checks']), dim('wine', 'Wine', true, ['consumption']),
  dim('wine_type', 'Wine category', true, ['consumption', 'inventory']), dim('vendor', 'Vendor', true, ['orders']),
  dim('venue_feature', 'Venue feature', true, ['venue', 'checks']),
]
const mea = (key, label, unit, requires) => ({ key, label, unit, requires })
const measures = [
  mea('revenue', 'sales', 'currency', ['checks']), mea('bottles', 'bottles sold', 'units', ['consumption']),
  mea('checks', 'checks', 'count', ['checks']), mea('avg_check', 'average check', 'currency', ['checks']),
  mea('covers', 'covers', 'count', ['checks']), mea('wine_attach_rate', 'wine attach rate', 'percent', ['checks']),
  mea('revenue_per_seat', 'sales per seat', 'currency', ['checks', 'tables']), mea('tip_pct', 'tip percentage', 'percent', ['checks']),
  mea('purchase_spend', 'purchasing spend', 'currency', ['orders']), mea('order_count', 'purchase orders', 'count', ['orders']),
  mea('consumption_qty', 'wine poured', 'units', ['consumption']), mea('inventory_value', 'inventory value', 'currency', ['inventory']),
  mea('days_of_cover', 'days of cover', 'units', ['inventory', 'consumption']), mea('stockout_risk', 'stockout risk', 'percent', ['inventory', 'consumption']),
]
const cmp = (key, label, template, requires) => ({ key, label, template, ...(requires ? { requires } : {}) })
const comparators = [
  cmp('vs_same_weekday', 'vs same weekday history', 'baseline'), cmp('vs_prev_period_7d', 'week over week', 'period'),
  cmp('vs_prev_period_30d', 'month over month', 'period'), cmp('trend_direction', 'trend', 'trend'),
  cmp('anomaly_day', 'unusual day', 'anomaly'), cmp('peer_rank', 'vs peer group', 'peer'),
  cmp('concentration', 'concentration', 'concentration'), cmp('goal_pace', 'pace vs goal', 'goal', ['goals']),
]
const sales = ['revenue', 'checks', 'avg_check', 'covers', 'wine_attach_rate', 'tip_pct']
const uses = {
  overall: [[...sales, 'bottles', 'purchase_spend', 'order_count', 'inventory_value', 'stockout_risk'], ['vs_same_weekday', 'vs_prev_period_7d', 'vs_prev_period_30d', 'trend_direction', 'anomaly_day', 'goal_pace']],
  day_of_week: [[...sales, 'bottles', 'purchase_spend'], ['vs_same_weekday', 'peer_rank', 'trend_direction']],
  daypart: [[...sales, 'bottles'], ['peer_rank', 'vs_prev_period_7d', 'trend_direction']],
  table: [[...sales, 'revenue_per_seat'], ['peer_rank', 'vs_prev_period_7d', 'trend_direction', 'anomaly_day']],
  table_zone: [[...sales, 'revenue_per_seat'], ['peer_rank', 'vs_prev_period_7d']],
  waiter: [[...sales, 'bottles'], ['peer_rank', 'vs_prev_period_7d', 'trend_direction', 'anomaly_day']],
  wine: [['bottles', 'consumption_qty', 'revenue', 'days_of_cover', 'stockout_risk', 'inventory_value'], ['peer_rank', 'vs_prev_period_7d', 'vs_prev_period_30d', 'trend_direction', 'concentration']],
  wine_type: [['bottles', 'consumption_qty', 'revenue', 'inventory_value'], ['peer_rank', 'vs_prev_period_7d', 'trend_direction', 'concentration']],
  vendor: [['purchase_spend', 'order_count'], ['peer_rank', 'vs_prev_period_30d', 'trend_direction', 'concentration']],
  venue_feature: [sales, ['peer_rank']],
}
const category = { purchase_spend: 'purchasing', order_count: 'purchasing', inventory_value: 'inventory', days_of_cover: 'inventory', stockout_risk: 'inventory' }
const by = { waiter: 'staff', table: 'tables', table_zone: 'tables' }
const BUILT = new Set(['vs_same_weekday', 'vs_prev_period_7d', 'peer_rank'])
const candidates = dimensions.flatMap((d) => uses[d.key][0].flatMap((m) => uses[d.key][1].map((c) => {
  const cc = comparators.find((x) => x.key === c)
  return {
    key: `${d.key}.${m}.${c}`, dimension: d.key, measure: m, comparator: c, template: cc.template,
    category: category[m] ?? by[d.key] ?? 'sales',
    requires: [...new Set([...d.requires, ...measures.find((x) => x.key === m).requires, ...(cc.requires ?? [])])],
    implemented: BUILT.has(c) && !['tip_pct', 'covers', 'order_count'].includes(m),
  }
})))
const available = ['consumption', 'orders', 'inventory', 'checks', 'goals']
const built = candidates.filter((c) => c.implemented)
const computable = built.filter((c) => c.requires.every((r) => available.includes(r)))
const byCategory = {}
for (const c of candidates) byCategory[c.category] = (byCategory[c.category] ?? 0) + 1

const live = (candidateKey, cat, entity, sentence, score) => ({ candidateKey, category: cat, sentence, score, entityKey: entity.toLowerCase(), entityLabel: entity, suppression: { key: `insight:${candidateKey}#${entity.toLowerCase()}#w:2026-12-21` } })
const insights = [
  live('waiter.avg_check.peer_rank', 'staff', 'Mehmet Can Özdemir', 'Mehmet Can Özdemir ranks #1 of 7 by average check, 47% above the group average (₺2.1k).', 3.1),
  live('waiter.avg_check.peer_rank', 'staff', 'Zeynep Aksoy', 'Zeynep Aksoy ranks #7 of 7 by average check, 25% below the group average (₺1.1k).', 2.4),
  live('overall.revenue.vs_same_weekday', 'sales', 'Tuesday', 'Tuesday sales came in 27% lower than your average Tuesday (₺61.5k vs ₺84.2k, over 8 past Tuesdays).', 3),
]

export default {
  route: '/recommendations/catalog',
  now: '2026-12-23T13:40:00Z',
  ready: '[data-testid="rc-catalog-row"]',
  storage,
  api(ask) {
    const { path, method, query } = ask, house = HOUSE
    if (method !== 'GET') return undefined
    if (path === '/analytics/insight-catalog/types') {
      return {
        total: candidates.length, byCategory, dimensions, measures, comparators, candidates, available,
        coverage: { catalogued: candidates.length, implemented: built.length, computable: computable.length, blockedOnData: built.length - computable.length, notBuilt: candidates.length - built.length },
      }
    }
    if (path === `/analytics/recommendations/${house}/actions`) return { items: [{ ruleKey: 'insight:daypart.bottles.peer_rank', status: 'dismissed' }, { ruleKey: 'insight:day_of_week.checks.peer_rank', status: 'dismissed' }] }
    if (path === `/analytics/insights/${house}`) {
      return { insights: insights.filter((i) => i.candidateKey === query.get('candidateKey')), suppressionsReadable: true, withheld: { dismissed: 1, snoozed: 0, done: 2 }, hiddenForYou: 0, personalSnoozesReadable: true }
    }
    return shell(ask)
  },
}
