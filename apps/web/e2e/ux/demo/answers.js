/**
 * The real app, answering itself from the sample data, so it can be opened as
 * a private web page before it is live. Nothing is sent and nothing is saved.
 * "#staff" in the address opens a waiter's view.
 */
import { shared } from '../fixtures/_shared.mjs'
import { newHouse } from '../fixtures/_new-house.mjs'
import { HOUSE, storageFor } from '../fixtures/dashboard.mjs'

const role = location.hash === '#staff' ? 'staff' : 'owner'
const user = { userId: 'e2e-test-user-001', email: 'dev@wineops.test', name: 'Deniz Kaya', role, restaurantId: HOUSE, emailVerified: true }

const byRoute = new Map()
const all = import.meta.glob('../fixtures/[a-z]*.mjs', { eager: true })
for (const file of Object.keys(all).sort()) {
  const name = file.split('/').pop()
  if (!/^[a-z-]+(\.staff)?\.mjs$/.test(name) || name.startsWith('public-') || name === 'landing.mjs') continue
  const staff = name.endsWith('.staff.mjs')
  if (staff && role !== 'staff') continue
  const path = all[file].default.route.split('?')[0]
  if (staff || !byRoute.has(path)) byRoute.set(path, all[file].default)
}
for (const fx of newHouse) if (!byRoute.has(fx.route)) byRoute.set(fx.route, fx)
const current = () => {
  const path = location.pathname
  return byRoute.get(path) ?? [...byRoute].find(([p]) => p !== '/' && path.startsWith(`${p}/`))?.[1]
}

try {
  for (const [k, v] of Object.entries(storageFor(role))) localStorage.setItem(k, v)
} catch { /* the page says it is signed out */ }

// Each sample page was written for one moment, so "today" is that moment there.
const RealDate = Date
const now = () => (current()?.now ? RealDate.parse(current().now) : RealDate.now())
globalThis.Date = new Proxy(RealDate, {
  construct: (T, args, N) => Reflect.construct(T, args.length ? args : [now()], N === globalThis.Date ? T : N),
  apply: () => new RealDate(now()).toString(),
  get: (T, k) => (k === 'now' ? now : Reflect.get(T, k)),
})

async function answer(url, method) {
  const path = url.pathname.replace(/^.*\/api\/v1/, '')
  if (path.endsWith('/auth/me')) return { user }
  if (/^\/(restaurants|auth\/restaurants|restaurants\/mine)$/.test(path)) return [{ id: HOUSE, name: 'Meyhane Kaya', role, is_active: true }]
  const ask = { path, method, query: url.searchParams, house: HOUSE, user }
  // The other pages answer only the part of the mail summary they show.
  const from = path.startsWith('/mail/') ? byRoute.get('/communications') : current()
  const own = (await from?.api?.(ask)) ?? shared(ask)
  if (own !== undefined) return own
  if (method !== 'GET') return { __status: 503, body: { message: 'This is a preview, so nothing was saved.' } }
  return /feature-flags\/.+/.test(path) ? { active: true, enabled: true } : { items: [] }
}

const realFetch = globalThis.fetch.bind(globalThis)
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.href)
  if (!url.pathname.includes('/api/v1/')) return realFetch(input, init)
  const own = await answer(url, (init?.method ?? input.method ?? 'GET').toUpperCase())
  await new Promise((r) => setTimeout(r, 180))
  return new Response(JSON.stringify(own?.__status ? own.body : own), { status: own?.__status ?? 200, headers: { 'content-type': 'application/json' } })
}

history.replaceState(null, '', '/')
