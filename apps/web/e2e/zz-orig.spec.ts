/**
 * Reports: "no bugs when cards switch places", in a real browser (r104 g6).
 *
 * vitest/jsdom cannot lay out react-grid-layout (it measures width 0), so the
 * arrange maths is pinned in `rp-arrange.test.ts` and THIS file pins what only
 * a browser can: cards that never overlap after a swap, a page that never
 * scrolls sideways, a swap that moves nothing else (layout shift), and a
 * layout that survives a reload. r113 g7 adds the other two ways cards change
 * places: "Show instead" an analysis already on the sheet (trade places) and
 * one that is not (a change of subject, after which the sheet closes the gap).
 * r115: below 768 px the sheet is a plain stack with no grid (`Sheet.tsx`), so
 * a drag moves nothing there by design; the phone's pointer path is the Move
 * grip and the placing bar's buttons. The drag test runs where there is a grid,
 * and the phone has its own two tests at the foot of this file.
 *
 * It needs the real gateway: run it against the local stack
 * (`p4-scratch/local-stack.sh up <worktree>`, web on 127.0.0.1:3410, which
 * signs in as the seeded owner on open) with
 *
 *   E2E_REPORTS_URL=http://127.0.0.1:3410 pnpm exec playwright test reports-arrange
 *
 * Without E2E_REPORTS_URL every test here is skipped, and says why: the CI
 * smoke lane has mocked auth and no gateway, which this page cannot be read on.
 */
import { expect, test, type Page } from '@playwright/test'

const BASE = process.env.E2E_REPORTS_URL
test.skip(!BASE, 'needs the local stack: set E2E_REPORTS_URL (e.g. http://127.0.0.1:3410)')

// Down at both widths: one column right is a real move on the grid, but it pushes
// the neighbour down and leaves the reading order as it was.
const VIEWPORTS = [
  { name: '1440', width: 1440, height: 900, move: 'ArrowDown' },
  { name: '375', width: 375, height: 812, move: 'ArrowDown' },
] as const

/**
 * Cumulative layout shift, summed from EVERY layout-shift entry. The usual CLS
 * leaves out shifts within 500 ms of an input, which is exactly the window a
 * keyboard swap or a drag lives in, so counting only the rest would pass a
 * swap that moved the page.
 */
async function watchShift(page: Page) {
  await page.addInitScript(() => {
    Object.assign(window, { __cls: 0 })
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as Array<{ value: number }>)
        (window as unknown as { __cls: number }).__cls += e.value
    }).observe({ type: 'layout-shift', buffered: true })
  })
}

/**
 * One card selector for both layouts: the grid's items at 768 px and up, the
 * stack's items below it (`Sheet.tsx` mounts the Grid only when not stacked, so
 * at 375 no `.react-grid-item` exists).
 */
const CARD = '.rp-sheet .react-grid-item, .rp-stack > .rp-stack__item'
const cards = (page: Page) => page.locator(CARD)

/** Titles in reading order: top to bottom, then left to right. */
async function order(page: Page): Promise<string[]> {
  return page.evaluate((card) =>
    Array.from(document.querySelectorAll(card))
      .map((el) => {
        const r = el.getBoundingClientRect()
        // The heading is on the card in both modes; the grip only while arranging.
        const name = el.querySelector('h2.rp-cut__title')?.textContent?.trim() ?? ''
        return { name, y: Math.round(r.top), x: Math.round(r.left) }
      })
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map((c) => c.name),
    CARD,
  )
}

async function expectSound(page: Page, width: number) {
  const rects = await cards(page).evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect()
      return { l: r.left, t: r.top, r: r.right, b: r.bottom }
    }),
  )
  expect(rects.length).toBeGreaterThan(1)
  for (let i = 0; i < rects.length; i++)
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i]
      const b = rects[j]
      const w = Math.min(a.r, b.r) - Math.max(a.l, b.l)
      const h = Math.min(a.b, b.b) - Math.max(a.t, b.t)
      // 1px of slack for sub-pixel rounding; a real overlap is far larger.
      expect(w > 1 && h > 1, `cards ${i} and ${j} overlap by ${w}x${h}`).toBe(false)
    }
  const docWidth = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(docWidth, 'the page scrolls sideways').toBeLessThanOrEqual(width)
}

