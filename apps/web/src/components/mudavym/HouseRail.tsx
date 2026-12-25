/**
 * The rooms rail — a quiet rail of words (sketch 119 D, in sketch 106 A's
 * grammar): *Ask Mudavym.* first, the five groups, then Settings, Connections,
 * The desk and Help in the foot. Tucks to a strip on ⌘\ (the person's choice,
 * remembered with the counter's).
 *
 * It reads the ONE rooms table (`lib/mudavym/rooms.ts`) — the phone's Rooms
 * sheet reads the same one, so the two can never list different rooms.
 */

import { useLayoutEffect, useRef, type RefObject } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { openAskAi } from '../askai/events';
import { animate, prefersReducedMotion, tuck } from '../../lib/mudavym/motion';
import { roomSwap } from './roomSwap';
import { ROUTE_LOADERS } from '../../lib/mudavym/routeChunks';
import { SIDEBAR_WAITING_ON, useMailWaiting } from '../../pages/communications/next/useMailWaiting';
import './house-rooms-more.css';
import {
  isCurrentRoom,
  staffRooms,
  visibleFoot,
  visibleGroups,
  type Room,
  type RoomFlags,
  type RoomGroup,
  type ShellRole,
} from '../../lib/mudavym/rooms';

/**
 * Fetch a room's chunk on intent (pointer over, keyboard focus, a touch), once
 * per path, never on mount, never when the person asked to save data.
 */
const asked = new Set<string>();
function warmOnIntent(path: string) {
  const load = ROUTE_LOADERS[path];
  if (!load || asked.has(path)) return;
  const nav = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { connection?: { saveData?: boolean } });
  if (nav?.connection?.saveData) return;
  asked.add(path);
  void load().catch(() => asked.delete(path));
}
const intent = (path: string) => ({
  onPointerEnter: () => warmOnIntent(path),
  onFocus: () => warmOnIntent(path),
  onTouchStart: () => warmOnIntent(path),
});

/** Test hook: forget which rooms were already asked for. */
export const __resetIntent = () => asked.clear();

export interface RoomsListProps {
  role: ShellRole;
  flags: RoomFlags;
  onNavigate?: () => void;
}

/**
 * The Communications room with the count of people waiting on the house (DD-r108-44:
 * #2185 drew it only in the legacy Sidebar, which no house sees). The rail and the
 * phone's Rooms sheet both draw RoomsList, so both carry it. The count's slot is
 * always there, so a number arriving moves nothing, and it has no motion. Zero, a
 * failed read or an unread summary draw no number, as the sidebar's does not.
 */
function WaitingRoom({ name, path, here, onNavigate }: { name: string; path: string; here: boolean; onNavigate?: () => void }) {
  const n = useMailWaiting();
  return (
    <Link
      to={path}
      className="mdv-rail__room"
      aria-current={here ? 'page' : undefined}
      aria-label={n > 0 ? `${name}, ${n} waiting on ${SIDEBAR_WAITING_ON}` : undefined}
      onClick={onNavigate}
      {...intent(path)}
    >
      {name}
      <span className="mdv-rail__count" data-testid="rail-waiting" aria-hidden="true">
        {n > 0 ? n : ''}
      </span>
    </Link>
  );
}

function RoomItem({ room, pathname, onNavigate }: { room: Room; pathname: string; onNavigate?: () => void }) {
  const here = isCurrentRoom(pathname, room);
  return (
    <li>
      {room.path === '/communications' ? (
        <WaitingRoom name={room.name} path={room.path} here={here} onNavigate={onNavigate} />
      ) : (
        <Link
          to={room.path}
          className="mdv-rail__room"
          aria-current={here ? 'page' : undefined}
          onClick={onNavigate}
          {...intent(room.path)}
        >
          {room.name}
        </Link>
      )}
    </li>
  );
}

function Group({ group, pathname, onNavigate }: { group: RoomGroup; pathname: string; onNavigate?: () => void }) {
  return (
    <div className="mdv-rail__group">
      <span className="mdv-rail__sect">{group.name}</span>
      <ul>
        {group.rooms.map((r) => (
          <RoomItem key={r.path} room={r} pathname={pathname} onNavigate={onNavigate} />
        ))}
      </ul>
    </div>
  );
}

