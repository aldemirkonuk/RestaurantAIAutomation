const AGENTS = ['menu_builder', 'inventory_watch', 'vendor_reply_reader', 'invoice_extraction', 'price_index_sweeper', 'demand_forecaster', 'notification_agent', 'reservation_reconciler', 'recipe_costing', 'procurement_negotiator', 'calendar_reminders', 'wine_library_enrichment', 'pos_check_ingest', 'staff_schedule_solver', 'compliance_expiry_watch', 'distributor_site_sweep', 'sales_goal_scenarios', 'vendor_scorecard', 'document_quality_gate', 'ask_answerer']
const reads = ({ path, method }) => {
  if (method !== 'GET') return undefined
  if (path === '/health/access') return { platformOperator: true }
  if (path === '/health/agents') return { scope: 'platform', observedAt: '2026-12-25T09:00:00Z', agents: AGENTS.map((agent_name, i) => ({ agent_name, version: i % 5 === 4 ? null : `1.${i}.0`, status: i % 7 === 3 ? 'error' : 'running', healthy: i % 7 === 3 ? false : i === 12 ? null : true })) }
  if (path === '/health/providers') return { providers: [['anthropic', 'Anthropic', 'Reads mail, menus and invoices', 'Configured'], ['gemini', 'Google Gemini', 'Email intelligence and photo reading', 'Configured'], ['twilio', 'Twilio', 'Text messages', 'Not configured'], ['stripe', 'Stripe', 'Cards on file', 'Not configured'], ['resend', 'Resend', 'Outgoing mail', 'Configured'], ['openweather', 'OpenWeather', 'Weather for the calendar', 'Configured']].map(([id, name, desc, status]) => ({ id, name, desc, status, configured: status === 'Configured' })) }
  if (path === '/health/ready') return { status: 'ready', checkedAt: '2026-12-25T09:00:00Z', commit: 'e0b2ef12a7106b11eba6a9ad6ebdac6765961ae8', bootedAt: '2026-12-25T01:00:00Z', checks: { database: 'ok' } }
  if (path === '/communications/webhooks/gmail/status') return { configured: true }
  if (path === '/health/agent-operations') return { operations: Array.from({ length: 18 }, (_, i) => ({ id: `r${i}`, agent_name: AGENTS[i], action: i % 3 ? 'restart' : 'stop', status: ['succeeded', 'failed', 'unknown'][i % 3], requested_at: `2026-12-${String(24 - i).padStart(2, '0')}T10:00:00Z`, completed_at: i % 3 === 2 ? null : `2026-12-${String(24 - i).padStart(2, '0')}T10:00:20Z`, remote: i % 3 === 2 ? 'absent' : 'settled' })) }
  return undefined
}
export default { route: '/admin', now: '2026-12-25T09:00:00Z', api: reads }
