/**
 * The house's `floor_checker` switch (ADR 0345 E7), read once per house.
 *
 * Off by default, one house at a time. Every floor route and the Floor room in
 * the rail hide while it is off, and the gateway answers 404 on every
 * `/floor` route anyway (`floor/floor-enabled.guard.ts`), so this is the page
 * agreeing with the server, not the access control.
 *
 * It reads the same endpoint the design flags use
 * (`POST /settings/feature-flags/check`, `services/api/settings.ts`) and, like
 * `useMudavymDesign`'s `fetchFlag`, keeps one promise per house and FAILS
 * CLOSED: an unreadable switch is off, as the gateway reads it (E7). It goes
 * through `floorSwitch.read` rather than `settingsApi.checkFeatureFlag` so the
 * design-flag suites' "a live page fetches no flag" assertions keep meaning
 * what they say about design flags.
 *
 * Answers `null` while the first read is in flight: a route waits on it
 * instead of flashing a 404 at a house that has the floor on.
 */

import { useContext, useEffect, useState } from 'react';
import { AuthContext } from '../../contexts/AuthContext';
import { apiClient } from '../../services/api/client';

export const FLOOR_SWITCH = 'floor_checker';

const cache = new Map<string, Promise<boolean>>();

export const floorSwitch = {
  read(restaurantId: string): Promise<boolean> {
    let p = cache.get(restaurantId);
    if (!p) {
      p = apiClient
        .post<{ active?: boolean; enabled?: boolean }>('/settings/feature-flags/check', {
          restaurant_id: restaurantId,
          feature_name: FLOOR_SWITCH,
        })
        .then((res) => Boolean(res.data?.active && res.data?.enabled))
        .catch(() => false);
      cache.set(restaurantId, p);
    }
    return p;
  },
  clear(): void {
    cache.clear();
  },
};

function houseFromStorage(): string | null {
  try {
    return window.localStorage.getItem('activeRestaurantId');
  } catch {
    return null;
  }
}

/**
 * `true`/`false` once read, `null` while reading. `ask: false` skips the read
 * and answers `false` (the rail asks only for an owner or a manager).
 */
export function useFloorSwitch(ask = true): boolean | null {
  const auth = useContext(AuthContext);
  const rid = auth?.activeRestaurantId ?? (typeof window === 'undefined' ? null : houseFromStorage());
  const key = ask && rid ? rid : null;
  const [answer, setAnswer] = useState<{ key: string; on: boolean } | null>(null);

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    floorSwitch.read(key).then((on) => {
      if (!cancelled) setAnswer({ key, on });
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  if (!key) return false;
  // Never carry one house's answer into another's.
  return answer && answer.key === key ? answer.on : null;
}