/**
 * The seal's bar slides from the room you left to the one you chose. It is the
 * current link's own `::before`, so it needs no measuring to stand right; only
 * the slide is measured. The rail is mounted again on the way to and from the
 * dashboard, so where it was (and how far the list was scrolled) is kept in
 * `roomSwap`.
 */
function useSlidingMark(pathname: string): RefObject<HTMLDivElement> {
  const scroll = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (scroll.current && roomSwap.railScroll) scroll.current.scrollTop = roomSwap.railScroll;
  }, []);
  useLayoutEffect(() => {
    const box = scroll.current;
    const here = box?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!box || !here) {
      roomSwap.markTop = null;
      return;
    }
    const top = here.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    const before = roomSwap.markTop;
    roomSwap.markTop = top;
    if (before === null || before === top || prefersReducedMotion()) return;
    animate(here, [{ transform: `translateY(${before - top}px)` }, { transform: 'none' }], tuck, {
      fill: 'none',
      pseudoElement: '::before',
    });
  }, [pathname]);
  return scroll;
}

/** The rooms as a list — the rail's body and the phone sheet's. Staff get the
 *  seven rooms a shift uses, the rest folded behind "More rooms". */
export function RoomsList({ role, flags, onNavigate }: RoomsListProps) {
  const { pathname } = useLocation();
  const groups = visibleGroups(role, flags);
  const foot = visibleFoot(role, flags);
  const split = role === 'staff' ? staffRooms(groups) : null;
  return (
    <>
      {split ? (
        <>
          <Group group={{ name: 'Your shift', rooms: split.daily }} pathname={pathname} onNavigate={onNavigate} />
          {split.rest.length > 0 && (
            <details
              className="mdv-rail__more"
              open={split.rest.some((g) => g.rooms.some((r) => isCurrentRoom(pathname, r)))}
            >
              <summary className="mdv-rail__sect mdv-rail__more-summary">More rooms</summary>
              {split.rest.map((g) => (
                <Group key={g.name} group={g} pathname={pathname} onNavigate={onNavigate} />
              ))}
            </details>
          )}
        </>
      ) : (
        groups.map((g) => <Group key={g.name} group={g} pathname={pathname} onNavigate={onNavigate} />)
      )}
      <ul className="mdv-rail__foot">
        {foot.map((r) => (
          <RoomItem key={r.path} room={r} pathname={pathname} onNavigate={onNavigate} />
        ))}
      </ul>
    </>
  );
}

export interface HouseRailProps extends RoomsListProps {
  tucked: boolean;
  onToggle: () => void;
  /** "⌘" on a Mac, "Ctrl" elsewhere. */
  mod: string;
}

export function HouseRail(props: HouseRailProps) {
  return props.tucked ? <TuckedRail {...props} /> : <OpenRail {...props} />;
}

function TuckedRail({ onToggle, mod }: HouseRailProps) {
  return (
    <nav className="mdv-rail mudavym mdv-rail--strip" aria-label="The rooms, tucked">
      <button type="button" className="mdv-rail__stripbtn" onClick={onToggle} aria-label="Open the rooms">
        <span>Rooms · {mod}\\</span>
      </button>
    </nav>
  );
}

function OpenRail({ role, flags, onToggle, mod }: HouseRailProps) {
  const { pathname } = useLocation();
  const scroll = useSlidingMark(pathname);
  return (
    <nav className="mdv-rail mudavym" aria-label="The rooms">
      <button type="button" className="mdv-rail__ask" data-preload="ask" onClick={() => openAskAi()}>
        Ask Mudavym.
        <kbd className="mdv-kbd">{mod}⇧K</kbd>
      </button>
      <div
        ref={scroll}
        className="mdv-rail__scroll"
        onScroll={(e) => {
          roomSwap.railScroll = e.currentTarget.scrollTop;
        }}
      >
        <RoomsList role={role} flags={flags} />
      </div>
      <button type="button" className="mdv-rail__tuck" onClick={onToggle}>
        Tuck the rooms
        <kbd className="mdv-kbd">{mod}\</kbd>
      </button>
    </nav>
  );
}

export default HouseRail;
