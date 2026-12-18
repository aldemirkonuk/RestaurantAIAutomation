import { test, expect, type Page } from '@playwright/test'
import { mockAuthState } from './auth.setup'

/**
 * Seal a paper, and the next one opens: nothing the reader is looking at moves
 * (r110 F1). jsdom has no layout, so this is the only place the shift is seen.
 * The next paper has a different number of lines from the sealed one on
 * purpose: that is what moved the swipe block in the r109 walk (654 -> 418 px).
 * Counted from the key press until the next paper's lines have landed and the
 * card has settled. Reduced motion asks for no animation at all (ADR 0112); the
 * motion cells hold the same ceiling.
 */
const doc = (id: string, n: string, lineCount: number) => ({
  id, doc_type: 'invoice', source_channel: 'email', doc_number: n, doc_date: '2026-08-28',
  status: 'needs_review', currency: 'EUR', total: 220.8, freight: null, fuel_surcharge: null,
  split_case_fee: null, delivery_fee: null, tax: null, other_charges: null, ties_out: null,
  tie_out_delta: null, extraction_confidence: null, notes: null,
  created_at: '2026-08-28T10:00:00Z', order_id: null, line_count: lineCount,
})
const line = (i: number) => ({
  id: 'l' + i, line_no: i, vendor_sku: null, description: 'Albarino 2022 no ' + i, vintage: 2022,
  qty: 12, uom: 'cs', pack_size: 12, qty_bottles: 12, free_goods_qty: 0, unit_price: 18.4,
  line_total: 220.8, order_line_id: null, allowance: null,
})

/**
 * A real /canonical body (not a promise that never settles: that kept the sheet
 * on "Reading the document…" for BOTH papers, so the collapse the walk measured
 * could never happen). Both papers carry the same number of sheet lines, so the
 * only height change under test is the one the swap itself causes.
 */
const env = (value: unknown) => ({ value, source: 'extracted', confidence: null, revision: 1 })
const party = () => ({ name: env('SYNTHETIC Vendor'), vatIdentifier: env('0000000000'), identifier: env(null), address: env(null), electronicAddress: env(null) })
const canonicalFor = (id: string, number: string) => ({
  canonical: {
    documentId: id, restaurantId: 'rest-syn', docType: 'invoice', direction: 'issued_by_vendor', jurisdiction: 'US', revision: 1,
    layer1: {
      documentNumber: env(number), issueDate: env('2026-08-28'), typeCode: env('380'), currency: env('EUR'),
      paymentDueDate: env(null), paymentTerms: env(null), seller: party(), buyer: party(),
      purchaseOrderReference: env(null), despatchAdviceReference: env(null), precedingInvoiceReference: env(null),
      actualDeliveryDate: env(null), deliveryLocation: env(null),
      lines: Array.from({ length: 3 }, (_, i) => ({
        lineId: env(null), description: env('Albarino 2022 no ' + (i + 1)), sellerItemId: env(null), quantity: env(12), unit: env('case'),
        netPrice: env(18.4), priceBaseQuantity: env(12), priceBaseUnit: env('bottle'), netAmount: env(220.8),
        allowancesCharges: [], vatCategory: env(null), vatRate: env(null), vintage: env(2022), lot: env(null), formatMl: env(750), freeGoodsQty: env(0),
      })),
      allowancesCharges: [],
      totals: { linesNetTotal: env(220.8), allowancesTotal: env(0), chargesTotal: env(0), taxExclusiveAmount: env(220.8), taxAmount: env(null), taxInclusiveAmount: env(220.8), paidAmount: env(null), roundingAmount: env(null), amountDue: env(220.8) },
      vatBreakdown: [],
    },
    layer2: { providerId: null, vendorResolution: null, lines: [] },
    layer3: { lines: [], tiesOut: true, tieOutDeltaCents: 0, verdicts: [] },
  },
  deliveries: [], siblings: [], corrections: [],
  original: { imageUrl: null, reason: 'no original was stored for this document', contentType: null, filename: null, pages: null },
  intake: { status: 'needs_review', verdict: null, reason: null, sourceChannel: 'upload', extractionModel: null, sha256: 'abc', createdAt: '2026-08-28T10:00:00Z' },
})

