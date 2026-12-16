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
 * What "a swap moves nothing else" is measured with (r115): every frame as it
 * was PAINTED (`watchPaint`), not the browser's layout-shift score. That score
 * leaves out transforms, which is how the grid places its cards, so at 1440 it
 * never saw a card move; in the phone stack it counts the neighbour coming on
 * screen, which IS the swap, so it was 0 or 0.34 depending on the scroll.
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
  await page.emulateMedia({ reducedMotion: 'reduce' })
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0,200)))
  await watchShift(page)
  await watchPaint(page)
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

/** The sheet's head settles last: the opening holds three lines of room until its read answers. */
async function ready(page: Page) {
  await expect(page.locator('.rp-voice[data-pending]')).toHaveCount(0, { timeout: 20000 })
  await settled(page)
}

/** A card's place in the sheet, in px: `slot` is its height less the whole rows its own controls add while arranging. */
interface Place { x: number; y: number; w: number; h: number; slot: number; rows: number }
interface Paint { scroll: number; top: number; cards: Record<string, Place> }

/** One ruled row and the gap under it (`SHEET_ROW_HEIGHT` + `SHEET_MARGIN`). */
const ROW = 48

/**
 * Keeps every painted frame in which a card, the sheet or the scroll moved. It
 * reads from a ResizeObserver made in that frame: that runs after the page's own
 * observers and just before the paint, so a state the page corrects in time is
 * not counted, and one it corrects a frame late is.
 */