async function open(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await watchShift(page)
  await page.goto(`${BASE}/reports`)
  await expect(cards(page).first()).toBeVisible({ timeout: 20000 })
  await page.getByRole('button', { name: 'Arrange the sheet' }).click()
  await expect(page.getByRole('button', { name: 'Rule it off' })).toBeVisible()
}

/** Waits until no card has moved or grown for three looks in a row: the cards settle after their reads land. */
async function settled(page: Page) {
  let last = ''
  let same = 0
  await expect
    .poll(async () => {
      const now = JSON.stringify(await boxes(page))
      same = now === last ? same + 1 : 0
      last = now
      return same
    }, { intervals: [150] })
    .toBeGreaterThanOrEqual(3)
}

async function cls(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __cls: number }).__cls)
}

/** Every card's box, keyed by its heading, so a trade can be compared exactly. */
async function boxes(page: Page): Promise<Record<string, string>> {
  return page.evaluate((card) =>
    Object.fromEntries(
      Array.from(document.querySelectorAll(card)).map((el) => {
        const r = el.getBoundingClientRect()
        const name = el.querySelector('h2.rp-cut__title')?.textContent?.trim() ?? ''
        return [name, [r.left, r.top, r.width, r.height].map(Math.round).join(',')]
      }),
    ),
    CARD,
  )
}

const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1)

/** The "Show instead" select of the cutting titled `title`. */
const swapSelect = (page: Page, title: string) => page.getByLabel(`Show instead of ${title}`, { exact: true })

