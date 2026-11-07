/**
 * The floor's client (ADR 0345 E8), written strictly against the gateway's
 * contract, `apps/api-gateway/src/floor/FLOOR-API.md`.
 *
 * - The house is the token's, never a URL value (ADR 0164): no route below
 *   takes a restaurant id, except the two table routes the builder borrows
 *   from `/analytics/tables`, which predate the floor and still name one.
 * - Every figure is the gateway's (computed by `@wineops/floor-core`, E1). A
 *   null is "no evidence" and is printed "—" by the page (ADR 0051), never 0.
 * - `/floor/me/*` returns no figures; nothing typed here for the phone carries
 *   a minute, a score or a percentage.
 */

import { apiClient, getActiveRestaurantId } from './client';
import type { FreshnessStatus, MealCourse, ScoreBand } from '@wineops/floor-core';

/* ── shared ─────────────────────────────────────────────────────────────── */

export interface PersonRef {
  userId: string;
  name: string | null;
}

/** The socket word (E2): names, minutes and figures never travel on it. */
export type FloorWord =
  | 'seated'
  | 'visited'
  | 'paid'
  | 'paid_undone'
  | 'left'
  | 'food_up'
  | 'food_ack'
  | 'assigned'
  | 'released'
  | 'sections_changed'
  | 'out_tonight_changed';

export interface FloorChangedEvent {
  event: 'FloorChanged';
  data: { tableId: string | null; word: FloorWord };
  timestamp: string;
}

