/**
 * A member with no checklist row (an invitee) now gets 200 with no body from
 * `GET /onboarding/progress`, where it used to get a 404 on every page load
 * (r18). Axios hands an empty body back as '', which must read as "no
 * checklist" (null), the same as the old 404 did.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const get = vi.hoisted(() => vi.fn())

vi.mock('./client', () => ({
  apiClient: { get: (...a: unknown[]) => get(...a) },
  getActiveRestaurantId: () => 'r-1',
}))

import { getOnboardingProgress } from './menus'

beforeEach(() => {
  get.mockReset()
})

function httpError(status: number) {
  return Object.assign(new Error(`HTTP ${status}`), { response: { status } })
}

describe('getOnboardingProgress', () => {
  it('reads an empty 200 (no checklist row) as null', async () => {
    get.mockResolvedValue({ status: 200, data: '' })
    await expect(getOnboardingProgress()).resolves.toBeNull()
  })

  it('still reads an older gateway’s 404 as null', async () => {
    get.mockRejectedValue(httpError(404))
    await expect(getOnboardingProgress()).resolves.toBeNull()
  })

  it('returns the row when there is one', async () => {
    const row = { menu_uploaded: true, activated: false }
    get.mockResolvedValue({ status: 200, data: row })
    await expect(getOnboardingProgress()).resolves.toEqual(row)
  })

  it('does not hide a failed read as "no checklist"', async () => {
    get.mockRejectedValue(httpError(500))
    await expect(getOnboardingProgress()).rejects.toThrow('HTTP 500')
  })
})
