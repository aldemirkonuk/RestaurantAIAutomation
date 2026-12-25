import { useId, useState, type FormEvent } from 'react';
import { pagesReadWords } from '../../../components/mudavym/DropZone';

/**
 * Read a menu from a link (r111 menu-r111-6): the web half of #2252, rebuilt on
 * POST /menus/import-url (#2580/#2581). Owners and managers only; the gateway
 * refuses staff (403) and fetches the page itself, inside its fence.
 */

/** The address the gateway is asked to read: https only, the scheme added when typed bare. */
export function httpsAddress(raw: string): { url: string; domain: string } | null {
  const typed = raw.trim();
  if (!typed) return null;
  // A bare domain and an http:// site are asked as https://: the gateway reads
  // https only, and most sites redirect there anyway (#2252's call).
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol === 'http:') parsed.protocol = 'https:';
  if (parsed.protocol !== 'https:' || !parsed.hostname.includes('.')) return null;
  if (parsed.username || parsed.password) return null;
  return { url: parsed.toString(), domain: parsed.hostname.replace(/^www\./, '') };
}

export function MenuLinkRead({ reading, disabled, onRead, pages = null }: {
  /** This box's read is under way. */
  reading: boolean
  /** The pages the server has read of a long file at the link, once it says its count (r114 menu-6). */
  pages?: { pagesDone: number; pagesTotal: number } | null
  /** Another read is under way: one read at a time. */
  disabled: boolean
  onRead: (url: string) => void
}) {
  const id = useId();
  const [value, setValue] = useState('');
  const target = httpsAddress(value);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!target || reading || disabled) return;
    onRead(target.url);
  };

  return (
    // noValidate: the browser's own URL check refuses a bare domain
    // ("meyhane.com.tr") in silence (0b7362473); httpsAddress is the check.
    <form onSubmit={submit} noValidate data-testid="menu-link-read" style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 12 }}>
      <label htmlFor={id} className="cl-said">
        Or read it from a link (the menu page on your website, a PDF, or a sheet published as CSV)
      </label>
      <input
        id={id}
        className="cl-field cl-focus"
        type="url"
        inputMode="url"
        autoComplete="url"
        placeholder="https://"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        style={{ minHeight: 44, width: '100%' }}
      />
      {/* The line's room is held with or without an address, so typing one never moves what is below. */}
      <div style={{ minHeight: 44, display: 'flex', alignItems: 'center' }}>
        {reading ? (
          <p role="status" className="cl-said" style={{ margin: 0 }} data-testid="menu-link-reading">
            Reading the menu from {target?.domain ?? 'the link'}…{pages ? ` ${pagesReadWords(pages.pagesDone, pages.pagesTotal)}.` : ''}
          </p>
        ) : (
          <button type="submit" className="cl-btn cl-focus" disabled={disabled || !target}>
            {target ? `Read the menu from ${target.domain}` : 'Use this link'}
          </button>
        )}
      </div>
    </form>
  );
}
