/**
 * The floor's reads, keyed by house (W6: a bare key serves the previous
 * house's rows after a switch), and the clock the board ticks on.
 *
 * Each read lands in one of three states — loading, unreadable (say why),
 * ready — and a ready read is the gateway's answer, including a real empty
 * one. The socket's words invalidate these keys (lib/floor/useFloorLive).
 */

import { useContext, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AuthContext } from '../../contexts/AuthContext';
import { floorManager, floorMe, floorTables, planUnit, type FloorTableRow } from '../../services/api/floor';
import { getTeamMembers, type TeamMember } from '../../services/api/team';

export function useHouseId(): string | null {
  const auth = useContext(AuthContext);
  return auth?.activeRestaurantId ?? auth?.user?.restaurantId ?? null;
}

export const floorKeys = {
  all: (rid: string | null) => ['floor', rid] as const,
  board: (rid: string | null) => ['floor', rid, 'board'] as const,
  sections: (rid: string | null) => ['floor', rid, 'sections'] as const,
  assignments: (rid: string | null) => ['floor', rid, 'assignments'] as const,
  tables: (rid: string | null) => ['floor', rid, 'tables'] as const,
  outTonight: (rid: string | null) => ['floor', rid, 'out-tonight'] as const,
  settings: (rid: string | null) => ['floor', rid, 'settings'] as const,
  links: (rid: string | null) => ['floor', rid, 'pos-links'] as const,
  members: (rid: string | null) => ['floor', rid, 'members'] as const,
  report: (rid: string | null, date: string) => ['floor', rid, 'report', date] as const,
  mine: (rid: string | null) => ['floor', rid, 'me', 'tables'] as const,
  notes: (rid: string | null) => ['floor', rid, 'me', 'notes'] as const,
};

/** A minute clock: the board re-derives freshness between reads. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

export function useBoard() {
  const rid = useHouseId();
  return useQuery({
    queryKey: floorKeys.board(rid),
    queryFn: () => floorManager.board(),
    enabled: rid !== null,
    // A word on the socket refetches; this is the backstop if it drops.
    refetchInterval: 60_000,
  });
}

export function useSections() {
  const rid = useHouseId();
  return useQuery({ queryKey: floorKeys.sections(rid), queryFn: () => floorManager.sections(), enabled: rid !== null });
}

export function useAssignments() {
  const rid = useHouseId();
  return useQuery({
    queryKey: floorKeys.assignments(rid),
    queryFn: () => floorManager.assignments(),
    enabled: rid !== null,
  });
}

export function useOutTonight() {
  const rid = useHouseId();
  return useQuery({ queryKey: floorKeys.outTonight(rid), queryFn: () => floorMe.outTonight(), enabled: rid !== null });
}

/** The drawn tables (positions, shape, hidden), from `restaurant_tables`. */
export function useFloorTables() {
  const rid = useHouseId();
  return useQuery({ queryKey: floorKeys.tables(rid), queryFn: () => floorTables.list(), enabled: rid !== null });
}

export interface Placed {
  x: number;
  y: number;
  shape: 'round' | 'rect' | null;
}

/** Table id → where it is drawn. A table with no position is not in here. */
export function usePlacements(rows: FloorTableRow[] | undefined): Map<string, Placed> {
  return useMemo(() => {
    const m = new Map<string, Placed>();
    for (const r of rows ?? []) {
      const x = planUnit(r.x_pos);
      const y = planUnit(r.y_pos);
      if (x !== null && y !== null) m.set(r.id, { x, y, shape: r.shape ?? null });
    }
    return m;
  }, [rows]);
}

export interface Member {
  userId: string;
  name: string;
}

const GONE = new Set(['terminated', 'former', 'inactive', 'archived', 'removed']);

/** The house's members who can hold a table: a linked account, still here. */
export function useMembers(enabled = true) {
  const rid = useHouseId();
  const q = useQuery({
    queryKey: floorKeys.members(rid),
    queryFn: () => getTeamMembers(),
    enabled: enabled && rid !== null,
    staleTime: 60_000,
  });
  const members = useMemo<Member[]>(() => {
    const seen = new Set<string>();
    const out: Member[] = [];
    for (const m of (q.data ?? []) as TeamMember[]) {
      if (!m.user_id || seen.has(m.user_id) || GONE.has(String(m.status ?? '').toLowerCase())) continue;
      seen.add(m.user_id);
      out.push({ userId: m.user_id, name: m.display_name || 'Unnamed member' });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }, [q.data]);
  return { ...q, members };
}
