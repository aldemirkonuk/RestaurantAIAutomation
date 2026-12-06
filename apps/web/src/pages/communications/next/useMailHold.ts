/**
 * Who has a Mail thread (r111 mail-gap g2; web r112 mail-fix): take it, take
 * it over, give it, let it go, and the people it can be given to.
 *
 * The gateway decides everything (owner or manager only; a take-over or a
 * let-go moves a thread only from the holder the caller was shown, #2836), so
 * these hooks send what the screen showed and read the thread again after.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../services/api/client';
import { useHouse } from './useMailData';
import type { MailHeldBy } from './mail-format';

export interface HoldPerson {
  userId: string;
  name: string | null;
}

/** GET /mail/thread/hold/people, read only when "Give to…" is opened. */
export function useHoldPeople(enabled: boolean) {
  const house = useHouse();
  return useQuery<HoldPerson[]>({
    queryKey: ['mail-hold-people', house],
    queryFn: async () => (await apiClient.get<HoldPerson[]>('/mail/thread/hold/people')).data,
    enabled: enabled && Boolean(house),
    staleTime: 60_000,
    retry: false,
  });
}

export type HoldAct =
  | { kind: 'take' }
  | { kind: 'take_over'; expect: string }
  | { kind: 'give'; to: string; expect: string | null }
  | { kind: 'let_go'; expect: string };

/** The 409 the gateway answers when someone else has it now: who, so the line can say so. */
export function heldByOther(err: unknown): { name: string | null; by: string | null } | null {
  const r = (err as { response?: { status?: number; data?: Record<string, unknown> } } | null)?.response;
  if (r?.status !== 409 || r.data?.code !== 'HELD_BY_OTHER') return null;
  return {
    name: typeof r.data.name === 'string' ? r.data.name : null,
    by: typeof r.data.by === 'string' ? r.data.by : null,
  };
}

export function useThreadHold(threadKey: string, personKey: string | null) {
  const house = useHouse();
  const qc = useQueryClient();
  return useMutation<{ heldBy?: MailHeldBy | null } | null, unknown, HoldAct>({
    mutationFn: async (act) => {
      if (!personKey) throw new Error('This thread names no person.');
      if (act.kind === 'let_go') {
        return (
          await apiClient.delete<null>('/mail/thread/hold', {
            params: { key: threadKey, with: personKey, expect: act.expect },
          })
        ).data;
      }
      const body: Record<string, unknown> = { key: threadKey, with: personKey };
      if (act.kind === 'take_over') Object.assign(body, { takeOver: true, expect: act.expect });
      if (act.kind === 'give') {
        body.to = act.to;
        // Giving a thread somebody has is a take-over from them; the gateway checks it is still them.
        if (act.expect) Object.assign(body, { takeOver: true, expect: act.expect });
      }
      return (await apiClient.post<{ heldBy?: MailHeldBy | null }>('/mail/thread/hold', body)).data;
    },
    // Read again on success AND on a 409: the line then shows who has it now.
    onSettled: () => {
      for (const root of ['mail-threads', 'mail-people']) void qc.invalidateQueries({ queryKey: [root, house] });
      return qc.invalidateQueries({ queryKey: ['mail-thread', house] });
    },
  });
}
