#!/usr/bin/env node
/**
 * Opens pages with mocked data, screenshots them and measures how crowded they are.
 *
 *   node apps/web/e2e/ux/measure.mjs --out <dir> [--base http://127.0.0.1:5173] [--pages orders,calendar] [--against baseline.json]
 *
 * Needs a running dev server (`pnpm --filter @wineops/web dev --port 5173`).
 * Exits 1 when a page breaks a hard limit or got worse than --against, 2 when a
 * page could not be measured. A page that could not be measured is never a pass.
 */
import { chromium } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { newHouse } from './fixtures/_new-house.mjs'
import { chosenTheme, shared } from './fixtures/_shared.mjs'
import { compare, hardFailures, notes } from './limits.mjs'
import { readSpacing } from './spacing.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : fallback
}
const base = arg('base', 'http://127.0.0.1:5173')
const out = resolve(arg('out', join(process.cwd(), 'ux-out')))
const only = arg('pages', '').split(',').filter(Boolean)
const against = arg('against', '')
mkdirSync(out, { recursive: true })

// Must be a real v4 id: the app reads any other as "no restaurant is active" and draws an empty page.
const HOUSE = '6f1c2b1e-3a5d-4c7e-9b21-0d4e5f6a7b8c'
const USER = { userId: 'e2e-test-user-001', email: 'dev@wineops.test', name: 'Deniz Kaya', role: 'owner', restaurantId: HOUSE, emailVerified: true }
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, phone: { width: 375, height: 812 } }

const files = readdirSync(join(here, 'fixtures')).filter((f) => f.endsWith('.mjs') && !f.startsWith('_')).sort()
const fixtures = []
for (const f of files) {
  const name = f.replace(/\.mjs$/, '')
  if (only.length && !only.includes(name)) continue
  fixtures.push({ name, ...(await import(pathToFileURL(join(here, 'fixtures', f)).href)).default })
}
for (const fx of newHouse) if (!only.length || only.includes(fx.name) || only.includes('new')) fixtures.push(fx)
const missing = only.filter((p) => p !== 'new' && !fixtures.some((f) => f.name === p))
if (missing.length || !fixtures.length) {
  console.error(`No fixture for: ${missing.join(', ') || '(none found)'}`)
  process.exit(2)
}

/** Runs in the page. Counts only what a person can see. */
function readPage(selector) {
  const root = (selector && document.querySelector(selector)) ?? document.querySelector('main') ?? document.querySelector('#root')
  const vh = innerHeight
  const seen = (el) => {
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) return null
    return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ? r : null
  }
  const lum = ([r, g, b]) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  const rgba = (c) => (c.match(/[\d.]+/g) ?? []).map(Number)
  const backing = (el) => {
    const at = el.getBoundingClientRect(), x = at.left + at.width / 2, y = at.top + at.height / 2
    for (let e = el; e; e = e.parentElement) {
      // A sliding pill is painted by a positioned sibling, not by an ancestor.
      for (const sib of e.parentElement?.children ?? []) {
        if (sib === e || sib.contains(el)) continue
        const cs = getComputedStyle(sib)
        if (cs.position !== 'absolute') continue
        const b = sib.getBoundingClientRect(), c = rgba(cs.backgroundColor)
        if (b.left <= x && b.right >= x && b.top <= y && b.bottom >= y && (c.length === 3 || c[3] === 1)) return c
      }
      const s = getComputedStyle(e)
      if (s.backgroundImage !== 'none') return null
      const c = rgba(s.backgroundColor)
      if (c.length === 3 || c[3] === 1) return c
      if (c[3] > 0) return null // translucent: not measurable here, so not claimed
    }
    return [255, 255, 255]
  }
  let words = 0, foldWords = 0, longText = 0, longest = 0, lowContrast = 0
  const sizes = {}, long = [], faint = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const blocks = new Map()
  while (walker.nextNode()) {
    const node = walker.currentNode, el = node.parentElement
    const text = node.textContent.trim()
    if (!text || !el || ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName)) continue
    const r = seen(el)
    if (!r) continue
    const n = text.split(/\s+/).length
    words += n
    if (r.top < vh && r.bottom > 0) foldWords += n
    const cs = getComputedStyle(el), px = parseFloat(cs.fontSize)
    sizes[px] = (sizes[px] ?? 0) + n
    const block = el.closest('p,li,td,dd,h1,h2,h3,button,label') ?? el
    blocks.set(block, (blocks.get(block) ?? 0) + n)
    const bg = backing(el)
    if (bg && !el.closest('[disabled],[aria-disabled=true]')) {
      const [a, b] = [lum(rgba(cs.color)), lum(bg)].sort((x, y) => y - x)
      const ratio = (a + 0.05) / (b + 0.05)
      const need = px >= 24 || (px >= 18.66 && +cs.fontWeight >= 700) ? 3 : 4.5
      if (ratio < need) { lowContrast++; if (faint.length < 5) faint.push(`${text.slice(0, 40)} (${ratio.toFixed(2)})`) }
    }
  }
  for (const [b, n] of blocks) {
    longest = Math.max(longest, n)
    if (n > 25) { longText++; long.push({ n, text: b.textContent.trim().replace(/\s+/g, ' ').slice(0, 140) }) }
  }
  const controls = [...root.querySelectorAll('a[href],button,input,select,textarea,[role=button],[role=tab],[role=checkbox],[role=switch]')]
    .map((el) => ({ el, r: seen(el) })).filter((x) => x.r)
  // A hidden file input is pressed through the label drawn around it.
  const small = controls.filter(({ el, r }) => !((el.closest('label')?.getBoundingClientRect().height ?? 0) >= 44) && (r.height < 44 || r.width < 24) && !el.closest('p,li p') && el.type !== 'checkbox' && el.type !== 'radio')
  const unnamed = controls.filter(({ el }) => !(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.title || el.textContent.trim() || el.labels?.length || el.placeholder || el.querySelector('img[alt]:not([alt=""]),svg title')))
  return {
    words, foldWords, longText, longest,
    long: long.sort((a, b) => b.n - a.n).slice(0, 8),
    fontSizes: Object.keys(sizes).length, smallestFont: Math.min(...Object.keys(sizes).map(Number)),
    controls: controls.length, foldControls: controls.filter(({ r }) => r.top < vh && r.bottom > 0).length,
    smallTargets: small.length, unnamedControls: unnamed.length,
    headings: root.querySelectorAll('h1').length,
    screens: +(document.documentElement.scrollHeight / vh).toFixed(1),
    overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth),
    lowContrast, faint,
  }
}

