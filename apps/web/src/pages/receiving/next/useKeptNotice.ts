import { useEffect, useRef, useState } from 'react';

/**
 * A "could not be read" notice that stays put while its own Try again is out.
 * A query that has never answered drops its error the moment it is read again,
 * so the notice would leave, and the busy button with it, and come back a
 * second later.
 */
export function useKeptNotice<T>(notice: T | null, read: () => unknown): { notice: T | null; again: () => Promise<unknown> } {
  const [kept, setKept] = useState<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const again = async () => {
    clearTimeout(timer.current);
    setKept(notice);
    try {
      return await read();
    } finally {
      // The query tells its readers a task later than it settles this promise.
      timer.current = setTimeout(() => setKept(null), 0);
    }
  };
  return { notice: kept ?? notice, again };
}
