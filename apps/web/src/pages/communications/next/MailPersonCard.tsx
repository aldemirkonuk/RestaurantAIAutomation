/**
 * "Who they are" on a Mail person page (r113 mail-gap g1): the addresses this
 * person writes from, the house's addresses they write to, and for a vendor the
 * book's contacts, a way into Vendors and the orders still open with them.
 *
 * Layout: the block sits under the person's h2 in a slot whose height is held
 * from the first frame (PERSON_CARD_RESERVE_PX, by kind and role), so the
 * thread list below does not move when the answer lands. Motion (MOTIONS.md,
 * ADR 0112): text that arrives after the first paint fades in with
 * mail-fade-in (160 ms, opacity only); under reduced motion it simply appears.
 * Nothing exits.
 *
 * Rejected (session's call): a side panel (375 px has no room; the page already
 * is the person); showing guests' addresses to staff (staff never reach a guest
 * page, and the gateway withholds the house's own mailboxes from them).
 */
import { useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { failedReadWords } from './cm-format';
import { useMailPerson, type MailPersonAddress, type MailPersonCard as Card } from './useMailData';

const ROW_PX = 20;
const GAP_PX = 4;
/** Rows the answer usually has: from, to (owner/manager), contacts + links (vendor). */
export function personCardRows(kind: 'vendor' | 'team' | 'guest', mayReadHouseAddresses: boolean): number {
  return 1 + (mayReadHouseAddresses ? 1 : 0) + (kind === 'vendor' ? 2 : 0);
}
export function personCardReservePx(kind: 'vendor' | 'team' | 'guest', mayReadHouseAddresses: boolean): number {
  const rows = personCardRows(kind, mayReadHouseAddresses);
  return rows * ROW_PX + (rows - 1) * GAP_PX;
}

const TERM = { fontSize: 11.5, color: 'var(--ink-4, #665D50)', minWidth: 76 } as const;
const VALUE = { fontSize: 12.5, color: 'var(--ink-2, #4F473C)', overflowWrap: 'anywhere', margin: 0 } as const;
const ADDRESS = { fontFamily: 'var(--font-mono, ui-monospace, monospace)', fontSize: 12, color: 'var(--ink-1, #211C16)' } as const;
const LINK = { fontSize: 12, fontWeight: 600, color: 'var(--seal-deep, #14515C)' } as const;

const count = new Intl.NumberFormat('en-US');
const letters = (n: number) => `${count.format(n)} letter${n === 1 ? '' : 's'}`;

/** A day in the house's zone ("3 Feb 2027"); with no zone, this device's day, said so in the title. */
export function houseDay(iso: string | null, zone: string | null): { text: string; title: string } {
  const d = iso ? new Date(iso) : null;
  if (!d || !Number.isFinite(d.getTime())) return { text: 'no date', title: 'No date was stored' };
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
  if (zone) {
    try {
      return { text: new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: zone }).format(d), title: `In the house's time zone (${zone})` };
    } catch {
      // An unknown zone is no zone.
    }
  }
  return { text: new Intl.DateTimeFormat('en-GB', opts).format(d), title: "On this device's clock: the house's time zone is not set" };
}

function Addresses({ list, zone, testId }: { list: MailPersonAddress[]; zone: string | null; testId: string }) {
  return (
    <ul data-testid={testId} style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 2 }}>
      {list.map((a) => {
        const day = houseDay(a.lastAt, zone);
        return (
          <li key={a.address} style={VALUE}>
            <span style={ADDRESS}>{a.address}</span> · {letters(a.letters)} · last <time dateTime={a.lastAt ?? undefined} title={day.title}>{day.text}</time>
          </li>
        );
      })}
    </ul>
  );
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-2" style={{ minHeight: ROW_PX }}>
      <dt style={TERM}>{term}</dt>
      <dd style={{ margin: 0, flex: '1 1 14rem', minWidth: 0 }}>{children}</dd>
    </div>
  );
}

