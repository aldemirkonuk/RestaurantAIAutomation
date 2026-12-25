import { answer } from './receipts.mjs'

const at = (day, time = '09:00') => `2026-09-${String(day).padStart(2, '0')}T${time}:00+03:00`

const reports = [
  ['Week 39 purchasing: what we bought, from whom, and what moved', 'procurement_history', 28, 'completed'],
  ['Cellar count, 1 September to 27 September', 'inventory_summary', 27, 'completed'],
  ['Wine by the glass: sales and cost', 'sales_analysis', 24, 'completed'],
  ['Alkollü içecek kayıt defteri, Ağustos 2026', 'compliance_report', 21, 'failed'],
  ['Week 38 purchasing', 'procurement_history', 21, 'completed'],
  ['August money summary for the accountant', 'financial_summary', 5, 'completed'],
  ['Cellar count, August', 'inventory_summary', 1, 'completed'],
  ['Week 37 purchasing', 'procurement_history', 14, 'completed'],
  ['Rakı and spirits sales, August', 'sales_analysis', 3, 'pending'],
  ['Week 36 purchasing', 'procurement_history', 7, 'completed'],
  ['July money summary for the accountant', 'financial_summary', 2, 'completed'],
  ['Cellar count, July', 'inventory_summary', 1, 'completed'],
].map(([title, reportType, day, status], i) => ({
  id: `r0000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, restaurantId: 'house', title, reportType, status,
  pdfUrl: status === 'completed' ? `https://files.example.test/report-${i}.pdf` : null, excelUrl: null, csvUrl: i % 3 === 1 ? `https://files.example.test/report-${i}.csv` : null,
  summary: i === 0 ? '41 papers from 8 vendors came to ₺312,480.90. Rakı Göbek rose 4.1%; one delivery from Ege Şarap ve İçecek Dağıtım is short by a case.' : status === 'failed' ? null : 'Written from the papers and counts checked in the period.',
  periodStart: '2026-09-21', periodEnd: '2026-09-27', createdAt: at(day),
}))

const drafts = [
  ['Ege Şarap ve İçecek Dağıtım A.Ş.', 'PO-2026-2209', 'Urla Karası Bağ Bozumu', 28],
  ['Bornova Meşrubat', 'PO-2026-2198', null, 26],
  ['Marmara Rakı ve Alkollü İçecekler Pazarlama A.Ş.', 'PO-2026-2187', 'Rakı Göbek 70cl', 24],
].map(([providerName, orderNumber, wineName, day], i) => ({
  id: `a-${i}`, orderId: `ord-${i}`, providerId: `v${i}`, emailType: 'negotiation', roundCount: 1, createdAt: at(day, '16:10'), constraintFlags: null, draftContent: 'Merhaba,', orderNumber, quantity: 60, quotedPrice: null, wineName, providerName, providerEmail: 'satis@example.test', subject: `${orderNumber}`, sendRequest: null,
}))

const orders = [
  ['PO-2026-2088', 'Kemeraltı Kuruyemiş', '2026-08-19', 40, true, 2140, 'TRY'],
  ['PO-2026-2051', 'Çeşme Zeytinyağı ve Gıda Sanayi', '2026-08-04', 55, false, 18600, 'TRY'],
].map(([orderNumber, providerName, expectedDate, daysPast, confirmed, totalCost, currency], i) => ({ orderId: `late-${i}`, orderNumber, providerId: `v${i}`, providerName, expectedDate, daysPast, confirmed, choices: [{ key: 'receive', route: `/receiving?order=late-${i}` }, { key: 'cancel' }], totalCost, currency }))

const SOURCES = ['pos_checks', 'inventory_transactions', 'procurement_documents', 'system_audit_log']
const events = Array.from({ length: 64 }, (_, i) => ({
  id: `e-${i}`, source: SOURCES[i % 4], occurredAt: new Date(Date.parse(at(28, '18:40')) - i * 37 * 60e3).toISOString(), correlationId: null,
  summary: ['Table 14 closed at ₺4,820.00', '12 bottles of Bornova Misketi counted in', 'EGE2026000041207 read, 9 lines', 'Deniz Kaya changed a par level'][i % 4], detail: {},
}))

export default {
  route: '/documents-reports',
  now: '2026-09-28T19:05:00+03:00',
  api(req) {
    const { path, method, house } = req
    if (method !== 'GET') return undefined
    if (path === '/reports') return { reports, total: 57 }
    if (path === '/conversations/threads') return { conversations: [], threads: [], total: 38, page: 1, limit: 20, totalPages: 2 }
    if (path === '/procurement/conversations/active') return drafts
    if (path === '/procurement/incomplete-orders') return { forYou: true, sentence: null, orders, afterDays: 30 }
    // One source did not answer: the log's counts are a floor.
    if (path === `/logs/timeline/${house}`) return { events, correlationId: null, sourcesQueried: [...SOURCES, 'decision_log'], failedSources: ['decision_log'], window: 100, hasMore: false, nextCursor: null }
    return answer(req)
  },
}