async function mock(page: Page, counts: number[], detailDelay: number) {
  let queue = counts.map((c, i) => doc('d' + (i + 1), 'INV-' + (88 + i), c))
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname.replace(/^.*\/api\/v1/, '')
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path.endsWith('/auth/me')) return route.fallback()
    // Two reads the receipts page gained in the December train: answered in their
    // own shapes, saying nothing, so neither takes the paper-detail route below.
    if (path === '/procurement/documents/deposits-held') return json({ vendors: [], papersWithoutCurrency: 0 })
    // The bills row (r115 invoices-r115-5, #3235) reads the house's account codes on the Verified header.
    if (path === '/procurement/documents/export/account-codes') return json({ classes: [], codes: [] })
    if (path.startsWith('/pos-hub/under-cost/')) {
      const days = Number(url.searchParams.get('days') ?? 7)
      return json({
        days, from: '2026-12-10', to: '2026-12-17', currency: 'EUR', buttons: [], linesUnder: 0, underCents: 0,
        given: { lines: 0, costCents: 0 },
        apart: { taxWithheld: 0, costNotKept: 0, priceNotKept: 0, voided: 0, notOnACheck: 0 }, checks: 0,
      })
    }
    if (path === '/procurement/documents' && req.method() === 'GET') {
      return json({ items: url.searchParams.get('status') === 'needs_review' ? queue : [] })
    }
    // The till's cost strip above the lanes (r109 g2) has its own read, and the
    // detail route below would take `sale-cost-coverage` for a paper id: answer
    // it in its own shape, a quiet week with nothing to say.
    if (path === '/procurement/documents/sale-cost-coverage') {
      return json({
        days: Number(url.searchParams.get('days') ?? 7), currency: 'EUR', food: '0.00', total: '0.00', checked: '0.00',
        partial: '0.00', estimate: '0.00', other: '0.00', sales: 0, notKept: 0, voided: 0, estimateDeliveries: [],
      })
    }
    const one = path.match(/^\/procurement\/documents\/([^/]+)$/)
    if (one && req.method() === 'GET') {
      await new Promise((r) => setTimeout(r, detailDelay))
      const d = queue.find((q) => q.id === one[1])
      if (!d) return json({ message: 'gone' }, 404)
      return json({ document: d, lines: Array.from({ length: d.line_count }, (_, i) => line(i + 1)), links: [] })
    }
    if (path.endsWith('/held-costs')) return json({ taxBasisKnown: true, held: [] })
    if (path.endsWith('/price-moves')) return json({ thresholdPct: 10, paperCurrency: 'EUR', houseCurrency: 'EUR', lines: [] })
    // The first paper's sheet answers at once; the next one's answers late, as
    // the real gateway did in the walk. The held height must cover that gap.
    const sheet = path.match(/^\/procurement\/documents\/([^/]+)\/canonical$/)
    if (sheet) {
      const d = queue.find((q) => q.id === sheet[1]) ?? doc(sheet[1], 'INV-?', 1)
      if (sheet[1] !== 'd1') await new Promise((r) => setTimeout(r, 800))
      return json(canonicalFor(d.id, d.doc_number))
    }
    if (path.endsWith('/verify-seal-challenge')) return json({ challenge: 'seal-token' })
    const verify = path.match(/^\/procurement\/documents\/([^/]+)\/verify$/)
    if (verify && req.method() === 'POST') {
      queue = queue.filter((q) => q.id !== verify[1])
      return json({ ok: true })
    }
    return json(req.method() === 'GET' ? { items: [] } : {})
  })
}

/**
 * The next paper's detail answers late: 300 ms is the real gateway's usual lag
 * (r110 walk F1 pinned the collapse to this gap), 1200 ms a slow one. Both must
 * hold the same ceiling, 8 cells each.
 */
