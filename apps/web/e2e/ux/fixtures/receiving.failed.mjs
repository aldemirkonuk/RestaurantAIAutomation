import { NOW } from './receiving.mjs'
/** Every read this page makes, refused or down. */
export default { route: '/receiving', now: NOW, api: ({ path }) => (/^\/(procurement|house\/day)/.test(path) ? { __status: 503, body: { message: 'The gateway did not answer in time.' } } : undefined) }
