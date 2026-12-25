/**
 * "Also write to the others on their letter" (r112 mail-gap g1, an ADR 0396 note).
 *
 * A reply goes to the person who wrote. This switch, off by default, also copies the people that
 * person's own letter went to, as the thread page offered them: never a typed address. Each one
 * is a chip that can be taken off. The server checks the same list again (422 otherwise).
 *
 * Motion (MOTIONS.md, ADR 0112): the chips row appears with `mail-fade-in` (160 ms ease-out,
 * opacity only) and leaves at once; a removed chip leaves at once; nothing moves under reduced
 * motion. The row holds 28 px while the switch is on.
 */
import { X } from 'lucide-react';
import { MailMotionStyles } from '../mail-motion';

/** The offered people, minus the address already in To. */
export function othersOnTheirLetter(offered: readonly string[] | undefined, to: string | null | undefined): string[] {
  const inTo = (to ?? '').trim().toLowerCase();
  return (offered ?? []).filter((a) => a.trim().toLowerCase() !== inTo);
}

export function alsoToWords(n: number): string {
  return n === 1 ? 'Also write to the 1 other on their letter' : `Also write to the ${n} others on their letter`;
}

export function AlsoToField({
  offered,
  on,
  chosen,
  onToggle,
  onRemove,
}: {
  offered: readonly string[];
  on: boolean;
  chosen: readonly string[];
  onToggle: (on: boolean) => void;
  onRemove: (address: string) => void;
}) {
  if (!offered.length) return null;
  return (
    <div style={{ display: 'grid', gap: 8, marginTop: -8 }}>
      <MailMotionStyles />
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={() => onToggle(!on)}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          minHeight: 44,
          background: 'none',
          border: 0,
          padding: 0,
          cursor: 'pointer',
          fontSize: 13,
          color: 'var(--ink-2, #3D362D)',
          textAlign: 'left',
        }}
      >
        <span
          aria-hidden
          style={{
            width: 28,
            height: 16,
            borderRadius: 8,
            flex: '0 0 auto',
            position: 'relative',
            background: on ? 'var(--ink-1, #211C16)' : 'var(--paper-2, #EAE4D8)',
          }}
        >
          <span
            style={{
              position: 'absolute',
              top: 2,
              left: on ? 14 : 2,
              width: 12,
              height: 12,
              borderRadius: 6,
              background: 'var(--paper-0, #FBF8F2)',
            }}
          />
        </span>
        {alsoToWords(offered.length)}
      </button>
      {on && (
        <ul
          aria-label="Also written to"
          data-testid="also-to-chips"
          className="mail-fade-in"
          style={{ display: 'flex', flexWrap: 'wrap', gap: 8, minHeight: 32, margin: 0, padding: 0, listStyle: 'none' }}
        >
          {chosen.map((a) => (
            <li
              key={a}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                minHeight: 32,
                padding: '0 4px 0 12px',
                borderRadius: 14,
                border: '1px solid var(--paper-2, #EAE4D8)',
                fontSize: 12,
                color: 'var(--ink-1, #211C16)',
              }}
            >
              {a}
              <button
                type="button"
                aria-label={`Do not write to ${a}`}
                onClick={() => onRemove(a)}
                style={{ display: 'inline-grid', placeItems: 'center', width: 32, height: 32, border: 0, background: 'none', cursor: 'pointer', color: 'var(--ink-4, #665D50)' }}
              >
                <X size={14} aria-hidden />
              </button>
            </li>
          ))}
          {!chosen.length && (
            <li style={{ fontSize: 12, color: 'var(--ink-4, #665D50)', alignSelf: 'center' }}>No one else; the reply goes to the writer alone.</li>
          )}
        </ul>
      )}
    </div>
  );
}