async function sealThenNext(page: Page, width: number, reduced: boolean, counts: number[], delay: number, cpuSlowdown = 1, sheetChunkDelay = 0) {
  if (sheetChunkDelay > 0) {
    await page.route('**/CanonicalDocumentPage*', async (route) => {
      await new Promise((r) => setTimeout(r, sheetChunkDelay))
      await route.fallback()
    })
  }
  await page.setViewportSize({ width, height: width === 375 ? 812 : 900 })
  await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' })
  if (cpuSlowdown > 1) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuSlowdown })
  }
  await mockAuthState(page, ['developer'])
  await mock(page, counts, delay)
  await page.goto('/receipts')
  await page.getByRole('button', { name: 'Not now' }).click({ timeout: 8000 }).catch(() => {})
  await page.locator('button[data-rc-id]', { hasText: 'INV-88' }).click()
  const swipe = page.getByRole('button', { name: /Swipe up to confirm/ })
  await expect(swipe).toBeEnabled({ timeout: 15000 })
  // The first paper's formatted sheet is on screen before the seal begins: the
  // room the next paper holds is the outgoing sheet's measured height
  // (HeldSheet), so this check needs that height to exist. The swipe is ready
  // as soon as the lines are; the sheet is a lazy chunk with its own read, and
  // on a cold CI dev server it can still be on the wire. A seal begun then
  // holds the unlanded frame (B5's seal hold, correctly), there is no sheet
  // height to hand on, and the next paper's sheet lands under the new card:
  // B6 run 47740382267 moved the handle 842.4375 px at 375 (the sheet's 1408
  // less the 566 px first-paint frame); main's code moves it 1408 px the same
  // way when the chunk is held back by hand. That is the cold-chunk race, not
  // the swap this file measures, and no floor can know a sheet that never drew.
  await expect(page.getByLabel('Formatted document')).toContainText('INV-88', { timeout: 15000 })
  await swipe.focus()
  await page.evaluate(() => {
    const w = window as unknown as { __cls: number; __src: string[] }
    w.__cls = 0
    w.__src = []
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean; sources: { node: Element | null; previousRect: DOMRect; currentRect: DOMRect }[] }[]) {
        if (e.hadRecentInput) continue
        w.__cls += e.value
        for (const s of e.sources) {
          const n = s.node as HTMLElement | null
          w.__src.push(`${e.value.toFixed(4)} ${n?.tagName}.${(n?.className || '').toString().slice(0, 24)} ${Math.round(s.previousRect.y)}+${Math.round(s.previousRect.height)} -> ${Math.round(s.currentRect.y)}+${Math.round(s.currentRect.height)}`)
        }
      }
    }).observe({ type: 'layout-shift', buffered: false })
    // The next paper's wait rows live only as long as its detail read (300 ms
    // here). Under CPU x6 the two polls below (the pressed row, then the rows)
    // can straddle that whole life: B5 CI waited 120 s for rows that had come
    // and gone. So the page itself notes the first moment the next paper is
    // open with its wait rows on screen, and where the handle stood then.
    //
    // Where it stands is its painted top less any translation still running on
    // it or its ancestors: the opening card settles in from -4 px (rc-settle,
    // 320 ms, about as long as the wait rows live), and a rect read inside that
    // entrance measured the entrance, not a shift. At rest this is the plain
    // rect, to the sub-pixel. The handle must also stay the same element: a
    // card remounted when its lines land would replay that entrance, and a
    // measure that sets the entrance aside could no longer see it.
    const layoutTop = (el: HTMLElement) => {
      let y = el.getBoundingClientRect().top + window.scrollY
      for (let n: HTMLElement | null = el; n; n = n.parentElement) {
        const t = getComputedStyle(n).transform
        if (t && t !== 'none') y -= new DOMMatrixReadOnly(t).m42
      }
      return y
    }
    const handle = () => Array.from(document.querySelectorAll('button')).find((el) => /Swipe up to confirm/.test(el.getAttribute('aria-label') ?? '')) ?? null
    const g = window as unknown as { __layoutTop: (el: HTMLElement) => number; __waitAt?: { top: number }; __waitHandle?: Element }
    g.__layoutTop = layoutTop
    const seen = new MutationObserver(() => {
      const opened = document.querySelector('button[data-rc-id][aria-pressed="true"]')?.textContent?.includes('INV-89')
      const row = document.querySelector('[data-testid="lines-wait-row"]')
      const b = handle()
      if (!opened || !row || row.getBoundingClientRect().height <= 0 || !b) return
      g.__waitAt = { top: layoutTop(b) }
      g.__waitHandle = b
      seen.disconnect()
    })
    seen.observe(document.body, { subtree: true, childList: true, attributes: true })
  })
  await page.keyboard.down('Space')
  await expect(page.locator('button[data-rc-id][aria-pressed="true"]')).toContainText('INV-89', { timeout: 15000 })
  await page.keyboard.up('Space')
  // The wait rows were on screen (no time limit beyond the test's, as before),
  // and the handle is measured from the moment they appeared.
  const { top: topBefore } = (await (await page.waitForFunction(() => (window as unknown as { __waitAt?: { top: number } }).__waitAt)).jsonValue()) as { top: number }
  const swipeTop = () => swipe.evaluate((el) => (window as unknown as { __layoutTop: (e: HTMLElement) => number }).__layoutTop(el as HTMLElement))
  await page.getByLabel('Quantity, line 1', { exact: true }).waitFor({ timeout: 10000 })
  await page.waitForTimeout(1200)
  const topAfter = await swipeTop()
  console.log(`SWIPE top ${topBefore} -> ${topAfter}`)
  const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls)
  console.log((await page.evaluate(() => (window as unknown as { __src: string[] }).__src)).join('\n'))
  console.log(`CLS seal->next ${reduced ? 'reduced' : 'motion'} ${width} ${counts.join('>')}: ${cls.toFixed(4)}`)
  expect(cls).toBeLessThan(0.05)
  // The handle the reader is about to use stays where it was while the lines land.
  expect(Math.abs(topAfter - topBefore)).toBeLessThanOrEqual(2)
  expect(await swipe.evaluate((el) => el === (window as unknown as { __waitHandle?: Element }).__waitHandle)).toBe(true)
}

