import { test, expect, type Page } from '@playwright/test'
import { mockAuthState } from './auth.setup'

/**
 * /receipts opening cold at 375: nothing already on screen moves while the
 * three lanes' reads land one after another (r114 walk F-3: 0.0219 to 0.0911
 * on a phone). The reads answer apart and late on purpose, because that is the
 * order the real gateway answers in. Reduced motion asks for no animation at
 * all (ADR 0112), so both cells hold the same ceiling: none.
 */
const doc = (id: string, n: string, status: string) => ({
  id, doc_type: 'invoice', source_channel: 'email', doc_number: n, doc_date: '2026-08-28',
  status, currency: 'EUR', total: 220.8, freight: null, fuel_surcharge: null,
  split_case_fee: null, delivery_fee: null, tax: null, other_charges: null, ties_out: null,
  tie_out_delta: null, extraction_confidence: null, notes: null,
  created_at: '2026-08-28T10:00:00Z', order_id: null, line_count: 3,
})

async function mock(page: Page, queued: number, verified: number, lag: { queue: number; clean: number; verified: number }) {
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname.replace(/^.*\/api\/v1/, '')
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path.endsWith('/auth/me')) return route.fallback()
    if (path === '/procurement/documents' && req.method() === 'GET') {
      const s = url.searchParams.get('status')
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
      if (s === 'needs_review') {
        await wait(lag.queue)
        return json({ items: Array.from({ length: queued }, (_, i) => doc('q' + i, 'INV-' + (100 + i), 'needs_review')) })
      }
      if (s === 'received') {
        await wait(lag.clean)
        return json({ items: [] })
      }
      if (s === 'verified') {
        await wait(lag.verified)
        return json({ items: Array.from({ length: verified }, (_, i) => doc('v' + i, 'INV-' + (50 + i), 'verified')) })
      }
      return json({ items: [] })
    }
    // A finished house: the setup banner above the page is another page's shift.
    if (path === '/onboarding/progress') {
      return json({
        id: 'p1', user_id: 'u1', restaurant_id: 'r1', menu_uploaded: true, menu_current: true, vendor_added: true,
        team_member_invited: true, checklist_dismissed: true, activated: true, activated_at: '2026-08-01T00:00:00Z',
      })
    }
    if (path === '/procurement/documents/sale-cost-coverage') {
      return json({
        days: Number(url.searchParams.get('days') ?? 7), currency: 'EUR', food: '0.00', total: '0.00', checked: '0.00',
        partial: '0.00', estimate: '0.00', other: '0.00', sales: 0, notKept: 0, voided: 0, estimateDeliveries: [],
      })
    }
    return json(req.method() === 'GET' ? { items: [] } : {})
  })
}

for (const reduced of [false, true]) {
  test(`/receipts at 375 opens without a shift (${reduced ? 'reduced' : 'motion'})`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' })
    await mockAuthState(page, ['developer'])
    await mock(page, 8, 2, { queue: 1000, clean: 700, verified: 300 })
    await page.addInitScript(() => {
      const w = window as unknown as { __cls: number; __src: string[] }
      w.__cls = 0
      w.__src = []
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean; sources: { node: Element | null; previousRect: DOMRect; currentRect: DOMRect }[] }[]) {
          if (e.hadRecentInput) continue
          w.__cls += e.value
          for (const s of e.sources)
            w.__src.push(`${e.value.toFixed(4)} ${s.node?.tagName}.${((s.node as HTMLElement | null)?.className || '').toString().slice(0, 24)}[${(s.node as HTMLElement | null)?.getAttribute?.('data-testid') ?? ''}|${(s.node?.textContent ?? '').slice(0, 30)}] ${Math.round(s.previousRect.y)}+${Math.round(s.previousRect.height)} -> ${Math.round(s.currentRect.y)}+${Math.round(s.currentRect.height)}`)
        }
      }).observe({ type: 'layout-shift', buffered: true })
    })
    await page.goto('/receipts')
    await page.getByRole('button', { name: 'Not now' }).click({ timeout: 8000 }).catch(() => {})
    await expect(page.getByText(/8 awaiting review/)).toBeVisible({ timeout: 15000 })
    await expect(page.getByTestId('verified-lane')).toBeVisible({ timeout: 15000 })
    await page.waitForTimeout(1500)
    const { cls, src } = await page.evaluate(() => {
      const w = window as unknown as { __cls: number; __src: string[] }
      return { cls: w.__cls, src: w.__src }
    })
    expect(cls, src.join('\n')).toBe(0)
  })
}
