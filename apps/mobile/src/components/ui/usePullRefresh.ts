import { useCallback, useRef, useState } from "react";

/**
 * A pull-to-refresh spinner that answers the pull and nothing else. Bound to
 * react-query's `isRefetching` it also dropped down, by itself, on every
 * background poll.
 */
export function usePullRefresh(...refetches: Array<() => Promise<unknown>>) {
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(refetches);
  latest.current = refetches;

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.allSettled(latest.current.map((refetch) => refetch()));
    } finally {
      setRefreshing(false);
    }
  }, []);

  return { refreshing, onRefresh };
}
