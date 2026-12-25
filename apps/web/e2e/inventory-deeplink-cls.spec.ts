import * as fs from 'fs'
import { test, expect, type Browser } from '@playwright/test'
import { MOCK_USER as BASE } from './auth.setup'

/**
 * /inventory?open=<good>, measured in a browser (r115 inventory-6): the list, the drawer
 * and everything the drawer reads land one after another, and what is already
 * drawn should hold still. The gateway is mocked; each read answers at its own time.
 *
 * Measured 2026-12-15: 0.0350 at 1440 px with reduced motion, 0.0339 with motion, 0.0057
 * at 375 px. The drawer is 0.0011 of it; the rest is the list behind it (a column
 * that reflows just after the rows land, and the price cell as the advice lands). So the
 * drawer is pinned on its own.
 */
const R = '11111111-1111-4111-8111-111111111111'
const ID = '22222222-2222-4222-8222-222222222222'
const USER = { ...BASE, restaurantId: R, role: 'owner' as const }
const LOG = process.env.MEASURE_LOG
const good = (id: string, displayName: string, kind = 'spirit') => ({
  id, wineId: null, displayName, kind, uom: 'bottle', stockLive: 6, shadowStock: null, thresholdMin: 2,
  reorderPoint: null, wac: 12, lastSettledCost: 12, previousSettledCost: null, rollupReadable: true,
  settledCostsReadable: true, analyticsReadable: true, velocityPerDay: 0.5, daysOfCover: 12,
  usageSource: 'sales', usageSince: '2026-11-15T00:00:00Z', usageUntil: '2026-12-15T00:00:00Z', usageQty: 15,
  locations: [], locationsReadable: true, bottleSizeMl: 700,
})
const ITEMS = [good(ID, 'House Gin'), ...Array.from({ length: 14 }, (_, i) => good(`33333333-3333-4333-8333-3333333333${String(i).padStart(2, '0')}`, `Good ${i + 1}`))]
const group = (lines: unknown[]) => ({ readable: true, lines, source: 'recipes' })
const cost = { perServe: 2.1, perServeExact: 2.1, priced: 2, of: 2, complete: true, partial: 0 }
const serves = { servesFromStock: 140, servesWhy: null, goodShare: null, section: null }
const drink = (cocktailId: string, name: string) => ({
  cocktailId, name, price: 12, hasRecipe: true, yieldServes: 1, lineCount: 2, cost, ...serves,
  uses: [{ label: 'House Gin', qtyEntered: 30, unitCode: 'ml' }],
})
/** path suffix -> [answered after ms, body] */
const READS: Record<string, [number, unknown]> = {
  '/settings/currency': [300, { restaurantId: R, code: 'USD', country: 'US', readable: true, reason: null, statedAt: null }],
  [`/storage-locations/${R}`]: [450, []],
  [`/storage-locations/${R}/mappings`]: [450, []],
  [`/inventory/${R}/nutrition/coverage`]: [600, { recordedItemIds: [], houseItems: 15 }],
  '/procurement/items-to-name': [600, { viewer: { mayName: true, mayNameReason: null }, deliveries: [] }],
  '/procurement/documents': [600, []],
  '/inventory/research': [600, { items: [] }],
  '/pricing/advice': [600, { restaurantId: R, generatedAt: '2026-12-15T00:00:00Z', wines: [], target: { bottlePct: null, glassPct: null, bandPct: null, set: false, pourConfirmed: false, pourMl: null }, counts: {} }],
  [`/inventory/${R}`]: [400, ITEMS],
  [`/inventory/${R}/use-counts`]: [500, { counts: { [ID]: 2 } }],
  [`/inventory/${R}/item/${ID}/nutrition`]: [700, {
    item: { id: ID, name: 'House Gin', kind: 'spirit', uom: 'bottle' }, suggestedBasis: '100ml', figures: null, allergens: [],
  }],
  [`/inventory/${R}/item/${ID}/figures`]: [900, {
    waste: { readable: true, qty30d: 2, given30d: 1, value30d: 24, source: 'Wasted and given-away stock in the last 30 days, from the stock ledger, kept apart. Value uses each line’s cost, else the current average cost.', entries: [], byReason: [], total: 2 },
    countGap: { readable: true, last: [{ countedAt: '2026-12-10T10:00:00Z', expected: 13, counted: 12, variance: -1, by: 'A', money: -12 }], source: 'The last 5 counts, newest first. Money is the gap at the current average cost.' },
    costTrend: { readable: true, points: null, changePct: null, source: 'What each delivery cost is not shown yet: no record here keeps a delivery’s final price once its stock is used up or moved.' },
    onOrder: { readable: true, sent: [], unsent: [], arrivingInBookUnit: 0, source: 'orders' },
  }],
  [`/inventory/${R}/item/${ID}/used-in`]: [1000, {
    item: { id: ID, kind: 'spirit', displayName: 'House Gin' }, soldAs: group([]),
    inCocktails: group([{ cocktailId: 'c1', name: 'Negroni', quantity: 30, unit: 'ml' }]), namedNotLinked: group([]),
  }],
  [`/recipes/${R}/items/${ID}/dishes`]: [1100, { dishes: [] }],
  [`/recipes/${R}/items/${ID}/drinks`]: [1200, { drinks: [drink('c1', 'Negroni'), drink('c2', 'Martini')] }],
}

