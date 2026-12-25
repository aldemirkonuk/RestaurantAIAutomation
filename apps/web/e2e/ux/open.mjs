/**
 * Opens the site in a real window, filled with the sample data the page
 * measurements use, so it can be walked through before it is live. Nothing
 * leaves the computer and nothing is saved.
 *   node apps/web/e2e/ux/open.mjs [--phone] [--staff] [--route /orders] [--check]
 */
import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { shared } from './fixtures/_shared.mjs'
import { newHouse } from './fixtures/_new-house.mjs'
import { HOUSE, storageFor } from './fixtures/dashboard.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const has = (f) => process.argv.includes(`--${f}`)
const PORT = 5199, base = `http://127.0.0.1:${PORT}`
const role = has('staff') ? 'staff' : 'owner'
const user = { userId: 'e2e-test-user-001', email: 'dev@wineops.test', name: 'Deniz Kaya', role, restaurantId: HOUSE, emailVerified: true }

/** One fixture per page: the plain one, or the staff one when it exists. */
const byRoute = new Map()
for (const f of readdirSync(join(here, 'fixtures')).filter((n) => /^[a-z-]+(\.staff)?\.mjs$/.test(n) && !n.startsWith('public-'))) {
  if (f.endsWith('.staff.mjs') && role !== 'staff') continue
  const fx = (await import(pathToFileURL(join(here, 'fixtures', f)).href)).default
  const path = fx.route.split('?')[0]
  if (f === 'landing.mjs' || (byRoute.has(path) && !f.endsWith('.staff.mjs'))) continue
  byRoute.set(path, fx)
}
for (const fx of newHouse) if (!byRoute.has(fx.route)) byRoute.set(fx.route, fx)
const fixtureFor = (path) => byRoute.get(path) ?? [...byRoute].find(([p]) => p !== '/' && path.startsWith(`${p}/`))?.[1]

const vite = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { cwd: join(here, '../..'), stdio: 'ignore', shell: process.platform === 'win32' })
const stop = () => vite.kill()
process.on('exit', stop)
process.on('SIGINT', () => process.exit(0))
for (let i = 0; ; i++) {
  if (await fetch(base).then((r) => r.ok, () => false)) break
  if (i > 60 || vite.exitCode !== null) { console.error('The site did not start. Is port 5199 in use?'); process.exit(1) }
  await new Promise((r) => setTimeout(r, 1000))
}

const preinstalled = '/opt/pw-browsers/chromium'
const browser = await chromium.launch({ headless: has('check'), ...(existsSync(preinstalled) ? { executablePath: preinstalled } : {}) })
const context = await browser.newContext(has('phone')
  ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, timezoneId: 'Europe/Istanbul' }
  : { viewport: { width: 1440, height: 900 }, timezoneId: 'Europe/Istanbul' })
const page = await context.newPage()
await page.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v) }, storageFor(role))
await page.route(/\/(api\/v1|socket\.io)\//, async (route) => {
  const req = route.request(), url = new URL(req.url()), method = req.method()
  const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) })
  if (url.pathname.startsWith('/socket.io')) return route.abort()
  const path = url.pathname.replace(/^.*\/api\/v1/, '')
  if (path.endsWith('/auth/me')) return json({ user })
  if (/^\/(restaurants|auth\/restaurants|restaurants\/mine)$/.test(path)) return json([{ id: HOUSE, name: 'Meyhane Kaya', role, is_active: true }])
  const ask = { path, method, query: url.searchParams, house: HOUSE, user }
  // The other pages answer only the part of the mail summary they show.
  const from = path.startsWith('/mail/') ? '/communications' : new URL(page.url()).pathname
  const own = (await fixtureFor(from)?.api?.(ask)) ?? shared(ask)
  if (own !== undefined) return own?.__status ? json(own.body, own.__status) : json(own)
  if (method !== 'GET') return json({ message: 'This is a preview, so nothing was saved.' }, 503)
  return json(/feature-flags\/.+/.test(path) ? { active: true, enabled: true } : { items: [] })
})
const clock = async (path) => { const now = fixtureFor(path)?.now; if (now) await page.clock.setFixedTime(new Date(now)) }
page.on('framenavigated', (f) => { if (f === page.mainFrame()) clock(new URL(f.url()).pathname).catch(() => {}) })

if (has('check')) {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 160)))
  await clock('/'); await page.goto(base)
  await page.waitForSelector('main h1', { timeout: 45000 })
  for (const path of byRoute.keys()) {
    const link = page.locator(`nav a[href="${path}"]`).first()
    const inApp = await link.isVisible().catch(() => false)
    if (inApp) await link.click(); else { await clock(path); await page.goto(base + path) }
    const ok = await page.waitForFunction(() => document.querySelector('main')?.innerText.trim().length > 40, null, { timeout: 20000 }).then(() => true, () => false)
    await page.waitForTimeout(700)
    const broken = await page.getByText(/something went wrong|could not (load|be read)|failed to load/i).count()
    console.log(path.padEnd(24), inApp ? 'link' : 'load', ok ? 'ok' : 'EMPTY', broken ? `${broken} failure text` : '', errors.splice(0).join(' | '))
  }
  await browser.close(); process.exit(0)
}
const i = process.argv.indexOf('--route'), first = i > 0 ? process.argv[i + 1] : '/'
await clock(first)
await page.goto(base + first)
console.log('Open. Close the window to stop.')
page.on('close', () => process.exit(0))
