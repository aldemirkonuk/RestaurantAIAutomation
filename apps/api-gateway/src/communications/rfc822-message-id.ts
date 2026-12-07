/**
 * One stored shape for an RFC 5322 Message-ID: `<id-left@id-right>`, angle
 * brackets kept, white space dropped, case kept.
 *
 * Why the brackets stay (the session's call, 2026-11-11):
 *  - The wire needs them. RFC 5322 §3.6.4 writes a msg-id as `"<" id-left "@"
 *    id-right ">"`, and `threadingHeader` (mime-headers.ts) keeps only `<...>`
 *    tokens. A bare id stored on an inbound row and handed to a reply as its
 *    In-Reply-To was dropped there, so the reply left without threading.
 *  - Every source already speaks it: Gmail's API returns the Message-ID,
 *    In-Reply-To and References headers with brackets, nodemailer's
 *    `info.messageId` has them, Postmark's `Message-ID` header has them, and
 *    both minting functions (gateway and orchestrator) write them.
 *  - Case is kept: the id is echoed back to the vendor's mail client, which
 *    compares it as written.
 *
 * The orchestrator has the same rule in
 * `services/agent-orchestrator/services/rfc822_message_id.py` and
 * the backfill `mail_message_id_one_shape` has it in SQL (both land in the stacked
 * follow-up branch fix/mail-message-id-backfill). Change all three together.
 */

/**
 * White space as `\s` reads it. `String.prototype.trim` strips exactly this set
 * (WhiteSpace + LineTerminator), so a one-character test agrees with it.
 */
const SPACE = /^\s$/;
const isSpace = (ch: string) => SPACE.test(ch);
const isEdge = (ch: string) => ch === "<" || ch === ">" || isSpace(ch);

/**
 * The stored shape of a Message-ID header value, or null when the value holds
 * no id. `<a@b>`, ` a@b `, `<a@b` and `x <a@b> <c@d>` all give `<a@b>`.
 * White space inside the brackets is kept except at the ends: an obsolete
 * quoted id-left (`<"a b"@x>`) stays whole, never cut to `<"a>`.
 *
 * Read in one pass, no regular expression over the value (CodeQL
 * js/polynomial-redos on B5, 2026-12-06, the session's call): the value comes
 * from the inbound webhook body, and the earlier patterns
 * (`<([^<>]*[^<>\s][^<>]*)>`, `^\s+|\s+$`, `^[\s<>]+|[\s<>]+$`) each took
 * time quadratic in it (`<` then 20 000 `!`: 221 ms; 15 MB is the body cap).
 * Rejected: a length cap in front of the same patterns. A Message-ID has no
 * hard length limit of its own, so any cap is a guess that drops a real id;
 * the linear reading needs no guess and gives the same answer
 * (`rfc822-message-id.spec.ts` checks it against the old patterns).
 */
export function canonicalMessageId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // The first `<...>` token holding more than white space: a `<`, then text
  // with no `<` or `>`, closed by `>`. A `<` that meets another `<` first, or
  // the end, opens no token; the search goes on from where it stopped.
  let open = value.indexOf("<");
  while (open !== -1) {
    let close = open + 1;
    while (
      close < value.length &&
      value[close] !== "<" &&
      value[close] !== ">"
    ) {
      close += 1;
    }
    if (close === value.length) break;
    if (value[close] === ">") {
      const inner = value.slice(open + 1, close).trim();
      if (inner) return `<${inner}>`;
      open = value.indexOf("<", close + 1);
    } else open = close;
  }
  // No token: the first run with no white space and no bracket, once the
  // leading white space and stray brackets are skipped.
  let start = 0;
  while (start < value.length && isEdge(value[start])) start += 1;
  let end = start;
  while (end < value.length && !isEdge(value[end])) end += 1;
  return end > start ? `<${value.slice(start, end)}>` : null;
}
