/**
 * "Mia is writing a reply" (r114 mail-gap g3, web r115): who else has a reply
 * composer open on this Mail thread. A warning, never a lock (#3173 / #3207).
 *
 * - useThreadWriters reads GET /mail/thread/writing?key=&with= every 15 s while
 *   the thread page shows. A failed read is `null`, "not known", never "nobody".
 * - useWritingBeat sends POST /mail/thread/writing {key, with} when the reply
 *   composer is typed in, at most once per 20 s (the gateway counts a beat for
 *   45 s), and DELETE when the composer closes or moves to another thread.
 *   No words of the draft ever leave the composer: the beat names the thread only.
 */
import { useCallback, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../../services/api/client';
import { useHouse } from './useMailData';

export interface MailWriter {
  name: string;
  since: string;
}

/** How often the thread page asks again. */
export const WRITERS_EVERY_MS = 15_000;
/** The least time between two beats from one composer. */
export const BEAT_EVERY_MS = 20_000;

/** Null when it could not be read: not known, never "nobody". */
export function useThreadWriters(threadKey: string, personKey: string | null, enabled: boolean): MailWriter[] | null | undefined {
  const house = useHouse();
  const q = useQuery<MailWriter[] | null>({
    queryKey: ['mail-thread-writers', house, threadKey, personKey ?? ''],
    queryFn: async () => {
      try {
        const { data } = await apiClient.get<{ writers: MailWriter[] | null }>('/mail/thread/writing', {
          params: { key: threadKey, with: personKey },
        });
        return Array.isArray(data?.writers) ? data.writers.filter((w) => typeof w?.name === 'string') : null;
      } catch {
        return null;
      }
    },
    enabled: enabled && Boolean(house) && Boolean(threadKey) && Boolean(personKey),
    refetchInterval: WRITERS_EVERY_MS,
    staleTime: 0,
    retry: false,
  });
  return q.data;
}

/** "Mia is writing a reply", "Mia and Ali are writing a reply". */
export function writersLine(writers: MailWriter[]): string {
  const names = writers.map((w) => w.name);
  if (names.length === 1) return `${names[0]} is writing a reply`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} are writing a reply`;
}

export interface WritingTarget {
  threadKey: string;
  personKey: string | null;
}

/**
 * The composer's beat on one thread: call the returned function on each
 * keystroke. Only the first keystroke in each 20 s window is sent; a composer
 * that was never typed in sends nothing, not even the closing DELETE.
 */
export function useWritingBeat(target: WritingTarget | null): () => void {
  const key = target?.threadKey ?? null;
  const person = target?.personKey ?? null;
  const last = useRef(0);
  useEffect(() => {
    last.current = 0;
    if (!key || !person) return undefined;
    return () => {
      if (last.current === 0) return;
      last.current = 0;
      void apiClient.delete('/mail/thread/writing', { params: { key, with: person } }).catch(() => undefined);
    };
  }, [key, person]);
  return useCallback(() => {
    if (!key || !person) return;
    const now = Date.now();
    if (last.current !== 0 && now - last.current < BEAT_EVERY_MS) return;
    last.current = now;
    void apiClient.post('/mail/thread/writing', { key, with: person }).catch(() => undefined);
  }, [key, person]);
}
