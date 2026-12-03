/**
 * Forward a letter (r112 mail-gap g5, ADR 0396 note). What the composer adds
 * when it forwards one of the house's stored letters: the members it may also
 * go to, the original's files (copied by the gateway onto the g6b path), and
 * the line that says whose letter goes to whom.
 *
 * The composer never writes the "Forwarded letter" block: the gateway builds it
 * from the stored row (house-letters.service.ts, `forwardOf`). The writer sees
 * that the letter goes below their words, and Preview shows it as it will leave.
 */
import { useEffect, useRef, useState } from 'react';
import { apiClient } from '../../../../services/api/client';
import { MONO, SANS } from './compose-format';
import type { LetterFile } from './MailFilePicker';
import type { Recipient } from './RecipientField';
import { errText } from './useComposeData';

/** The stored letter a forward carries, taken from the thread page already read. */
export interface MailForward {
  letterId: string;
  subject: string | null;
  /** When it arrived or left. */
  at: string | null;
  kind: 'vendor' | 'team' | 'guest';
  /** Who wrote it, as the thread names them. */
  writer: string;
}

export interface ForwardMember {
  name: string | null;
  email: string;
}

/** "Fwd: <subject>", never "Fwd: Fwd:". */
export function forwardSubject(subject: string | null): string {
  const s = (subject ?? '').trim();
  if (!s) return 'Fwd:';
  return /^fwd?:/i.test(s) ? s : `Fwd: ${s}`;
}

/** A guest's words leaving for a vendor are said, by name, before the hold. */
export function forwardSendsLine(forward: MailForward | null, to: Recipient | null): string | null {
  if (!forward || forward.kind !== 'guest' || !to?.providerId) return null;
  return `This sends ${forward.writer}'s letter to ${to.providerName || to.email}`;
}

const NOTE = { fontSize: 12, color: 'var(--ink-3, #7C7365)', margin: 0 } as const;

/**
 * The original's files, copied once per letter when the sheet opens for an
 * owner or a manager. Over 3 files or 5 MB, the gateway's sentence names the
 * files that do not fit and the letter goes on without them.
 */
export function useForwardFiles(
  forward: MailForward | null,
  enabled: boolean,
  setFiles: (files: LetterFile[]) => void,
): string | null {
  const [note, setNote] = useState<string | null>(null);
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (!forward || !enabled || asked.current === forward.letterId) return;
    asked.current = forward.letterId;
    apiClient
      .post<{ files: LetterFile[]; removed: string[] }>('/communications/letters/forward-files', { letterId: forward.letterId })
      .then(({ data }) => {
        setFiles(data.files ?? []);
        const removed = data.removed ?? [];
        setNote(
          removed.length
            ? `${removed.join(', ')} ${removed.length === 1 ? 'was' : 'were'} removed under the house's mail retention rule, so ${removed.length === 1 ? 'it is' : 'they are'} not carried.`
            : null,
        );
      })
      .catch((e) => setNote(`${errText(e)} The letter goes on without its files.`));
  }, [forward, enabled, setFiles]);
  return note;
}

/** The members a forward may go to besides the book. */
export function useForwardMembers(enabled: boolean): { members: ForwardMember[]; failed: string | null } {
  const [members, setMembers] = useState<ForwardMember[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    apiClient
      .get<{ members: ForwardMember[] }>('/communications/letters/forward-members')
      .then(({ data }) => live && setMembers(data.members ?? []))
      .catch((e) => live && setFailed(errText(e)));
    return () => {
      live = false;
    };
  }, [enabled]);
  return { members, failed };
}

/** "Or someone who works here": one 44 px button per member. */
export function ForwardMemberPick({
  members,
  failed,
  onChoose,
}: {
  members: ForwardMember[];
  failed: string | null;
  onChoose: (r: Recipient) => void;
}) {
  if (failed) {
    return (
      <p role="status" data-testid="forward-members-failed" style={NOTE}>
        Who works here could not be read ({failed}). A vendor in the book can still be chosen above.
      </p>
    );
  }
  if (!members.length) return null;
  return (
    <div data-testid="forward-members" style={{ fontFamily: SANS }}>
      <p
        style={{
          fontFamily: MONO,
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          color: 'var(--ink-4, #665D50)',
          margin: '0 0 4px',
        }}
      >
        Or someone who works here
      </p>
      <div className="flex flex-wrap gap-2">
        {members.map((m) => (
          <button
            key={m.email}
            type="button"
            onClick={() => onChoose({ providerId: null, providerName: m.name ?? m.email, email: m.email })}
            style={{
              minHeight: 44,
              fontSize: 12.5,
              padding: '0 12px',
              borderRadius: 8,
              border: '1px solid var(--paper-2, #EAE4D8)',
              background: 'transparent',
              color: 'var(--ink-1, #211C16)',
              cursor: 'pointer',
            }}
          >
            {m.name ?? m.email}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Below the words: where the stored letter goes, and what happened to its files. */
export function ForwardBelow({ forward, filesNote }: { forward: MailForward; filesNote: string | null }) {
  return (
    <div className="grid gap-1" data-testid="forward-below">
      <p style={NOTE}>
        {`${forward.writer}'s letter goes below your words, as it was stored. Preview shows it as it will leave.`}
      </p>
      {filesNote && (
        <p role="status" data-testid="forward-files-note" style={NOTE}>
          {filesNote}
        </p>
      )}
    </div>
  );
}
