/**
 * "To: every address" (r115 mail-gap g6): the Mail list, narrowed to the people who wrote to one of
 * the house's addresses. It filters on the road a letter came by, which the gateway knows; the To line
 * of a letter that came through an alias names an address the house never connected.
 *
 * For owners and managers only, and only when letters have come to two addresses or more: with one
 * there is nothing to choose. The browser's own list, so a phone shows its own picker and the keyboard
 * works as it does everywhere. No motion of its own: the list below re-enters by its own fade.
 */
import { useEffect } from 'react';
import { SANS } from './cm-format';
import { useHouse, useMailAddresses } from './useMailData';

const shownKey = (house: string) => `mail-address-filter:${house}`;

function wasShown(house: string): boolean {
  try {
    return Boolean(house) && window.sessionStorage.getItem(shownKey(house)) === '1';
  } catch {
    return false;
  }
}

/** Why the list is empty under an address. Never "no one has written" while something else narrows it too. */
export function addressEmptyWords(address: string, opts: { search: string; narrowed: boolean }): string {
  if (opts.search) return `No one who wrote to ${address} matches “${opts.search}”.`;
  if (opts.narrowed) return `No one who wrote to ${address} is in this list.`;
  return `No one has written to ${address}.`;
}

export function MailAddressFilter({ q, address, onAddress }: {
  q: ReturnType<typeof useMailAddresses>;
  /** '' for every address. */
  address: string;
  onAddress: (address: string) => void;
}) {
  const house = useHouse();
  const addresses = q.data?.addresses ?? [];
  const many = addresses.length > 1;
  useEffect(() => {
    if (!house || !q.data) return;
    try {
      if (many) window.sessionStorage.setItem(shownKey(house), '1');
      else window.sessionStorage.removeItem(shownKey(house));
    } catch {
      /* storage blocked: the next load does not hold the place */
    }
  }, [house, many, q.data]);

  if (q.isError && !q.data) {
    return (
      <p data-testid="addresses-unread" style={{ margin: 0, alignSelf: 'center', fontSize: 11, color: 'var(--ink-4, #665D50)', fontFamily: SANS }}>
        This house's addresses could not be read just now, so the list cannot be narrowed to one.
      </p>
    );
  }
  // Its place is kept while the read is on its way, when it was here before: nothing below moves.
  if (!many && !(q.isPending && wasShown(house))) return null;
  const on = address !== '';
  return (
    <select
      data-testid="address-filter"
      aria-label="The address letters came to"
      value={address}
      disabled={!many}
      onChange={(e) => onAddress(e.target.value)}
      className="mail-chip max-md:min-h-[44px]"
      style={{
        maxWidth: '100%',
        fontSize: 12,
        fontWeight: 600,
        fontFamily: SANS,
        padding: '4px 12px',
        borderRadius: 999,
        cursor: 'pointer',
        border: on ? '1px solid var(--seal-ring, rgba(26,94,107,.32))' : '1px solid var(--paper-2, #EAE4D8)',
        background: on ? 'var(--seal-tint, rgba(26,94,107,.1))' : 'transparent',
        color: on ? 'var(--seal-deep, #14515C)' : 'var(--ink-2, #4F473C)',
      }}
    >
      <option value="">To: every address</option>
      {addresses.map((a) => (
        <option key={a.address} value={a.address}>
          To: {a.address}
        </option>
      ))}
    </select>
  );
}
