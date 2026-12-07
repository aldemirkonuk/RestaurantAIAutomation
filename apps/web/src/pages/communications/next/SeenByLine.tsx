/**
 * Who in the house has seen this thread (r112 mail-gap g2): one line under the title, for an owner
 * or a manager. The gateway names the house's current owners and managers only, never the reader,
 * never staff; "before the newest letter" says their mark does not reach the newest letter a person
 * wrote in. Rejected: live presence ("reading now"), and read receipts to the vendor.
 *
 * Layout and motion (MOTIONS.md, ADR 0112): the slot holds 18 px from first paint, so the line
 * moves nothing when it fills. Words there at first paint do not animate; words that arrive or
 * change later take `mail-fade-in` (160 ms, opacity only); nothing moves under reduced motion.
 */
import { useRef } from 'react';
import { fmtWhen } from './cm-format';
import { MailMotionStyles } from './mail-motion';

export interface SeenBy {
  name: string;
  /** When they were last shown the thread; null when the gateway could not say (then no time is printed). */
  at: string | null;
  current: boolean;
}

/** The line's words; '' when the gateway said nothing (an older gateway). */
export function seenByWords(seenBy: readonly SeenBy[] | null | undefined): string {
  if (seenBy === undefined) return '';
  if (seenBy === null) return 'Who else has seen this could not be read.';
  if (!seenBy.length) return 'No one else has opened this yet.';
  // The time printed is when they saw it (B5 post-sync walk: it was the newest letter's date).
  return `Seen by ${seenBy
    .map((s) => (s.current ? (s.at ? `${s.name} ${fmtWhen(s.at)}` : s.name) : `${s.name}, before the newest letter`))
    .join(' · ')}`;
}

export function SeenByLine({ seenBy }: { seenBy: readonly SeenBy[] | null | undefined }) {
  const words = seenByWords(seenBy);
  // The first words drawn are part of the page; only later ones are news.
  const first = useRef<string | null>(null);
  if (first.current === null) first.current = words;
  const late = words !== '' && words !== first.current;
  return (
    <p
      data-testid="thread-seen-by"
      role="status"
      style={{ margin: 0, minHeight: 18, fontSize: 12, lineHeight: '18px', color: 'var(--ink-4, #665D50)' }}
    >
      {late && <MailMotionStyles />}
      <span key={words} className={late ? 'mail-fade-in' : undefined}>
        {words}
      </span>
    </p>
  );
}
