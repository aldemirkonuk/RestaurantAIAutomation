/**
 * The floor's live edge (ADR 0345 E2), through the app's one socket client.
 *
 * The gateway emits `floor:changed` to `restaurant:<id>` carrying a WORD only
 * (`seated`, `paid`, `food_up`, …) and a table id at most. No name, minute or
 * figure travels on it, so the client does the one thing the contract says:
 * it fetches again. The phone refetches `/floor/me/tables`, the board
 * `/floor/board` — both through react-query, by invalidating the keys given.
 *
 * Bursts are folded: a waiter tapping Visit on three tables inside a second
 * costs one read, not three.
 *
 * Outside a `WebSocketProvider` (a test, a sandbox) this subscribes to nothing
 * and the page still works on its own reads.
 */

import { useContext, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useWebSocket } from '../websocket';
import type { FloorChangedEvent, FloorWord } from '../../services/api/floor';
import { AuthContext } from '../../contexts/AuthContext';

function useSocketOn() {
  try {
    // useWebSocket reads a context and throws when there is no provider.
    return useWebSocket().on;
  } catch {
    return null;
  }
}

export interface FloorLiveOptions {
  /** Query keys (prefixes) to refetch on any floor word. */
  keys: ReadonlyArray<ReadonlyArray<unknown>>;
  /** Called with each word as it arrives (after the refetch is queued). */
  onWord?: (word: FloorWord, tableId: string | null) => void;
  /** Fold window, ms. */
  foldMs?: number;
}

export function useFloorLive({ keys, onWord, foldMs = 400 }: FloorLiveOptions): void {
  const on = useSocketOn();
  const queryClient = useQueryClient();
  const rid = useContext(AuthContext)?.activeRestaurantId ?? null;
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const onWordRef = useRef(onWord);
  onWordRef.current = onWord;

  useEffect(() => {
    if (!on) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refetch = () => {
      timer = null;
      for (const key of keysRef.current) {
        void queryClient.invalidateQueries({ queryKey: [...key] });
      }
    };
    const off = on('floor:changed', (msg: FloorChangedEvent) => {
      const word = msg?.data?.word;
      if (!word) return;
      if (!timer) timer = setTimeout(refetch, foldMs);
      onWordRef.current?.(word, msg.data.tableId ?? null);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
    // The house is a dependency: a switch resubscribes with the new keys.
  }, [on, queryClient, foldMs, rid]);
}
