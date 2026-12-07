/**
 * Every drink's till sales over the last 30 house days, in one read (GET .../cocktails/sold, r113 drinks-g1).
 * Quantities only, so every role reads it: the list's KPI cards and Plan prep's "Fill from what sold" (g3)
 * share this one query key. A failed read, a house with no time zone and a read still on its way each say
 * so; none of them is ever 0.
 */
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../../../contexts/AuthContext';
import { dishesApi, type ListSold } from '../../../../services/api/recipes';
import { reason } from './useRecipe';

export const listSoldKey = (rid: string | null | undefined) => ['recipes', rid ?? null, 'cocktails', 'sold'] as const;

export type ListSoldState =
  | { status: 'reading' }
  | { status: 'unread'; reason: string }
  | { status: 'read'; data: Extract<ListSold, { readable: true }> };

export function useListSold(enabled = true): ListSoldState {
  const { activeRestaurantId } = useAuth();
  const q = useQuery({
    queryKey: listSoldKey(activeRestaurantId),
    queryFn: () => dishesApi.listSold(activeRestaurantId as string),
    enabled: enabled && Boolean(activeRestaurantId),
    staleTime: 60_000,
    refetchOnMount: true,
    retry: false,
  });
  if (q.isError) return { status: 'unread', reason: reason(q.error) ?? 'The till’s sales could not be read just now.' };
  if (!q.data) return { status: 'reading' };
  if (!q.data.readable) return { status: 'unread', reason: q.data.reason };
  return { status: 'read', data: q.data };
}
