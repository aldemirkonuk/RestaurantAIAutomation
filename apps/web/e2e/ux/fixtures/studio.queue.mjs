/** Studio's approval queue: three overrides waiting, one with a contributor's progress. */
import { now, storage } from './_studio.mjs'

const row = (n, extra) => ({
  id: `ov-${n}`, submission_id: `s-${n}`, actor_id: `actor-000${n}`, old_confidence: 0.6, reason: null, citation_url: null,
  promotion_status: 'pending', created_at: `2026-12-2${n - 1}T18:0${n}:00Z`, actor_email: 'selin@kav.example', actor_role: 'developer', ...extra,
})
const queue = [
  row(1, { wine_name: 'Urla Karası', vintage: '2021', field_name: 'region', old_value: 'İzmir', new_value: 'Urla', reason: 'The label names Urla.', citation_url: 'https://example.com/urla' }),
  row(1, { id: 'ov-1b', wine_name: 'Narince Reserve', vintage: '2022', field_name: 'grape_variety', old_value: null, new_value: 'Narince', actor_role: 'certified_contributor', trust_count: 3 }),
  row(1, { id: 'ov-1c', wine_name: 'Kalecik Karası', vintage: '2023', field_name: 'producer', old_value: 'Vinkara Sarap', new_value: 'Vinkara' }),
]

export default {
  route: '/studio/queue',
  now,
  storage,
  ready: 'main table',
  api: ({ path }) => (path === '/studio/queue' ? { queue, total: queue.length } : undefined),
}
