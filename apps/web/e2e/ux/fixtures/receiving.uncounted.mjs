import receiving, { QUEUE, receivingApi } from './receiving.mjs'
/** No paper disagrees, but three deliveries were never counted, one of them past claiming. */
export default {
  ...receiving,
  storage: {},
  api: (r) => (r.path === '/procurement/receiving/queue' ? { ...QUEUE, items: [], totalAtRiskByCurrency: [] } : receivingApi(r)),
}
