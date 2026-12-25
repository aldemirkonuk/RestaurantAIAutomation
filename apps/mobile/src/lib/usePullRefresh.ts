import { useCallback, useState } from "react";

/**
 * Pull-to-refresh props that spin only for the person's own pull. `fetching`
 * still ends the spinner when a read is paused because there is no signal.
 */
export function usePullRefresh(
  fetching: boolean,
  reload: () => Promise<unknown>,
) {
  const [pulled, setPulled] = useState(false);
  const onRefresh = useCallback(() => {
    setPulled(true);
    const done = () => setPulled(false);
    void reload().then(done, done);
  }, [reload]);
  return { refreshing: pulled && fetching, onRefresh };
}
