import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Whether the work a press started is still on its way. A press that returns
 * a promise is waited for, so no caller has to keep a flag of its own; what
 * was refused is said by the screen, this only stops waiting.
 */
export function useWorking(onPress: () => unknown): [boolean, () => void] {
  const [working, setWorking] = useState(false);
  const mounted = useRef(true);
  const latest = useRef(onPress);
  latest.current = onPress;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const press = useCallback(() => {
    const work = latest.current();
    if (!(work instanceof Promise)) return;
    setWorking(true);
    const done = () => {
      if (mounted.current) setWorking(false);
    };
    work.then(done, done);
  }, []);
  return [working, press];
}
