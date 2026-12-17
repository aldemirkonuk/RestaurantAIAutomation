/**
 * Copy link on a thread (r112 mail-r112-g7; SOTA: Front's "Copy link to
 * conversation"). The link is the thread's own address, `?tab=mail&thread=`.
 * It carries `with=vendor:<uuid>` for a vendor thread (one Gmail thread sent to
 * two vendors, or one group mail, is two threads, and the key alone opens only
 * the first letter's vendor) and never `with=` for a team member or a guest: an
 * address would land in a chat app.
 * Whoever opens it who may not read the thread is told the thread is not in
 * their house's mail, in the same words whether or not it exists.
 *
 * Feedback is words, not motion: the label swaps to "Link copied" for 1600 ms
 * (instant, polite live region). If the clipboard is refused, a read-only
 * field holding the link is shown with its text selected, so the reader can
 * copy it by hand.
 */

import { useEffect, useRef, useState } from 'react';

export const COPIED_FOR_MS = 1600;

/**
 * The thread's address. `vendorKey` is `vendor:<uuid>` (an id, no address) and
 * names which vendor's thread of that key this is; no other person rides along.
 */
export function threadLink(threadKey: string, vendorKey: string | null = null): string {
  const base = `${window.location.origin}/communications?tab=mail&thread=${encodeURIComponent(threadKey)}`;
  return vendorKey ? `${base}&with=${encodeURIComponent(vendorKey)}` : base;
}

export function CopyThreadLink({ threadKey, vendorKey = null }: { threadKey: string; vendorKey?: string | null }) {
  const [state, setState] = useState<'idle' | 'copied' | 'refused'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const field = useRef<HTMLInputElement | null>(null);
  const link = threadLink(threadKey, vendorKey);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  // Another thread opened in place: the words and the field belong to the last one.
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    setState('idle');
  }, [threadKey, vendorKey]);
  useEffect(() => {
    if (state === 'refused') field.current?.select();
  }, [state]);

  const copy = async () => {
    if (timer.current) clearTimeout(timer.current);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(link);
      setState('copied');
      timer.current = setTimeout(() => setState('idle'), COPIED_FOR_MS);
    } catch {
      setState('refused');
    }
  };

  return (
    <span className="inline-flex flex-wrap items-baseline gap-2">
      <button
        type="button"
        data-testid="thread-copy-link"
        className="mail-act max-md:inline-flex max-md:min-h-[44px] max-md:items-center"
        onClick={() => void copy()}
        style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}
      >
        <span aria-live="polite">{state === 'copied' ? 'Link copied' : 'Copy link'}</span>
      </button>
      {state === 'refused' && (
        <input
          ref={field}
          readOnly
          data-testid="thread-link-field"
          aria-label="Link to this thread"
          value={link}
          onFocus={(e) => e.currentTarget.select()}
          style={{ fontSize: 12, width: 'min(100%, 360px)', padding: '2px 4px', border: '1px solid var(--rule, #D9D1C3)', background: 'transparent', color: 'inherit' }}
        />
      )}
    </span>
  );
}
