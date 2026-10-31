/**
 * Smoke: the web app can import @wineops/floor-core (Floor Checker port,
 * plan `08-softwares/floor-checker.md` §2 PR2).
 *
 * Vite and vitest alias the name to the package source, as they do for
 * @wineops/ui, and `tsconfig.json` `paths` lets the import typecheck.
 */

import { describe, expect, it } from 'vitest'
import {
  areAdjacent,
  collapseFloorEntities,
  freshnessOf,
  heatStyleFor,
  waiterPerformanceScore,
} from '@wineops/floor-core'

describe('@wineops/floor-core from the web app', () => {
  it('runs the package source, not a stub', () => {
    expect(waiterPerformanceScore([], 10)).toBeNull()
    expect(freshnessOf(10, 10, 15)).toBe('fresh')
    expect(heatStyleFor('idle', null, 10, 15).fill).toBe('var(--color-idle-soft)')
    expect(
      areAdjacent(
        { id: 'a', posX: null, posY: null, sectionId: 'A' },
        { id: 'b', posX: 5, posY: 5, sectionId: 'A' },
      ),
    ).toBe(false)
    const [entity] = collapseFloorEntities(
      [
        {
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
          status: 'idle',
          checkInCount: 0,
        },
      ],
      [],
      { warnAfterMin: 10, lateAfterMin: 15, now: Date.parse('2026-08-24T20:00:00.000Z') },
    )
    expect(entity).toMatchObject({ kind: 'table', label: '12', seats: null, posX: null })
  })
})
