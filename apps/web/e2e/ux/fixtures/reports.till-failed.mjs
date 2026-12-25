import reports from './reports.mjs'
/** The page leads on the till, and the till did not answer. */
export default {
  ...reports,
  ready: 'text=Read it again',
  api: (ask) => (/^\/analytics\/pos-revenue\//.test(ask.path) ? { __status: 503, body: { message: 'The till did not answer in time.' } } : reports.api(ask)),
}
