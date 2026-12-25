/**
 * The one rooms table — what the rail lists, what the phone's Rooms sheet
 * lists, and what the shell's header names the page by (sketch 119 D; the
 * grammar is sketch 106 A's: words only, grouped by where the work happens).
 *
 * WHAT IS NOT IN IT, ON PURPOSE
 * -----------------------------
 * The internal tools — `/studio`, `/simpos`, `/dev/truth`, `/dev-sandbox` —
 * never appear in the rooms (the founder's standing rule; App.tsx routes them
 * outside or beside the product). `INTERNAL_PATHS` names them so a test can
 * prove the table never grows one.
 *
 * WHO SEES A ROOM
 * ---------------
 * Hiding a row is not the boundary; the gateway is. So a room is hidden only
 * where the gateway refuses the person anyway (Vendor prices is owner/manager
 * at `vendor-intel.controller.ts`; Promotions is owner/manager at
 * `promotions.controller.ts`), or where the route itself is role-gated
 * (The desk, `/admin`, owner — `AdminDesk`'s own owner-or-operator check;
 * App.tsx's legacy slot says `['owner', 'manager']` since ADR 0164 made
 * `ProtectedRoute` exact, which is what its old widened "owner" admitted),
 * or where the route does not exist for this house (Connections with its flag
 * off redirects to /profile, so a visible link would lead somewhere else —
 * the legacy Sidebar's rule).
 */

export type ShellRole = 'owner' | 'manager' | 'staff' | null;

export interface Room {
  name: string;
  path: string;
  /** Hidden below this role. `manager` admits owner and manager. */
  minRole?: 'manager' | 'owner';
  /** Shown only while this Mudavym page flag is on (its route redirects otherwise). */
  needsFlag?: 'connections';
}

export interface RoomGroup {
  name: string;
  rooms: Room[];
}

export const ROOM_GROUPS: readonly RoomGroup[] = [
  {
    name: 'The floor',
    rooms: [
      { name: 'Dashboard', path: '/' },
      { name: 'Notifications', path: '/notifications' },
      { name: 'Calendar', path: '/calendar' },
      { name: 'Recommendations', path: '/recommendations' },
    ],
  },
  {
    name: 'The door',
    rooms: [
      { name: 'Orders', path: '/orders' },
      { name: 'Receiving', path: '/receiving' },
      { name: 'Vendors', path: '/vendors' },
      // The gateway refuses staff every GET /promotions read (owner/manager,
      // promotions.controller.ts @Roles("owner", "manager")). TD-2026-09-27-
      // PROMOTIONS-ROOM-SHOWN-TO-STAFF.
      { name: 'Promotions', path: '/promotions', minRole: 'manager' },
      // The gateway refuses staff every /vendor-intel read (owner/manager).
      { name: 'Vendor prices', path: '/vendor-prices', minRole: 'manager' },
    ],
  },
  {
    name: 'The cellar',
    rooms: [
      { name: 'Inventory', path: '/inventory' },
      { name: 'Dishes', path: '/dishes' },
      { name: 'Cellar', path: '/cellar' },
    ],
  },
  {
    name: 'The books',
    rooms: [
      { name: 'Receipts & Credits', path: '/receipts' },
      { name: 'Documents & Reports', path: '/documents-reports' },
      { name: 'Reports', path: '/reports' },
      { name: 'Logs', path: '/logs' },
    ],
  },
  {
    name: 'The people',
    rooms: [
      { name: 'Team', path: '/team' },
      { name: 'Communications', path: '/communications' },
    ],
  },
];

export const ROOM_FOOT: readonly Room[] = [
  { name: 'Settings', path: '/settings' },
  { name: 'Connections', path: '/connections', minRole: 'manager', needsFlag: 'connections' },
  { name: 'The desk', path: '/admin', minRole: 'owner' },
  { name: 'Help', path: '/help' },
];

/** Never a room. A test asserts none of these reaches the table. */
export const INTERNAL_PATHS: readonly string[] = ['/studio', '/simpos', '/dev/truth', '/dev-sandbox'];

/**
 * Names for routes that are not rooms but are pages a person stands on — the
 * cellar's registers (`pageNames.ts` CELLAR_BY_PATH, the titles the page
 * itself prints), the account's own page, `/ask`, and one record.
 */
