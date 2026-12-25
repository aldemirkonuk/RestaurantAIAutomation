/**
 * What outlives a page change. The shell is mounted again when a person walks
 * between the dashboard and any other room (two routes, two layouts), so the
 * last room and the rail's last marker are kept here, not in a component.
 */
import { ROOM_GROUPS, ROOM_FOOT, roomFor } from '../../lib/mudavym/rooms';

/** Rooms already drawn in this sitting: their code is here, a swap cannot wait. */
export const seenRooms = new Set<string>();

/** How long each room took to draw inside its last crossfade, in ms. */
export const drawCost = new Map<string, number>();

export const roomSwap: { path: string | null; markTop: number | null; railScroll: number; holding: boolean } = {
  path: null,
  markTop: null,
  railScroll: 0,
  /** The old page is still on screen: ScrollToTop must not move it. */
  holding: false,
};

/** Test hook. */
export function resetRoomSwap(): void {
  roomSwap.path = null;
  roomSwap.markTop = null;
  roomSwap.railScroll = 0;
  roomSwap.holding = false;
  seenRooms.clear();
  drawCost.clear();
}

const ORDER = [...ROOM_GROUPS.flatMap((g) => g.rooms), ...ROOM_FOOT].map((r) => r.path);

/**
 * Which way the new page comes from: rooms lie in the rail from top to bottom,
 * so a room lower down comes from below. Inside one room, a deeper page comes
 * from below and the way back from above.
 */
export function swapDirection(from: string, to: string): 1 | -1 {
  const a = ORDER.indexOf(roomFor(from)?.path ?? '');
  const b = ORDER.indexOf(roomFor(to)?.path ?? '');
  if (a !== b) return b > a ? 1 : -1;
  return to.split('/').length >= from.split('/').length ? 1 : -1;
}
