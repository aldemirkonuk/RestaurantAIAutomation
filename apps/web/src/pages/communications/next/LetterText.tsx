/**
 * A letter's words in a Mail thread (r41 mail audit, gap 3): the letter's own
 * words, and the earlier letters it quotes folded behind one button that says
 * how many lines it holds. The quoted text is drawn only once opened, so a
 * long thread no longer lays out every earlier letter again under each reply.
 * The rule for where the cut falls is in quoted-history.ts.
 */
import { useMemo, useState, type CSSProperties } from 'react';
import { FindableWords } from './FindableWords';
import { markedParts } from './mail-format';
import { LINKS_PER_LETTER, tokenizeLetter, type LetterPiece } from './letter-links';
import { quotedToggleWords, splitQuotedHistory } from './quoted-history';

const WORDS: CSSProperties = {
  margin: 0,
  fontSize: 12.5,
  lineHeight: 1.5,
  color: 'var(--ink-2, #4F473C)',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
};

const TOGGLE: CSSProperties = {
  justifySelf: 'start',
  background: 'none',
  border: 'none',
  padding: '2px 0',
  font: 'inherit',
  fontSize: 11.5,
  color: 'var(--ink-4, #665D50)',
  textDecoration: 'underline',
  textUnderlineOffset: 2,
  cursor: 'pointer',
};

const HOST_NOTE: CSSProperties = { color: 'var(--ink-4, #665D50)', fontSize: 11 };

/** The words a search found, marked in a letter (r115 mail-r115-4). The bar in MailThread steps through them. */
export const HIT_MARK: CSSProperties = {
  background: 'var(--seal-tint, rgba(26,94,107,.14))',
  color: 'var(--ink-1, #211C16)',
  borderRadius: 2,
};

function Words({ text, term }: { text: string; term: string }) {
  if (term === '') return <>{text}</>;
  return (
    <>
      {markedParts(text, term).map((part, i) =>
        part.hit ? (
          <mark key={i} data-mail-hit="" style={HIT_MARK}>
            {part.text}
          </mark>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

function Pieces({ pieces, term }: { pieces: LetterPiece[]; term: string }) {
  return (
    <>
      {pieces.map((p, i) =>
        p.kind === 'text' ? (
          <Words key={i} text={p.text} term={term} />
        ) : (
          <span key={i}>
            <a
              href={p.href}
              target="_blank"
              rel="noopener noreferrer nofollow"
              referrerPolicy="no-referrer"
              style={{ color: 'inherit', textDecoration: 'underline', textUnderlineOffset: 2 }}
            >
              {p.text}
            </a>
            {p.asciiHost !== null && (
              <span data-testid="letter-link-host" style={HOST_NOTE}>
                {' '}
                ({p.asciiHost})
              </span>
            )}
          </span>
        ),
      )}
    </>
  );
}

export function LetterText({ text, term = '' }: { text: string; term?: string }) {
  const split = useMemo(() => splitQuotedHistory(text), [text]);
  // One cap for the whole letter: the quoted part only gets what the words left.
  const said = useMemo(() => tokenizeLetter(split.said), [split.said]);
  const quoted = useMemo(
    () =>
      split.quoted === null ? null : tokenizeLetter(split.quoted, LINKS_PER_LETTER - said.links),
    [split.quoted, said.links],
  );
  // A search that found its words in the quoted history opens it, so the words can be seen.
  const [open, setOpen] = useState(() => term !== '' && split.quoted !== null && markedParts(split.quoted, term).some((x) => x.hit));
  if (split.quoted === null) {
    return (
      <p style={WORDS}>
        <Pieces pieces={said.pieces} term={term} />
      </p>
    );
  }
  return (
    <>
      <p style={WORDS}>
        <Pieces pieces={said.pieces} term={term} />
      </p>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} style={TOGGLE}>
        {quotedToggleWords(open, split.quotedLines)}
      </button>
      {!open && split.quoted !== null && (
        <FindableWords text={split.quoted} onMatch={() => setOpen(true)} testId="quoted-findable" />
      )}
      {open && (
        <p data-testid="letter-quoted" style={{ ...WORDS, color: 'var(--ink-4, #665D50)' }}>
          <Pieces pieces={quoted?.pieces ?? []} term={term} />
        </p>
      )}
    </>
  );
}