async function rec(page: Page) {
  await page.addInitScript((CARD) => {
    const w = window as any; w.__f = []; let last = ''
    w.__sh = []
    const nm = (el: any) => el?.closest?.('.rp-stack__item,.react-grid-item')?.querySelector('h2')?.textContent ?? (el?.className || el?.nodeName)
    new PerformanceObserver((l) => { for (const e of l.getEntries() as any) w.__sh.push(`${Math.round(e.startTime)} ${e.value.toFixed(4)} ${e.sources.map((s: any) => nm(s.node) + ':' + Math.round(s.previousRect.y) + 'h' + Math.round(s.previousRect.height) + '>' + Math.round(s.currentRect.y) + 'h' + Math.round(s.currentRect.height)).join(' ; ')}`) }).observe({ type: 'layout-shift', buffered: true })
    addEventListener('keydown', (e) => w.__f.push(`## ${Math.round(performance.now())} key ${e.key} on ${document.activeElement?.textContent} scroll ${Math.round(scrollY)}`), true)
    const tick = () => { const c = Array.from(document.querySelectorAll(CARD)).map((e) => { const r = e.getBoundingClientRect(); return `${(e.querySelector('h2')?.textContent ?? '').slice(0, 9)}:${Math.round(r.x)},${Math.round(r.y + scrollY)},${Math.round(r.width)}x${Math.round(r.height)}` })
      const f = c.join(' | ') + ' SAID ' + document.querySelector('[aria-live=assertive]')?.textContent?.slice(0, 160); if (f !== last) { last = f; w.__f.push(`${Math.round(performance.now())} scroll ${Math.round(scrollY)} ${f}`) } requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  }, CARD)
}
test.beforeEach(async ({ page }) => rec(page))
test.afterEach(async ({ page }, info) => { if (info.status !== info.expectedStatus) console.log('FAIL ' + info.title.slice(0, 20) + info.repeatEachIndex + '\n' + await page.evaluate(() => { const w = window as any; return w.__f.slice(-9).join('\n') + '\nSH ' + w.__sh.slice(-8).join('\nSH ') })) })
for (const vp of VIEWPORTS) {
  test.describe(`at ${vp.name}`, () => {
    test('a keyboard swap leaves no overlap, no sideways scroll, no shift, and survives a reload', async ({ page }) => {
      await open(page, vp.width, vp.height)
      await settled(page)
      await expectSound(page, vp.width)
      const before = await order(page)
      const shiftBefore = await cls(page)

      await page.getByRole('button', { name: /^Move / }).first().focus()
      await page.keyboard.press('Space')
      await page.keyboard.press(vp.move)
      await page.keyboard.press('Space')

      await expect.poll(() => order(page)).not.toEqual(before)
      await expectSound(page, vp.width)
      expect((await order(page)).slice().sort()).toEqual(before.slice().sort())
      expect(await cls(page) - shiftBefore, 'a swap moved something it should not').toBeLessThan(0.02)

      const moved = await order(page)
      await Promise.all([
        page.waitForResponse((r) => r.request().method() !== 'GET' && r.status() < 300),
        page.getByRole('button', { name: 'Rule it off' }).click(),
      ])
      await page.reload()
      await expect(cards(page).first()).toBeVisible({ timeout: 20000 })
      expect(await order(page)).toEqual(moved)
      await expectSound(page, vp.width)
    })

    // No grid below 768 px, so no drag to test there: see "a finger at 375".
    if (vp.width >= 768) test('a pointer drag of one cutting past another changes the order and leaves no overlap and no sideways scroll', async ({ page }) => {
      // The house keeps the layout the swap test saved, and where a drop lands
      // depends on it, so this one reads as a person who never arranged the sheet.
      await page.route('**/users/*/preferences', (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({ json: { preferences: { ground: 'paper' } } })
          : route.fallback())
      // Tall, so the drop point is on screen.
      await open(page, vp.width, 2400)
      const before = await order(page)
      // react-grid-layout's handles mount a task after paint (useAfterPaint).
      await expect(page.locator('.react-grid-item.react-draggable').first()).toBeVisible()
      await settled(page)
      const shiftBefore = await cls(page)
      const a = await cards(page).nth(0).boundingBox()
      const b = await cards(page).nth(1).boundingBox()
      expect(a && b).toBeTruthy()
      // From the card's top-left padding (not a control, so react-grid-layout
      // takes it as a handle) to just under the next card: past it, so the two
      // change places. Dropped ON it, the grid pushes the neighbour down instead.
      await page.mouse.move(a!.x + 6, a!.y + 6)
      await page.mouse.down()
      await page.mouse.move(b!.x + 6, b!.y + b!.height + 6, { steps: 12 })
      await page.mouse.up()
      // The claim is that cards switch places by pointer: a drag the grid never
      // picked up leaves the sheet sound too, so the order must have changed.
      await expect.poll(() => order(page)).not.toEqual(before)
      await expectSound(page, vp.width)
      expect((await order(page)).slice().sort()).toEqual(before.slice().sort())
      expect(await cls(page) - shiftBefore, 'the drag shifted the page').toBeLessThan(0.02)
    })

    test('Show instead on an analysis already on the sheet trades places: no overlap, no sideways scroll, no shift, focus kept, both named, one Undo restores both', async ({ page }) => {
      await open(page, vp.width, vp.height)
      await expectSound(page, vp.width)
      const before = await order(page)
      const boxesBefore = await boxes(page)
      const a = before[0]
      const select = swapSelect(page, a)
      // The option for a cutting already on the sheet says what choosing it does.
      const tradeOption = select.locator('option', { hasText: ': trade places' }).first()
      const label = (await tradeOption.textContent()) ?? ''
      // A held analysis carries " (owners and managers)" before the colon.
      const b = label.replace(/: trade places$/, '').replace(/ \([^)]*\)$/, '')
      expect(before, 'the option named a cutting that is not on the sheet').toContain(b)
      const shiftBefore = await cls(page)

      await select.focus()
      await select.selectOption(await tradeOption.getAttribute('value') ?? '')

      // Both cuttings stay on the sheet and exchange squares; nothing is swapped out.
      await expect.poll(() => order(page)).not.toEqual(before)
      const after = await order(page)
      expect(after.slice().sort()).toEqual(before.slice().sort())
      const boxesAfter = await boxes(page)
      expect(boxesAfter[a], `${a} did not take ${b}'s square`).toBe(boxesBefore[b])
      expect(boxesAfter[b], `${b} did not take ${a}'s square`).toBe(boxesBefore[a])
      await expectSound(page, vp.width)
      expect(await cls(page) - shiftBefore, 'a trade moved something it should not').toBeLessThan(0.02)

      // The select travelled with its cutting, and still has the focus (frame-late, so poll).
      await expect
        .poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label')))
        .toBe(`Show instead of ${a}`)

      // The live line names both cuttings, and says where each now is.
      const said = page.locator('[data-traded]')
      await expect(said).toContainText(`${a} and ${lowerFirst(b)} traded places.`)
      await expect(said).toContainText(`${a} is now at`)
      await expect(said).toContainText(`${lowerFirst(b)} is now at`)

      // One Undo puts both back, to the pixel.
      await page.getByRole('button', { name: /^Undo/ }).click()
      await expect.poll(() => order(page)).toEqual(before)
      expect(await boxes(page)).toEqual(boxesBefore)
      await expectSound(page, vp.width)
      await expect(page.locator('[data-undone]')).toContainText('are back where they were')
    })

    test('Show instead on an analysis that is not on the sheet changes the subject and leaves no overlap after the sheet closes up', async ({ page }) => {
      await open(page, vp.width, vp.height)
      const before = await order(page)
      const a = before[0]
      const select = swapSelect(page, a)
      const current = await select.inputValue()
      // An analysis that is not on the sheet: no ": trade places" on it, and not this one.
      const options = await select.locator('option').evaluateAll((os) =>
        os.map((o) => ({ value: (o as HTMLOptionElement).value, text: o.textContent ?? '' })),
      )
      const away = options.find((o) => o.value !== current && !o.text.includes(': trade places'))
      test.skip(!away, 'every analysis is already on the sheet: nothing to change the subject to')

      await select.selectOption(away!.value)

      // The square now shows a different subject, and the old one is off the sheet.
      await expect.poll(() => order(page)).not.toContain(a)
      const after = await order(page)
      expect(after, 'a change of subject adds or drops a card').toHaveLength(before.length)
      expect(after).toContain(away!.text.replace(/ \([^)]*\)$/, ''))
      await expectSound(page, vp.width)
    })
  })
}

