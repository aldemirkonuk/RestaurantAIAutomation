/**
 * A letter's words in a Mail thread (r41 mail audit, gap 3): the letter's own
 * words, and the earlier letters it quotes folded behind one button that says
 * how many lines it holds. The quoted text is drawn only once opened, so a
 * long thread no longer lays out every earlier letter again under each reply.
 * The rule for where the cut falls is in quoted-history.ts.
 */
import { useMemo, useState, type CSSProperties } from 'react';
import { FindableWords } from './FindableWords';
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

function Pieces({ pieces }: { pieces: LetterPiece[] }) {
  return (
    <>
      {pieces.map((p, i) =>
        p.kind === 'text' ? (
          p.text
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

export function LetterText({ text }: { text: string }) {
  const split = useMemo(() => splitQuotedHistory(text), [text]);
  // One cap for the whole letter: the quoted part only gets what the words left.
  const said = useMemo(() => tokenizeLetter(split.said), [split.said]);
  const quoted = useMemo(
    () =>
      split.quoted === null ? null : tokenizeLetter(split.quoted, LINKS_PER_LETTER - said.links),
    [split.quoted, said.links],
  );
  const [open, setOpen] = useState(false);
  if (split.quoted === null) {
    return (
      <p style={WORDS}>
        <Pieces pieces={said.pieces} />
      </p>
    );
  }
  return (
    <>
      <p style={WORDS}>
        <Pieces pieces={said.pieces} />
      </p>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} style={TOGGLE}>
        {quotedToggleWords(open, split.quotedLines)}
      </button>
      {!open && split.quoted !== null && (
        <FindableWords text={split.quoted} onMatch={() => setOpen(true)} testId="quoted-findable" />
      )}
      {open && (
        <p data-testid="letter-quoted" style={{ ...WORDS, color: 'var(--ink-4, #665D50)' }}>
          <Pieces pieces={quoted?.pieces ?? []} />
        </p>
      )}
    </>
  );
}
