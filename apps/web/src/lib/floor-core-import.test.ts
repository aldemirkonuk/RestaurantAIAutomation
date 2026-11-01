/**
 * Smoke: the web app can import @wineops/floor-core (Floor Checker port,
 * plan `08-softwares/floor-checker.md` §2 PR2, PR2c).
 *
 * Vite and vitest alias the name to the package source, as they do for
 * @wineops/ui, and `tsconfig.json` `paths` lets the import typecheck. The
 * same calls are made through `@/lib/floor-core`, the web's door to the
 * package, and through the bare name, so each fails here if it stops
 * resolving to the package.
 */

import { describe, expect, it } from 'vitest'
import * as byName from '@wineops/floor-core'
import * as byDoor from '@/lib/floor-core'

const table = {
  id: 't1',
  label: '12',
  seats: null,
  shape: null,
  posX: null,
  posY: null,
  hidden: false,
  sectionId: null,
  sectionName: null,
  seatingId: null,
  partySize: null,
  seatedAt: null,
  lastCheckInAt: null,
  waiterId: null,
  waiterName: null,
  waiterColor: null,
  assignmentSource: null,
  mergeId: null,
  mergeGroupLabel: null,
  avgResponseMin: null,
  sinceMin: null,
  status: 'idle' as const,
  checkInCount: 0,
}

describe.each([
  ['@wineops/floor-core', byName],
  ['@/lib/floor-core', byDoor],
])('floor-core from the web app, imported as %s', (_how, fc) => {
  it('runs the package source, not a stub', () => {
    expect(fc.waiterPerformanceScore([], 10)).toBeNull()
    expect(fc.freshnessOf(10, 10, 15)).toBe('fresh')
    expect(fc.freshnessOf(11, 10, 15)).toBe('warn')
    expect(fc.heatStyleFor('idle', null, 10, 15).fill).toBe('var(--color-idle-soft)')
    expect(
      fc.areAdjacent(
        { id: 'a', posX: null, posY: null, sectionId: 'A' },
        { id: 'b', posX: 5, posY: 5, sectionId: 'A' },
      ),
    ).toBe(false)
    const [entity] = fc.collapseFloorEntities([table], [], {
      warnAfterMin: 10,
      lateAfterMin: 15,
      now: Date.parse('2026-08-24T20:00:00.000Z'),
    })
    expect(entity).toMatchObject({ kind: 'table', label: '12', seats: null, posX: null })
  })
})

describe('@/lib/floor-core', () => {
  it('re-exports the package itself, function for function', () => {
    expect(byDoor.collapseFloorEntities).toBe(byName.collapseFloorEntities)
    expect(byDoor.freshnessOf).toBe(byName.freshnessOf)
    expect(Object.keys(byDoor).sort()).toEqual(Object.keys(byName).sort())
  })
})