test.describe('a finger at 375', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } })

  test('a swipe that starts on a card scrolls the page and moves no cutting, while arranging', async ({ page }) => {
    await open(page, 375, 812)
    const before = await order(page)
    const card = cards(page).first()
    await card.scrollIntoViewIfNeeded()
    const box = (await card.boundingBox())!
    const from = await page.evaluate(() => window.scrollY)

    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.synthesizeScrollGesture', {
      x: Math.round(box.x + box.width / 2),
      // Inside both the card and the screen, whatever the card's height.
      y: Math.round(Math.min(Math.max(box.y + 40, 200), 700)),
      yDistance: -300,
      gestureSourceType: 'touch',
    })

    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(from + 100)
    expect(await order(page)).toEqual(before)
    await expectSound(page, 375)
  })

  test('tapping Move, then down, then Place it puts a cutting below the next one, and it stays there after a reload', async ({ page }) => {
    await open(page, 375, 812)
    const before = await order(page)
    const [a, b, ...rest] = before
    await page.getByRole('button', { name: `Move ${a}`, exact: true }).tap()
    const bar = page.getByRole('group', { name: `Placing ${a}`, exact: true })
    await expect(bar).toBeVisible()
    // One column on screen: no sideways step is offered.
    await expect(bar.getByRole('button', { name: /one column/ })).toHaveCount(0)

    await bar.getByRole('button', { name: `Move ${a} down past the cutting below`, exact: true }).tap()
    await expect.poll(() => order(page)).toEqual([b, a, ...rest])
    await bar.getByRole('button', { name: 'Place it' }).tap()
    await expect(bar).toHaveCount(0)
    await expectSound(page, 375)

    await Promise.all([
      page.waitForResponse((r) => r.request().method() !== 'GET' && r.status() < 300),
      page.getByRole('button', { name: 'Rule it off' }).tap(),
    ])
    await page.reload()
    await expect(cards(page).first()).toBeVisible({ timeout: 20000 })
    expect(await order(page)).toEqual([b, a, ...rest])
    await expectSound(page, 375)
  })
})