const OTHER_NAMES: ReadonlyArray<[string, string]> = [
  ['/wines', 'Wines'],
  ['/beer', 'Beer'],
  ['/whiskey', 'Whiskey'],
  ['/cocktails', 'Cocktails'],
  ['/spirits', 'Spirits'],
  ['/non-alcoholic', 'Non-alcoholic'],
  ['/soft-drinks', 'Soft drinks'],
  ['/profile', 'Profile'],
  // ADR 0145 — the page that answers out of a reading; its door is the rail's
  // "Ask Mudavym." row, so it is not a room of its own.
  ['/ask', 'Ask'],
];

/** One incoming document (`/documents/:id`, ADR 0104 D12) — a record, not a room. */
const DOCUMENT_RECORD = /^\/documents\/[^/]+/;

/**
 * Whether `role` clears a room's `minRole`. A null role (not yet read, or not
 * a house role) clears none, so it fails closed. Exported for pages that link
 * INTO a room: a Recommendations hand-off reads this, not its own copy of the
 * gate (founder item 87, OD-176; `rec-format.ts` `heldBy`).
 */
export function roleAllows(role: ShellRole, min: Room['minRole']): boolean {
  if (!min) return true;
  if (min === 'owner') return role === 'owner';
  return role === 'owner' || role === 'manager';
}

export interface RoomFlags {
  connections: boolean;
}

export function roomVisible(room: Room, role: ShellRole, flags: RoomFlags): boolean {
  if (room.needsFlag === 'connections' && !flags.connections) return false;
  return roleAllows(role, room.minRole);
}

export function visibleGroups(role: ShellRole, flags: RoomFlags): RoomGroup[] {
  return ROOM_GROUPS.map((g) => ({
    name: g.name,
    rooms: g.rooms.filter((r) => roomVisible(r, role, flags)),
  })).filter((g) => g.rooms.length > 0);
}

export function visibleFoot(role: ShellRole, flags: RoomFlags): Room[] {
  return ROOM_FOOT.filter((r) => roomVisible(r, role, flags));
}

/**
 * The rooms a shift uses. A staff member's rooms list opens to these and folds
 * the rest behind one row; the fold hides no room (every one stays one tap
 * away, and the palette lists them all), it only stops a counter-hand's
 * thumb from reading seventeen doors to find the one they came for.
 */
export const STAFF_DAILY: readonly string[] = [
  '/',
  '/notifications',
  '/calendar',
  '/orders',
  '/receiving',
  '/inventory',
  '/team',
];

export function staffRooms(groups: RoomGroup[]): { daily: Room[]; rest: RoomGroup[] } {
  const daily = groups.flatMap((g) => g.rooms).filter((r) => STAFF_DAILY.includes(r.path));
  const rest = groups
    .map((g) => ({ name: g.name, rooms: g.rooms.filter((r) => !STAFF_DAILY.includes(r.path)) }))
    .filter((g) => g.rooms.length > 0);
  return { daily, rest };
}

function allRooms(): Room[] {
  return [...ROOM_GROUPS.flatMap((g) => g.rooms), ...ROOM_FOOT];
}

function matches(pathname: string, path: string): boolean {
  if (path === '/') return pathname === '/' || pathname === '';
  return pathname === path || pathname.startsWith(`${path}/`);
}

/** The room the person is standing in, by the longest matching path. */
export function roomFor(pathname: string): Room | null {
  let best: Room | null = null;
  for (const r of allRooms()) {
    if (matches(pathname, r.path) && (!best || r.path.length > best.path.length)) best = r;
  }
  return best;
}

/**
 * The name the shell's header prints. `null` for a route the table does not
 * name — the header then prints nothing rather than title-casing a slug,
 * which would invent copy (pageNames.ts's rule).
 */
export function roomNameFor(pathname: string): string | null {
  const room = roomFor(pathname);
  if (room) return room.name;
  for (const [path, name] of OTHER_NAMES) {
    if (matches(pathname, path)) return name;
  }
  if (DOCUMENT_RECORD.test(pathname)) return 'Document';
  return null;
}

/** Is `path` the room this pathname stands in? (Cellar's registers count as Cellar.) */
export function isCurrentRoom(pathname: string, room: Room): boolean {
  const here = roomFor(pathname);
  if (here) return here.path === room.path;
  if (room.path === '/cellar') {
    return OTHER_NAMES.slice(0, 7).some(([p]) => matches(pathname, p));
  }
  return false;
}