for (const delay of [300, 1200]) {
for (const reduced of [false, true]) {
  for (const width of [375, 1440]) {
    for (const counts of [[3, 1, 5], [1, 5, 3]]) {
      test(`seal then next paper, CLS under 0.05: ${reduced ? 'reduced' : 'motion'} ${width} px, ${counts[0]} -> ${counts[1]} lines, detail ${delay} ms`, async ({ page }) => {
        test.setTimeout(90000)
        await sealThenNext(page, width, reduced, counts, delay)
      })
    }
  }
}
}

/**
 * The same seal on a slow device (B4 CI, run 47519689199). The router writes
 * `?doc=` in a transition; under load the queue's refetch committed first, the
 * pane fell to "not in this house's queue" for a moment, the held sheet lost
 * its floor, and the swipe went 1361 px down (CLS 0.94 at 375). A fast machine
 * never shows it, so this cell slows the CPU six times.
 */
for (const width of [375, 1440]) {
  test(`seal then next paper on a slow device (CPU x6), CLS under 0.05: motion ${width} px, 3 -> 1 lines, detail 300 ms`, async ({ page }) => {
    test.setTimeout(120000)
    await sealThenNext(page, width, false, [3, 1, 5], 300, 6)
  })
}

/**
 * The cold-chunk race of B6 run 47740382267, made to happen every time: the
 * formatted sheet's lazy chunk is held back 1500 ms, longer than the swipe
 * takes to be ready. The seal must wait for the first paper's sheet (see the
 * wait in sealThenNext); a seal begun over the unlanded frame moved the handle
 * 842.4375 px at 375, every run.
 */
test('seal then next paper, the sheet\'s chunk late (1500 ms): reduced 375 px, 1 -> 5 lines, detail 300 ms', async ({ page }) => {
  test.setTimeout(90000)
  await sealThenNext(page, 375, true, [1, 5, 3], 300, 1, 1500)
})
