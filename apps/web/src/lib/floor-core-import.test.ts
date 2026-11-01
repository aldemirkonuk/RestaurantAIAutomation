/**
 * Smoke: the web app's vitest run imports @wineops/floor-core (Floor Checker
 * port, plan `08-softwares/floor-checker.md` §2 PR2, PR2c).
 *
 * The package is reached three ways here: by its bare name, through
 * `@/lib/floor-core` (the web's door to it), and by a relative path to
 * packages/floor-core/src/index.ts. The first test calls some of its
 * functions through the first two. The second requires all three to be one
 * module, export for export, so it fails when vitest.config.ts's alias stops
 * sending the bare name to the package source. That holds even where pnpm's
 * node_modules link and a built dist/ would resolve the name without the
 * alias, as in CI, where turbo builds a package's dependencies first: dist/
 * is another module, whose functions are other objects.
 *
 * Not checked here: vite.config.ts's alias (no file the web bundles imports
 * the package yet, so no `vite build` resolves the name) and tsconfig.json's
 * paths entry. The WEB-FLOOR-CORE-WIRING-IS-NAMED claim reads both as text.
 */

import { describe, expect, it } from 'vitest'
import * as byName from '@wineops/floor-core'
import * as byDoor from '@/lib/floor-core'
import * as bySrc from '../../../../packages/floor-core/src/index'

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
  it("gives the package's answers for five of its functions", () => {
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

describe('@wineops/floor-core in the web vitest run', () => {
  it('is the module at packages/floor-core/src/index.ts, by name and through the door', () => {
    const src = bySrc as Record<string, unknown>
    const names = Object.keys(src).sort()
    // Identity is only a test for objects and functions: two copies of a
    // primitive export would compare equal. Require that there are some.
    const fns = names.filter((n) => typeof src[n] === 'function')
    expect(fns.length).toBeGreaterThan(10)
    expect(Object.keys(byName).sort()).toEqual(names)
    expect(Object.keys(byDoor).sort()).toEqual(names)
    for (const n of names) {
      expect((byName as Record<string, unknown>)[n]).toBe(src[n])
      expect((byDoor as Record<string, unknown>)[n]).toBe(src[n])
    }
  })
})