/** A gateway refusal's `code`, when it sent one (e.g. HOUSE_ZONE_NOT_SET). */
export function floorErrorCode(error: unknown): string | null {
  const data = (error as { response?: { data?: unknown } } | null)?.response?.data;
  if (data && typeof data === 'object' && 'code' in data) {
    const code = (data as { code?: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}

/* ── /floor/me: the waiter's phone (no figures) ─────────────────────────── */

export interface MyTable {
  tableId: string;
  label: string;
  seats: number | null;
  seatingId: string | null;
  partySize: number | null;
  paid: boolean;
  status: FreshnessStatus;
  statusLabel: string;
}

export interface Punch {
  punchId: string;
  clockedInAt?: string;
  clockedOutAt?: string;
  reason?: 'clock_out' | 'break';
}

export interface OutTonight {
  serviceDate: string;
  items: Array<{ id: string; menuItemId: string | null; name: string | null }>;
}

export interface ManagerNote {
  noteId: string;
  body: string;
  weekStart: string | null;
  sentAt: string;
  openedAt: string | null;
}

export interface FoodUpAnswer {
  foodUpId: string;
  tableId: string;
  pushed: { sentTo: number; notSent: number; reason: string | null };
}

export const floorMe = {
  async tables(): Promise<MyTable[]> {
    const { data } = await apiClient.get<{ tables: MyTable[] }>('/floor/me/tables');
    return data.tables ?? [];
  },
  /** `partySize` is sent only when a person typed it (E9: never guessed). */
  async seat(tableId: string, partySize: number | null) {
    const body: { tableId: string; partySize?: number } = { tableId };
    if (partySize != null) body.partySize = partySize;
    const { data } = await apiClient.post<{ seatingId: string; tableId: string; partySize: number | null }>(
      '/floor/me/seat',
      body,
    );
    return data;
  },
  async visit(seatingId: string) {
    const { data } = await apiClient.post<{ visitId: string; seatingId: string }>(
      `/floor/me/seatings/${seatingId}/visit`,
    );
    return data;
  },
  async paid(seatingId: string) {
    const { data } = await apiClient.post<{ seatingId: string; paid: true; already: boolean }>(
      `/floor/me/seatings/${seatingId}/paid`,
    );
    return data;
  },
  async undoPaid(seatingId: string) {
    const { data } = await apiClient.post<{ seatingId: string; paid: false }>(
      `/floor/me/seatings/${seatingId}/paid/undo`,
    );
    return data;
  },
  /** A very short stay answers 409 CONFIRM_SHORT_VISIT until `confirmShort`. */
  async leave(seatingId: string, confirmShort = false) {
    const { data } = await apiClient.post<{ seatingId: string; left: true; quickLeave: boolean }>(
      `/floor/me/seatings/${seatingId}/leave`,
      confirmShort ? { confirmShort: true } : {},
    );
    return data;
  },
  async foodUp(tableId: string, course: MealCourse | null, note: string) {
    const body: { tableId: string; course?: MealCourse; note?: string } = { tableId };
    if (course) body.course = course;
    if (note.trim()) body.note = note.trim();
    const { data } = await apiClient.post<FoodUpAnswer>('/floor/me/food-up', body);
    return data;
  },
  async ackFoodUp(foodUpId: string) {
    const { data } = await apiClient.post<{ foodUpId: string; acknowledged: true }>(
      `/floor/me/food-up/${foodUpId}/ack`,
    );
    return data;
  },
  async clockIn() {
    const { data } = await apiClient.post<Punch>('/floor/me/clock-in');
    return data;
  },
  async clockOut() {
    const { data } = await apiClient.post<Punch>('/floor/me/clock-out');
    return data;
  },
  async onBreak(coverUserId: string | null) {
    const { data } = await apiClient.post<Punch>('/floor/me/on-break', coverUserId ? { coverUserId } : {});
    return data;
  },
  async back() {
    const { data } = await apiClient.post<Punch>('/floor/me/back');
    return data;
  },
  async outTonight(): Promise<OutTonight> {
    const { data } = await apiClient.get<OutTonight>('/floor/me/out-tonight');
    return data;
  },
  async notes(): Promise<ManagerNote[]> {
    const { data } = await apiClient.get<{ notes: ManagerNote[] }>('/floor/me/notes');
    return data.notes ?? [];
  },
};

/* ── /floor: owners and managers ────────────────────────────────────────── */

export interface BoardTable {
  tableId: string;
  label: string;
  seats: number | null;
  sectionId: string | null;
  holders: PersonRef[];
  seatingId: string | null;
  seatedAt: string | null;
  seatedBy: PersonRef | null;
  partySize: number | null;
  paidAt: string | null;
  paidSource: string | null;
  /** Unfloored minutes at the moment the board was read; null when empty. */
  minutesSinceVisit: number | null;
  status: FreshnessStatus;
  statusLabel: string;
}

export interface WaiterFigures {
  userId: string;
  name: string | null;
  /** Share of their seated tables on time right now; null with none seated. */
  liveOnTimePct?: number | null;
  gaps: number;
  avgGapMin: number | null;
  onTimePct: number | null;
  overdueGaps: number;
  score: number | null;
  band: ScoreBand | null;
  bandLabel: string | null;
}

export interface Board {
  serviceDate: string | null;
  zoneSet: boolean;
  warnAfterMin: number;
  lateAfterMin: number;
  tables: BoardTable[];
  waiters: WaiterFigures[];
}

export interface TimelineRow {
  seatingId: string;
  tableId: string;
  tableLabel: string | null;
  tableHidden: boolean;
  seatedAt: string;
  seatedBy: PersonRef | null;
  partySize: number | null;
  paidAt: string | null;
  paidSource: string | null;
  leftAt: string | null;
  visits: Array<{ at: string; by: PersonRef | null }>;
}

export interface ShiftReport {
  serviceDate: string;
  window: { start: string; end: string };
  measuredTo: string;
  warnAfterMin: number;
  lateAfterMin: number;
  waiters: WaiterFigures[];
  timeline: TimelineRow[];
}

export interface Section {
  id: string;
  name: string;
  sort: number | null;
  tableIds: string[];
}

export interface Assignment {
  id: string;
  user_id: string;
  section_id: string | null;
  table_id: string | null;
  service_date: string;
  source: string | null;
  started_at: string;
}

export type ReassignReason = 'lightest_in_section' | 'lightest_on_shift' | 'no_one_in_section';

export interface ReassignProposalAnswer {
  fromUserId: string;
  proposals: Array<{ tableId: string; toWaiterId: string | null; reason: ReassignReason | string }>;
}

export interface FloorSettings {
  warnAfterMin: number;
  lateAfterMin: number;
  zoneSet: boolean;
}

export interface PosLink {
  id: string;
  source: string;
  till_server_id: string | null;
  till_server_name: string | null;
  user_id: string | null;
  state: 'proposed' | 'confirmed' | 'unlinked' | string;
  proposed_at: string | null;
  proposed_reason: string | null;
  confirmed_at: string | null;
  unlinked_at: string | null;
}

export type CsvKind = 'seatings' | 'waiters';

export const floorManager = {
  async board(): Promise<Board> {
    const { data } = await apiClient.get<Board>('/floor/board');
    return data;
  },
  async report(date?: string): Promise<ShiftReport> {
    const { data } = await apiClient.get<ShiftReport>('/floor/report', { params: date ? { date } : {} });
    return data;
  },
  /** The CSV through the authenticated client, saved as a file by the caller. */
  async csv(kind: CsvKind, date?: string): Promise<Blob> {
    const { data } = await apiClient.get<Blob>(`/floor/report/${kind}.csv`, {
      params: date ? { date } : {},
      responseType: 'blob',
    });
    return data;
  },
  async sections(): Promise<Section[]> {
    const { data } = await apiClient.get<{ sections: Section[] }>('/floor/sections');
    return data.sections ?? [];
  },
  async addSection(name: string, sort?: number) {
    const { data } = await apiClient.post<{ id: string; name: string; sort: number | null }>(
      '/floor/sections',
      sort == null ? { name } : { name, sort },
    );
    return data;
  },
  async renameSection(id: string, patch: { name?: string; sort?: number }) {
    const { data } = await apiClient.patch(`/floor/sections/${id}`, patch);
    return data as { id: string; name: string; sort: number | null };
  },
  async archiveSection(id: string) {
    const { data } = await apiClient.delete<{ id: string; archived: true }>(`/floor/sections/${id}`);
    return data;
  },
  async setSectionTables(id: string, tableIds: string[]) {
    const { data } = await apiClient.put<{ sectionId: string; tableIds: string[] }>(
      `/floor/sections/${id}/tables`,
      { tableIds },
    );
    return data;
  },
  async assignments() {
    const { data } = await apiClient.get<{ serviceDate: string; assignments: Assignment[] }>('/floor/assignments');
    return data;
  },
  async assign(userId: string, target: { sectionId: string } | { tableId: string }) {
    const { data } = await apiClient.post<{ assignmentId: string }>('/floor/assignments', { userId, ...target });
    return data;
  },
  async release(assignmentId: string) {
    const { data } = await apiClient.delete<{ assignmentId: string; released: true }>(
      `/floor/assignments/${assignmentId}`,
    );
    return data;
  },
  /** Writes nothing: nothing moves until Apply. */
  async proposeReassign(fromUserId: string) {
    const { data } = await apiClient.post<ReassignProposalAnswer>('/floor/reassign/propose', { fromUserId });
    return data;
  },
  async applyReassign(fromUserId: string, moves: Array<{ tableId: string; toUserId: string }>) {
    const { data } = await apiClient.post<{
      fromUserId: string;
      applied: Array<{ tableId: string; toUserId: string; assignmentId: string }>;
    }>('/floor/reassign/apply', { fromUserId, moves });
    return data;
  },
  async settings(): Promise<FloorSettings> {
    const { data } = await apiClient.get<FloorSettings>('/floor/settings');
    return data;
  },
  async saveSettings(warnAfterMin: number, lateAfterMin: number) {
    const { data } = await apiClient.put<FloorSettings>('/floor/settings', { warnAfterMin, lateAfterMin });
    return data;
  },
  async markOut(label: string) {
    const { data } = await apiClient.post<{ id: string; serviceDate: string }>('/floor/out-tonight', { label });
    return data;
  },
  async markBack(id: string) {
    const { data } = await apiClient.post<{ id: string; back: true }>(`/floor/out-tonight/${id}/back`);
    return data;
  },
  async posLinks(): Promise<PosLink[]> {
    const { data } = await apiClient.get<{ links: PosLink[] }>('/floor/pos-links');
    return data.links ?? [];
  },
  async confirmLink(id: string, userId: string | null) {
    const { data } = await apiClient.post<{ id: string; state: 'confirmed'; userId: string }>(
      `/floor/pos-links/${id}/confirm`,
      userId ? { userId } : {},
    );
    return data;
  },
  async unlink(id: string) {
    const { data } = await apiClient.post<{ id: string; state: 'unlinked' }>(`/floor/pos-links/${id}/unlink`);
    return data;
  },
};

/* ── the builder's tables (`restaurant_tables`, ADR 0347) ───────────────── */

/**
 * A `restaurant_tables` row as `GET /analytics/tables/:restaurantId` returns
 * it (`select("*")`, active rows). `x_pos`/`y_pos` are plan units 0–100
 * (ADR 0347 D6); NULL means the table waits in the tray (D5). `shape` and
 * `learned_at` are read when present and are never guessed.
 */
export interface FloorTableRow {
  id: string;
  label: string;
  seats: number | null;
  zone: string | null;
  x_pos: number | string | null;
  y_pos: number | string | null;
  shape?: 'round' | 'rect' | null;
  hidden_at?: string | null;
  learned_at?: string | null;
}

/** ADR 0347 D6's PATCH body. `seats: null` clears it (D4). */
export interface TablePatch {
  label?: string;
  hidden?: boolean;
  seats?: number | null;
  x_pos?: number | null;
  y_pos?: number | null;
  shape?: 'round' | 'rect' | null;
}

function houseId(): string {
  return getActiveRestaurantId();
}

export const floorTables = {
  async list(): Promise<FloorTableRow[]> {
    const { data } = await apiClient.get<FloorTableRow[]>(`/analytics/tables/${houseId()}`);
    return Array.isArray(data) ? data : [];
  },
  async patch(tableId: string, patch: TablePatch) {
    const { data } = await apiClient.patch(`/analytics/tables/${houseId()}/${tableId}`, patch);
    return data as FloorTableRow;
  },
};

/** A plan coordinate, or null when the table was never placed (the tray). */
export function planUnit(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : null;
}
