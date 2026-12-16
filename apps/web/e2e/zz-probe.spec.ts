import { test, type Page } from '@playwright/test'
const B = process.env.E2E_REPORTS_URL!
const CARD = '.rp-sheet .react-grid-item:not(.react-grid-placeholder), .rp-stack > .rp-stack__item'
async function rec(page: Page) {
  await page.addInitScript((CARD) => {
    const w = window as any
    w.__f = []; w.__s = []
    const nm = (el: any) => el?.closest?.('.rp-stack__item,.react-grid-item')?.querySelector('h2')?.textContent ?? (el?.className || el?.nodeName)
    new PerformanceObserver((l) => { for (const e of l.getEntries() as any) w.__s.push({ t: Math.round(e.startTime), v: +e.value.toFixed(4), input: e.hadRecentInput, src: e.sources.map((s: any) => `${nm(s.node)}:${Math.round(s.previousRect.x)},${Math.round(s.previousRect.y)},${Math.round(s.previousRect.width)}x${Math.round(s.previousRect.height)}>${Math.round(s.currentRect.x)},${Math.round(s.currentRect.y)},${Math.round(s.currentRect.width)}x${Math.round(s.currentRect.height)}`) }) }).observe({ type: 'layout-shift', buffered: true })
    let last = ''
    const tick = () => {
      const c = Array.from(document.querySelectorAll(CARD)).map((e) => { const r = e.getBoundingClientRect(); return `${(e.querySelector('h2')?.textContent ?? '').slice(0, 9)}:${Math.round(r.x)},${Math.round(r.y + scrollY)},${Math.round(r.width)}x${Math.round(r.height)}/${(e.querySelector('.rp-cut__controls') as any)?.offsetHeight ?? '-'}` })
      const f = `scroll=${Math.round(scrollY)} doc=${document.documentElement.scrollHeight} focus=${(document.activeElement as any)?.getAttribute('aria-label') ?? document.activeElement?.textContent?.slice(0, 24)} | ${c.join(' | ')}`
      if (f !== last) { last = f; w.__f.push(`${Math.round(performance.now())} ${f}`) }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, CARD)
}
const mark = (p: Page, m: string) => p.evaluate((m) => { const w = window as any; w.__f.push(`## ${Math.round(performance.now())} ${m}`) }, m)
const dump = async (p: Page, tag: string) => { const d = await p.evaluate(() => { const w = window as any; const i = w.__f.findIndex((x: string) => x.startsWith('##')); const t = +w.__f[i].split(' ')[1]; return { f: w.__f.slice(i - 1), s: w.__s.filter((e: any) => e.t >= t) } }); console.log(`\n===== ${tag}\n` + d.f.join('\n') + '\nSHIFTS\n' + d.s.map((s: any) => JSON.stringify(s)).join('\n')) }
async function go(page: Page, w: number, h: number) {
  await page.setViewportSize({ width: w, height: h }); await rec(page); await page.goto(`${B}/reports`)
  await page.locator(CARD).first().waitFor(); await page.getByRole('button', { name: 'Arrange the sheet' }).click()
  await page.getByRole('button', { name: 'Rule it off' }).waitFor(); await page.waitForTimeout(1500)
}
for (const [w, h] of [[1440, 900], [375, 812]] as const) for (let i = 0; i < 4; i++) {
  test(`kbd ${w} #${i}`, async ({ page, request }) => {
    if (i === 0) await request.get(`${process.env.MOCK}/__reset`)
    await go(page, w, h)
    await mark(page, 'focus'); await page.getByRole('button', { name: /^Move / }).first().focus(); await page.waitForTimeout(200)
    for (const k of ['Space', 'ArrowDown', 'Space']) { await mark(page, k); await page.keyboard.press(k); await page.waitForTimeout(i % 2 ? 0 : 300) }
    await page.waitForTimeout(500); await dump(page, `kbd ${w} #${i}`)
    await page.getByRole('button', { name: 'Rule it off' }).click(); await page.waitForTimeout(500)
  })
}
for (const [w, h] of [[1440, 900], [375, 812]] as const) test(`trade ${w}`, async ({ page, request }) => {
  await request.get(`${process.env.MOCK}/__reset`); await go(page, w, h)
  const s = page.getByLabel(/^Show instead of/).first(); const o = s.locator('option', { hasText: ': trade places' }).first()
  await mark(page, 'trade ' + await s.getAttribute('aria-label') + ' -> ' + await o.textContent()); await s.focus(); await s.selectOption((await o.getAttribute('value'))!)
  await page.waitForTimeout(800); await mark(page, 'undo'); await page.getByRole('button', { name: /^Undo/ }).click(); await page.waitForTimeout(800); await dump(page, `trade ${w}`)
})