/** The dialog's own label; asked only when an account never chose, which no fixture is. */
const THEME_QUESTION = /^Choose how Mudavym looks for you/

/**
 * Settled = nothing on the page says it is still loading, and the visible text
 * stopped changing for half a second. A page caught at "Reading the menu…"
 * holds still too, so holding still alone is not enough. `fx.ready` names what
 * the page shows once its data is in; `fx.loads` is for a fixture that measures
 * the loading state itself.
 */
async function settled(page, fx) {
  await page.waitForFunction((loads) => {
    const w = window, t = document.body.innerText
    if (w.__t !== t) { w.__t = t; w.__at = performance.now(); return false }
    if (performance.now() - w.__at <= 500) return false
    w.__waiting = loads ? null : (t.split('\n').map((l) => l.trim()).find((l) => /^(Reading|Loading|Opening|Working out|Comparing|Looking up|Checking|Fetching|One moment)\b.{0,120}(…|\.\.\.)$/.test(l)) ?? null)
    return !w.__waiting
  }, Boolean(fx.loads), { polling: 100, timeout: 45000 }).catch(async (e) => {
    const waiting = await page.evaluate(() => window.__waiting).catch(() => null)
    throw waiting ? new Error(`still loading: "${waiting}"`) : e
  })
}

async function visit(browser, fx, vpName) {
  const context = await browser.newContext({ viewport: VIEWPORTS[vpName], reducedMotion: 'reduce', hasTouch: vpName === 'phone', isMobile: vpName === 'phone', timezoneId: 'Europe/Istanbul' })
  const page = await context.newPage()
  if (fx.now) await page.clock.setFixedTime(new Date(fx.now))
  const user = { ...USER, role: fx.role ?? 'owner' }
  const unhandled = new Set(), errors = []
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)))
  await page.addInitScript(({ user, house, storage }) => {
    const b = (o) => btoa(JSON.stringify(o))
    localStorage.setItem('accessToken', `${b({ alg: 'HS256', typ: 'JWT' })}.${b({ sub: user.userId, email: user.email, role: user.role, restaurantId: house, app_metadata: { roles: [] }, exp: 9999999999 })}.sig`)
    localStorage.setItem('activeRestaurantId', house)
    for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v)
  }, { user, house: HOUSE, storage: fx.storage ?? {} })
  await page.route(/\/(api\/v1|socket\.io)\//, async (route) => {
    const req = route.request(), url = new URL(req.url())
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) })
    if (url.pathname.startsWith('/socket.io')) return route.abort()
    const path = url.pathname.replace(/^.*\/api\/v1/, '')
    const ask = { path, method: req.method(), query: url.searchParams, house: HOUSE, user }
    const own = chosenTheme(ask, (await fx.api?.(ask)) ?? shared(ask))
    if (own !== undefined) return own && own.__status ? json(own.body, own.__status) : json(own)
    if (path.endsWith('/auth/me')) return json({ user })
    if (/feature-flags\/.+/.test(path)) return json({ active: true, enabled: true })
    const branches = [{ id: HOUSE, name: 'Meyhane Kaya', role: user.role, is_active: true }]
    if (/^\/(restaurants|auth\/restaurants|restaurants\/mine)$/.test(path)) return json(branches)
    if (req.method() === 'GET') unhandled.add(`GET ${path}`)
    return json(req.method() === 'GET' ? { items: [] } : {})
  })
  const result = { page: fx.name, viewport: vpName, route: fx.route, legal: fx.legal }
  try {
    await page.goto(base + fx.route, { waitUntil: 'domcontentloaded', timeout: 45000 })
    await page.waitForSelector(fx.ready ?? 'main', { timeout: 30000 })
    await settled(page, fx)
    if (fx.act) {
      await fx.act(page)
      await settled(page, fx)
    }
    if (await page.getByRole('dialog', { name: THEME_QUESTION }).count()) throw new Error('the theme question covers the page')
    Object.assign(result, await page.evaluate(readPage, fx.root))
    result.spacing = await page.evaluate(readSpacing, fx.root)
    result.landed = new URL(page.url()).pathname
    if (result.landed !== fx.route.split('?')[0] && !fx.redirects) result.failed = `ended on ${result.landed}`
    await page.screenshot({ path: join(out, `${fx.name}.${vpName}.png`) })
    await page.screenshot({ path: join(out, `${fx.name}.${vpName}.full.png`), fullPage: true })
  } catch (e) {
    result.failed = String(e.message).split('\n')[0]
    await page.screenshot({ path: join(out, `${fx.name}.${vpName}.png`) }).catch(() => {})
  }
  result.unhandled = [...unhandled]
  result.errors = errors
  await context.close()
  return result
}