function Answer({ card }: { card: Card }) {
  const v = card.vendor;
  return (
    <dl style={{ margin: 0, display: 'grid', gap: GAP_PX }}>
      <Row term="Writes from">
        {card.writesFrom.length ? (
          <Addresses list={card.writesFrom} zone={card.zone} testId="person-writes-from" />
        ) : (
          <p style={VALUE}>No letter from them has kept its sender's address.</p>
        )}
        {card.lettersWithNoAddress > 0 && (
          <p data-testid="person-no-address" style={{ ...VALUE, fontSize: 11.5, color: 'var(--ink-4, #665D50)' }}>
            and {letters(card.lettersWithNoAddress)} from before addresses were kept
          </p>
        )}
      </Row>
      {card.writesTo && (
        <Row term="Writes to">
          {card.writesTo.length ? (
            <Addresses list={card.writesTo} zone={card.zone} testId="person-writes-to" />
          ) : (
            <p style={VALUE}>None of the house's own addresses yet.</p>
          )}
        </Row>
      )}
      {v && (
        <>
          <Row term="In the book">
            {v.contacts.length ? (
              <ul data-testid="person-contacts" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 2 }}>
                {v.contacts.map((c, i) => (
                  <li key={`${c.name}-${i}`} style={VALUE}>
                    {c.name}
                    {c.role ? ` (${c.role})` : ''}
                    {c.primary ? ' · main contact' : ''}
                    {c.email ? <> · <span style={ADDRESS}>{c.email}</span></> : null}
                    {c.phone ? <> · {c.phone}</> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p style={VALUE}>No contacts in the vendor book.</p>
            )}
          </Row>
          <div className="flex flex-wrap items-baseline gap-x-3" style={{ minHeight: ROW_PX }}>
            <Link data-testid="person-open-in-vendors" to={`/vendors?vendor=${encodeURIComponent(v.providerId)}`} style={LINK}>
              Open in Vendors
            </Link>
            {v.openOrders > 0 ? (
              <Link data-testid="person-open-orders" to="/orders" style={LINK}>
                {count.format(v.openOrders)} open order{v.openOrders === 1 ? '' : 's'}
              </Link>
            ) : (
              <span data-testid="person-open-orders" style={VALUE}>No open orders</span>
            )}
          </div>
        </>
      )}
    </dl>
  );
}

export function MailPersonCard({
  withKey,
  kind,
  mayReadHouseAddresses,
}: {
  withKey: string;
  kind: 'vendor' | 'team' | 'guest';
  /** An owner or a manager: the "Writes to" row is theirs to read. */
  mayReadHouseAddresses: boolean;
}) {
  const q = useMailPerson(withKey);
  // Late text fades; text already there on the first paint (a cached answer) does not.
  const firstPaintHadIt = useRef(Boolean(q.data));
  const fade = firstPaintHadIt.current ? undefined : 'mail-fade-in';
  return (
    <section
      aria-label="Who they are"
      data-testid="person-card"
      aria-busy={q.isPending || undefined}
      style={{ minHeight: personCardReservePx(kind, mayReadHouseAddresses), fontFamily: 'inherit' }}
    >
      {q.data ? (
        <div className={fade}>
          <Answer card={q.data} />
        </div>
      ) : q.isError ? (
        // role=status, not alert: the threads are the page; this block failing is not urgent news.
        <p role="status" data-testid="person-card-unread" className={fade} style={VALUE}>
          Who they are could not be read ({failedReadWords(q.error)}).{' '}
          <button type="button" onClick={() => void q.refetch()} style={{ ...LINK, background: 'none', border: 0, padding: 0, cursor: 'pointer' }}>
            Read again
          </button>
        </p>
      ) : (
        <p data-testid="person-card-pending" style={{ ...VALUE, color: 'var(--ink-4, #665D50)' }}>
          Reading who they are…
        </p>
      )}
    </section>
  );
}
