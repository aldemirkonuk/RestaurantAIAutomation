/**
 * "You asked to hear back" (r112 mail-gap g3): the caller's own Remind-me-if-
 * silent letters that are due and still unanswered, on top of the "No answer
 * yet" view. GET /mail/reminders is the caller's alone; the server ends a
 * reminder when the person writes in, so this list never decides silence.
 *
 * A failed read says so ("could not be read"), never "none". Drop removes one
 * reminder; the letter is untouched.
 *
 * Motion (MOTIONS.md, ADR 0112): the block appears with `mail-fade-in` (160 ms
 * ease-out, opacity only) only when the read lands after the view was drawn, and a dropped row leaves at
 * once; under reduced motion nothing animates.
 */
import { useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../services/api/client';
import { useHouse } from './useMailData';
import { leavesAt } from './Compose/SendAtMenu';
import { prefersReducedMotion } from './mail-motion';
import { PressAct } from '@/pages/receiving/next/PressAct';

export interface MailReminder {
  letterId: string;
  with: string;
  subject: string | null;
  sentAt: string;
  dueAt: string;
  local: string;
  zone: string;
  due: boolean;
}

/** "You asked to hear back by Wed 09:00", in the house's own wall time. */
export function heardBackWords(r: Pick<MailReminder, 'local' | 'zone'>): string {
  const at = leavesAt({ choice: 'in_1h', local: r.local, zone: r.zone });
  return at ? `You asked to hear back by ${at}` : 'You asked to hear back';
}

const BUTTON = {
  background: 'none',
  border: 0,
  padding: '0 4px',
  minHeight: 32,
  cursor: 'pointer',
  fontSize: 12,
  fontWeight: 600,
  color: 'var(--seal-deep, #14515C)',
} as const;

/**
 * One read shared by the block, the warm on the No answer chip and the hold in
 * the people list (r113 mail-gap g8). No retry: a failed read says so at once,
 * so the list is never held behind a backoff.
 */
export const remindersQueryOptions = (house: string | null | undefined) => ({
  queryKey: ['mail-reminders', house] as const,
  enabled: Boolean(house),
  queryFn: async () => (await apiClient.get<MailReminder[]>('/mail/reminders')).data,
  staleTime: 30_000,
  retry: false as const,
});

export function RemindersDue({ onOpenPerson }: { onOpenPerson: (key: string) => void }) {
  const house = useHouse();
  const client = useQueryClient();
  const opts = remindersQueryOptions(house);
  const key = opts.queryKey;
  const q = useQuery(opts);
  // Fade only a block that arrives after the view was first drawn; one already read (warmed) is simply there.
  const lateRef = useRef<boolean | null>(null);
  if (lateRef.current === null) lateRef.current = q.isPending;
  const drop = useMutation({
    mutationFn: async (id: string) => apiClient.delete(`/mail/reminders/${id}`),
    onSuccess: (_r, id) => client.setQueryData<MailReminder[]>(key, (old) => (old ?? []).filter((r) => r.letterId !== id)),
  });
  if (q.isError) {
    return (
      <p role="status" data-testid="reminders-unread" style={{ margin: 0, fontSize: 12, color: 'var(--ink-2, #4F473C)' }}>
        Your reminders could not be read just now. That does not mean there are none.
      </p>
    );
  }
  const due = (q.data ?? []).filter((r) => r.due);
  if (!due.length) return null;
  return (
    <section aria-label="You asked to hear back" data-testid="reminders-due" className={lateRef.current && !prefersReducedMotion() ? 'mail-fade-in' : undefined} style={{ display: 'grid', gap: 4 }}>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4 }}>
        {due.map((r) => (
          <li
            key={r.letterId}
            data-testid="reminder-due"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 8,
              padding: '6px 10px',
              borderRadius: 8,
              border: '1px solid var(--paper-2, #EAE4D8)',
              fontSize: 13,
              color: 'var(--ink-1, #211C16)',
            }}
          >
            <span style={{ flex: '1 1 16ch', overflowWrap: 'anywhere' }}>
              {r.subject ? `“${r.subject}” · ` : ''}
              {heardBackWords(r)}
            </span>
            <button type="button" style={BUTTON} onClick={() => onOpenPerson(r.with)}>
              Open
            </button>
            <PressAct
              doneLabel=""
              style={BUTTON}
              aria-label={`Stop reminding me about ${r.subject ?? 'this letter'}`}
              disabled={drop.isPending}
              onAct={() => drop.mutateAsync(r.letterId)}
            >
              Stop reminding
            </PressAct>
          </li>
        ))}
      </ul>
      {drop.isError && (
        <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--ink-2, #4F473C)' }}>
          That reminder could not be dropped just now. It is still set.
        </p>
      )}
    </section>
  );
}
