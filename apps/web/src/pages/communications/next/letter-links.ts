/**
 * Links inside a letter's words (r113 mail gap 3). A letter is plain text, so
 * this finds the places a person would want to open: http(s):// and www. web
 * addresses, and bare e-mail addresses (opened as mailto). Nothing else is ever
 * made a link: javascript:, data: and file: never match, and every candidate is
 * parsed with URL and dropped unless it is http, https or mailto. Phone numbers
 * are not linked on purpose, since an order number or a price would be taken for
 * one. A letter links at most LINKS_PER_LETTER places; the rest stay as words.
 */

export const LINKS_PER_LETTER = 200;

export type LetterPiece =
  | { kind: 'text'; text: string }
  | {
      kind: 'link';
      text: string;
      href: string;
      /** The ASCII host, set only when the written host holds non-ASCII letters. */
      asciiHost: string | null;
    };

const CANDIDATE =
  /(?:https?:\/\/|(?<![\p{L}\p{N}.@/-])www\.)[^\s<>"`]+|(?<![\p{L}\p{N}._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/giu;

const TRAILING = /[.,;:!?]$/;

function count(s: string, ch: string): number {
  let n = 0;
  for (const c of s) if (c === ch) n += 1;
  return n;
}

/** Cut sentence punctuation, and a ')' with no '(' before it, off the end. */
export function trimLinkEnd(raw: string): string {
  let s = raw;
  for (;;) {
    if (TRAILING.test(s)) {
      s = s.slice(0, -1);
    } else if (s.endsWith(')') && count(s, ')') > count(s, '(')) {
      s = s.slice(0, -1);
    } else {
      return s;
    }
  }
}

function asLink(text: string): LetterPiece | null {
  const isMail = !/^(?:https?:\/\/|www\.)/i.test(text);
  const href = isMail ? `mailto:${text}` : /^www\./i.test(text) ? `https://${text}` : text;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'mailto:') {
    return null;
  }
  let asciiHost: string | null = null;
  if (!isMail) {
    const written = text.replace(/^https?:\/\//i, '').split(/[/?#]/)[0];
    // Any code unit past ASCII (surrogates included), without a control-range class.
    if (/[\u0080-\uffff]/.test(written)) asciiHost = url.hostname;
  }
  return { kind: 'link', text, href: isMail ? href : url.href, asciiHost };
}

/**
 * Split text into plain and link pieces. `budget` is how many more links this
 * letter may still have; `links` says how many this call used.
 */
export function tokenizeLetter(
  text: string,
  budget: number = LINKS_PER_LETTER,
): { pieces: LetterPiece[]; links: number } {
  const pieces: LetterPiece[] = [];
  let at = 0;
  let links = 0;
  const push = (t: string) => {
    if (t === '') return;
    const last = pieces[pieces.length - 1];
    if (last && last.kind === 'text') last.text += t;
    else pieces.push({ kind: 'text', text: t });
  };
  for (const m of text.matchAll(CANDIDATE)) {
    if (links >= budget) break;
    const start = m.index ?? 0;
    const linkText = trimLinkEnd(m[0]);
    const piece = linkText === '' ? null : asLink(linkText);
    if (!piece) continue;
    push(text.slice(at, start));
    pieces.push(piece);
    links += 1;
    at = start + linkText.length;
  }
  push(text.slice(at));
  return { pieces, links };
}
