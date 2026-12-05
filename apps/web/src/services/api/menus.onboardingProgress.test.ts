/**
 * Merge train B2: GET /onboarding/progress answers a person with no setup
 * record 200 with an empty body (it was a 404 on every page's cold load). The
 * client reads both answers, and only those, as "no record" (`null`).
 */
import { describe, expect, it, vi } from 'vitest';

const get = vi.hoisted(() => vi.fn());
vi.mock('./client', () => ({
  apiClient: { get: (...a: unknown[]) => get(...a) },
  getActiveRestaurantId: () => 'r-1',
}));

import { getOnboardingProgress } from './menus';

describe('getOnboardingProgress', () => {
  it('reads an empty 200 as no record', async () => {
    get.mockResolvedValueOnce({ status: 200, data: '' });
    await expect(getOnboardingProgress()).resolves.toBeNull();
  });

  it("still reads an older gateway's 404 as no record", async () => {
    get.mockRejectedValueOnce({ response: { status: 404 } });
    await expect(getOnboardingProgress()).resolves.toBeNull();
  });

  it('passes a record through untouched', async () => {
    const row = { id: 'p1', menu_uploaded: true };
    get.mockResolvedValueOnce({ status: 200, data: row });
    await expect(getOnboardingProgress()).resolves.toBe(row);
  });

  it('a failed read is still a failure, never "no record"', async () => {
    get.mockRejectedValueOnce({ response: { status: 500 } });
    await expect(getOnboardingProgress()).rejects.toEqual({ response: { status: 500 } });
  });
});
