/**
 * r115 onb-6 (F2): the start-from offer mounts after GET /organizations/branches answers, so it sits below
 * the rows list. Above it, it pushed every row down (CLS 0.2438 at 375, over the 0.1 line). Source order is
 * the pin: a render cannot reach the late mount without the gateway.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

const src = readFileSync(resolve(__dirname, '..', 'HouseContents.tsx'), 'utf8')

it('[REVERT-FAILS] the offer comes after the rows list and before the way out, never above the rows', () => {
  const rows = src.indexOf('mt-12 divide-y divide-[#211f1b]/15')
  const offer = src.indexOf('<StartFromHouse')
  const desk = src.indexOf('data-testid="house-go-to-desk"')
  expect(rows).toBeGreaterThan(0)
  expect(offer).toBeGreaterThan(rows)
  expect(desk).toBeGreaterThan(offer)
  expect(src.split('<StartFromHouse').length - 1).toBe(1)
})