// A machine image can carry one Chromium that is not this Playwright's own build.
const preinstalled = '/opt/pw-browsers/chromium'
const browser = await chromium.launch(existsSync(preinstalled) ? { executablePath: preinstalled } : {})
const jobs = fixtures.flatMap((fx) => Object.keys(VIEWPORTS).map((vp) => [fx, vp]))
const results = []
await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, async () => {
  for (let j = jobs.shift(); j; j = jobs.shift()) results.push(await visit(browser, ...j))
}))
await browser.close()
results.sort((a, b) => (a.page + a.viewport).localeCompare(b.page + b.viewport))
writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2))

const before = against ? JSON.parse(readFileSync(against, 'utf8')) : []
let bad = 0, unmeasured = 0
console.log('page'.padEnd(20), 'view   ', 'words fold  long ctrl/fold small faint sizes screens')
for (const r of results) {
  if (r.failed) { unmeasured++; console.log(r.page.padEnd(20), r.viewport.padEnd(7), 'NOT MEASURED:', r.failed, r.errors[0] ?? ''); continue }
  const prev = before.find((b) => b.page === r.page && b.viewport === r.viewport)
  const problems = [...hardFailures(r), ...(against ? compare(prev, r) : [])]
  const noted = against ? notes(prev, r) : []
  if (problems.length) bad++
  console.log(r.page.padEnd(20), r.viewport.padEnd(7), String(r.words).padStart(5), String(r.foldWords).padStart(4), String(r.longText).padStart(4), `${r.controls}/${r.foldControls}`.padStart(8), String(r.smallTargets).padStart(5), String(r.lowContrast).padStart(5), String(r.fontSizes).padStart(5), String(r.screens).padStart(6), (problems.length ? ` FAIL ${problems.join('; ')}` : ' ok') + (noted.length ? `  note: ${noted.join('; ')}` : ''))
  for (const f of r.spacing) console.log(`   ${f.kind.padEnd(8)} ${f.at}${f.n > 1 ? ` x${f.n}` : ''}  ${f.detail}  "${f.text}"`)
}
process.exit(unmeasured ? 2 : bad ? 1 : 0)
