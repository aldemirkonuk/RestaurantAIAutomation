/**
 * Who has one of this person's threads, on line two of a Mail list row (r111
 * mail-gap g2; web r112 mail-fix). "Ayşe has it" or "You have it", for every
 * role: staff see the name and never an act.
 *
 * The slot keeps one width whether or not anybody has a thread, so a take or a
 * let-go elsewhere never moves the row's other facts. Absent (the holders could
 * not be read, or an older gateway) draws no slot at all: never "nobody".
 * The words enter with mail-fade-in (160 ms, opacity only) when the holder
 * changes; no exit, and nothing under reduced motion (ADR 0112).
 */
import { heldByWords, type MailHeldBy } from './mail-format';

/** Fits "Someone in the house has it" at 11.5 px before the ellipsis. */
export const HELD_SLOT_CH = 18;

export function PersonHeldBy({ heldBy, fade }: { heldBy: MailHeldBy | null | undefined; fade: boolean }) {
  if (heldBy === undefined) return null;
  const words = heldBy ? heldByWords(heldBy) : '';
  return (
    <span
      data-testid="person-held-slot"
      className="cx-meta ml-auto"
      style={{ width: `${HELD_SLOT_CH}ch`, flex: 'none', textAlign: 'right', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
      title={words || undefined}
    >
      {heldBy && (
        <span
          key={heldBy.by}
          data-testid="person-held-by"
          className={fade ? 'mail-fade-in' : undefined}
          style={{ color: heldBy.mine ? 'var(--seal-deep, #14515C)' : 'var(--ink-2, #4F473C)' }}
        >
          {words}
        </span>
      )}
    </span>
  );
}
