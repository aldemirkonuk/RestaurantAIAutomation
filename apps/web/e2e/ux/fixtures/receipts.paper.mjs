import documents from './documents.mjs'
import { answer, papers } from './receipts.mjs'

/** One paper open for checking, from the same busy week. */
export default {
  route: `/receipts?doc=${papers[0].id}`,
  ready: '[aria-label="Formatted document"] table',
  now: '2026-09-28T19:05:00+03:00',
  api: (req) => answer(req) ?? documents.api(req),
}