async function measure(browser: Browser, width: number, reduced: boolean) {
  const ctx = await browser.newContext({
    viewport: { width, height: width < 768 ? 812 : 900 }, isMobile: width < 768, hasTouch: width < 768,
    reducedMotion: reduced ? 'reduce' : 'no-preference',
  })
  const page = await ctx.newPage()
  await page.addInitScript(({ R, sub }) => {
    const h = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
    const b = btoa(JSON.stringify({ sub, restaurantId: R, app_metadata: { roles: ['developer'] }, exp: 9999999999 }))
    localStorage.setItem('accessToken', `${h}.${b}.e2e-test-sig`)
    const w = window as unknown as { __cls: number; __drawer: number; __shifts: string[] }
    w.__cls = 0
    w.__drawer = 0
    w.__shifts = []
    type Src = { node?: HTMLElement; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; startTime: number; hadRecentInput: boolean; sources?: Src[] }[]) {
        if (e.hadRecentInput) continue
        w.__cls += e.value
        if ((e.sources ?? []).some((x) => x.node?.closest?.('[role="dialog"]'))) w.__drawer += e.value
        w.__shifts.push(`${e.value.toFixed(4)} @${Math.round(e.startTime)} ` + (e.sources ?? []).map((s) =>
          `${s.node?.dataset?.testid ?? (s.node?.className ? s.node.tagName + '.' + s.node.className : null) ?? s.node?.parentElement?.className ?? '?'} x${Math.round(s.previousRect.x)}>${Math.round(s.currentRect.x)} y${Math.round(s.previousRect.y)}>${Math.round(s.currentRect.y)} w${Math.round(s.previousRect.width)}>${Math.round(s.currentRect.width)} h${Math.round(s.previousRect.height)}>${Math.round(s.currentRect.height)}`).join(' | '))
      }
    }).observe({ type: 'layout-shift', buffered: true })
  }, { R, sub: BASE.userId })
  const unanswered = new Set<string>()
  if (LOG) page.on('console', (m) => m.type() === 'error' && /TypeError|\bat \w/.test(m.text()) && fs.appendFileSync(LOG, `PAGE ${m.text().slice(0, 900)}\n`))
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '')
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path.endsWith('/auth/me')) return json({ user: USER })
    if (path === '/organizations/branches') return json([{ id: R, name: 'Test House', city: null, chain_id: null, chain_name: null }])
    if (path === '/settings/feature-flags/check') return json({ enabled: true, active: true })
    if (path === '/providers' || path === '/wines') return json([])
    const read = READS[path]
    if (read) {
      await new Promise((r) => setTimeout(r, read[0]))
      return json(read[1])
    }
    unanswered.add(path)
    return json({ message: 'not answered in this test' }, 503)
  })
  await page.goto(`/inventory?open=${ID}`)
  await page.getByTestId('ivd-head').waitFor({ timeout: 30000 })
  await page.waitForTimeout(4000)
  const out = await page.evaluate(() => {
    const w = window as unknown as { __cls: number; __drawer: number; __shifts: string[] }
    return { cls: w.__cls, drawer: w.__drawer, shifts: w.__shifts }
  })
  const chip = await page.getByTestId('ivd-used-slot').innerText()
  if (LOG) {
    fs.appendFileSync(LOG, `${width} ${reduced ? 'reduced' : 'motion'} CLS ${out.cls.toFixed(4)} drawer ${out.drawer.toFixed(4)} chip="${chip}"\n  ${out.shifts.join('\n  ')}\n  unanswered: ${[...unanswered].join(' ')}\n`)
    await page.screenshot({ path: `${LOG}-${width}-${reduced ? 'r' : 'm'}.png` })
  }
  await ctx.close()
  return out
}

for (const width of [1440, 375])
  for (const reduced of [false, true])
    test(`a good opened from a link holds still, ${width} px, ${reduced ? 'reduced' : 'motion'}`, async ({ browser }) => {
      test.setTimeout(90000)
      const { cls, drawer } = await measure(browser, width, reduced)
      expect(drawer).toBeLessThan(0.002)
      expect(cls).toBeLessThan(0.1)
    })