async function watchPaint(page: Page) {
  await page.addInitScript(([card, row]) => {
    const seen: unknown[] = []
    Object.assign(window, { __paints: seen })
    let last = ''
    const look = () => {
      const sheet = document.querySelector('.rp-sheet')?.getBoundingClientRect()
      if (!sheet) return
      const cards = Object.fromEntries(
        Array.from(document.querySelectorAll(card as string)).map((el) => {
          const r = el.getBoundingClientRect()
          const controls = el.querySelector<HTMLElement>('.rp-cut__controls')?.offsetHeight ?? 0
          const rows = Math.ceil(controls / (row as number))
          const h = Math.round(r.height)
          return [el.querySelector('h2.rp-cut__title')?.textContent?.trim() ?? '', {
            x: Math.round(r.left - sheet.left), y: Math.round(r.top - sheet.top), w: Math.round(r.width),
            h, slot: h - rows * (row as number), rows,
          }]
        }),
      )
      const now = { scroll: Math.round(window.scrollY), top: Math.round(sheet.top + window.scrollY), cards }
      const key = JSON.stringify(now)
      if (key !== last) seen.push(now)
      last = key
    }
    const tick = () => {
      const ro = new ResizeObserver(() => { ro.disconnect(); look() })
      ro.observe(document.documentElement)
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, [CARD, ROW] as const)
}

const paints = (page: Page) => page.evaluate(() => (window as unknown as { __paints: Paint[] }).__paints)

/** Forgets the frames so far, and returns the last one: the sheet as the reader sees it now. */
async function fromHere(page: Page): Promise<Paint> {
  return page.evaluate(() => {
    const all = (window as unknown as { __paints: Paint[] }).__paints
    all.splice(0, all.length - 1)
    return all[0]
  })
}

/** The cards went from `from` to where they are now in ONE painted frame, and the sheet itself did not move. */
async function expectOneMove(page: Page, from: Paint, what: string): Promise<Paint> {
  await settled(page)
  const all = await paints(page)
  const layouts = all.map((p) => JSON.stringify(p.cards)).filter((l, i, ls) => i === 0 || l !== ls[i - 1])
  expect(layouts, `${what}: the cards must move once, in one frame`).toHaveLength(2)
  expect(all.map((p) => p.top), `${what}: the sheet itself moved`).toEqual(all.map(() => from.top))
  const scrolls = all.map((p) => p.scroll).filter((y, i, ys) => i === 0 || y !== ys[i - 1])
  expect(scrolls.length, `${what}: the page scrolled in steps (${scrolls.join(', ')})`).toBeLessThanOrEqual(2)
  return all[all.length - 1]
}

/** Reads as a person who never arranged the sheet, whatever an earlier test saved. The returned call ends it. */
async function fromTheDefaultSheet(page: Page) {
  const url = '**/users/*/preferences'
  await page.route(url, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { preferences: { ground: 'paper' } } })
      : route.fallback())
  return () => page.unroute(url)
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

for (const vp of VIEWPORTS) {
  test.describe(`at ${vp.name}`, () => {
    test('a keyboard swap moves the cards once, keeps the held card in view, and survives a reload', async ({ page }) => {
      // `Down` past the last card is a correct no-op, so a layout saved by an earlier run must not decide this one.
      const useSaved = await fromTheDefaultSheet(page)
      await open(page, vp.width, vp.height)
      await ready(page)
      await expectSound(page, vp.width)
      const before = await order(page)
      const a = before[0]

      const grip = page.getByRole('button', { name: new RegExp(`^(Move|Placing) ${a}$`) })
      await grip.focus()
      await page.keyboard.press('Space')
      await expect(grip).toHaveAttribute('aria-pressed', 'true')
      // Focus and pick-up may scroll the grip into view: that is over before the move is measured.
      await settled(page)
      const from = await fromHere(page)
      await page.keyboard.press(vp.move)

      await expect.poll(() => order(page)).not.toEqual(before)
      const to = await expectOneMove(page, from, 'a keyboard move')
      for (const name of before) {
        const { x, w, h } = from.cards[name]
        expect(to.cards[name], `${name} changed column or size`).toMatchObject({ x, w, h })
      }
      await expect(grip).toBeFocused()
      await expect(grip, 'the held card left the screen').toBeInViewport({ ratio: 1 })
      await page.keyboard.press('Space')
      await expect(grip).toHaveAttribute('aria-pressed', 'false')
      await expectSound(page, vp.width)

      const moved = await order(page)
      // The stack is one column, so the two neighbours change places and nothing else does.
      if (vp.width < 768) expect(moved).toEqual([before[1], a, ...before.slice(2)])
      else expect(moved.slice().sort()).toEqual(before.slice().sort())
      await Promise.all([
        page.waitForResponse((r) => r.request().method() !== 'GET' && r.status() < 300),
        page.getByRole('button', { name: 'Rule it off' }).click(),
      ])
      await useSaved()
      await page.reload()
      await expect(cards(page).first()).toBeVisible({ timeout: 20000 })
      expect(await order(page)).toEqual(moved)
      await expectSound(page, vp.width)
    })

    // No grid below 768 px, so no drag to test there: see "a finger at 375".
    if (vp.width >= 768) test('a pointer drag of one cutting past another changes the order and leaves no overlap and no sideways scroll', async ({ page }) => {
      // The house keeps the layout the swap test saved, and where a drop lands
      // depends on it, so this one reads as a person who never arranged the sheet.
      await fromTheDefaultSheet(page)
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

    test('Show instead on an analysis already on the sheet trades places: one move, squares exchanged, focus kept, both named, one Undo restores both', async ({ page }) => {
      await fromTheDefaultSheet(page)
      await open(page, vp.width, vp.height)
      await ready(page)
      await expectSound(page, vp.width)
      const before = await order(page)
      // Two charts with different squares (6 x 9 and 8 x 8) in different rows, so a trade that keeps a size shows.
      const a = 'Spend pacing'
      const b = 'Margin against movement'
      const select = swapSelect(page, a)
      // The option for a cutting already on the sheet says what choosing it does; a held one has " (…)" before the colon.
      const tradeOption = select.locator('option', { hasText: new RegExp(`^${b}( \\([^)]*\\))?: trade places$`) })
      await select.focus()
      await settled(page)
      const from = await fromHere(page)

      await select.selectOption((await tradeOption.getAttribute('value')) ?? '')

      // Both cuttings stay on the sheet and exchange squares; nothing is swapped out.
      await expect.poll(() => order(page)).not.toEqual(before)
      const to = await expectOneMove(page, from, 'a trade')
      const after = await order(page)
      expect(after.slice().sort()).toEqual(before.slice().sort())
      if (vp.width < 768) {
        const traded = before.map((t) => (t === a ? b : t === b ? a : t))
        expect(after).toEqual(traded)
      }
      /* The SQUARES are exchanged to the pixel: column, width, and height less the rows a card's own controls add
         while arranging (r101). A card's controls wrap to its new width, so its drawn box may be whole rows taller
         or shorter than the one it replaced, and cards below sit that much lower or higher, never more. */
      const was = (name: string) => from.cards[name === a ? b : name === b ? a : name]
      const slack = ROW * [a, b].reduce((n, t) => n + Math.abs(to.cards[t].rows - was(t).rows), 0)
      for (const name of before) {
        const { x, w, slot, y } = was(name)
        expect(to.cards[name], `${name} is not in the square it should be in`).toMatchObject({ x, w, slot })
        expect(Math.abs(to.cards[name].y - y), `${name} is in the wrong row`).toBeLessThanOrEqual(slack)
      }
      await expectSound(page, vp.width)

      // The select travelled with its cutting, and still has the focus (frame-late, so poll).
      await expect
        .poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label')))
        .toBe(`Show instead of ${a}`)
      await expect(select, 'the traded card left the screen').toBeInViewport({ ratio: 1 })

      // The live line names both cuttings, and says where each now is.
      const said = page.locator('[data-traded]')
      await expect(said).toContainText(`${a} and ${lowerFirst(b)} traded places.`)
      await expect(said).toContainText(`${a} is now at`)
      await expect(said).toContainText(`${lowerFirst(b)} is now at`)

      // One Undo puts both back, to the pixel.
      const undo = page.getByRole('button', { name: /^Undo/ })
      await undo.scrollIntoViewIfNeeded()
      await settled(page)
      const traded = await fromHere(page)
      await undo.click()
      await expect.poll(() => order(page)).toEqual(before)
      const back = await expectOneMove(page, traded, 'Undo')
      expect(back.cards).toEqual(from.cards)
      await expectSound(page, vp.width)
      await expect(page.locator('[data-undone]')).toContainText('are back where they were')
    })

    test('Show instead on an analysis that is not on the sheet changes the subject and leaves no overlap after the sheet closes up', async ({ page }) => {
      await fromTheDefaultSheet(page)
      await open(page, vp.width, vp.height)
      await ready(page)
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

      await select.focus()
      await settled(page)
      const from = await fromHere(page)
      await select.selectOption(away!.value)

      // The square now shows a different subject, and the old one is off the sheet.
      await expect.poll(() => order(page)).not.toContain(a)
      await expectOneMove(page, from, 'a change of subject')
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
