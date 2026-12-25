/**
 * "They are a vendor…" on a guest's page (r112 mail-gap g6). Owners and
 * managers only; MailTab passes it only to them, and the gateway refuses staff.
 *
 * The house says who the guest is: a NEW vendor (the existing AddVendorPanel,
 * filled from the guest's name and address) or one ALREADY in the book (the
 * address is added to that vendor as a contact, unless the book already holds
 * it). Then POST /mail/people/refile files every letter of that guest in this
 * house, and the house's notes under them, under the vendor, and the page
 * reopens as the vendor.
 *
 * The address goes into the book first, always: the reader files by the book,
 * so the letters that come later land with the re-filed ones. A failure after
 * the book write and before the re-file is safe to repeat: the book then holds
 * the address and only the re-file runs.
 *
 * Motion: none of its own. Both asks are `Panel`s, so `mdv-panel-settle`
 * (320ms, owned by components/mudavym/Sheet.tsx) brings them in, nothing
 * animates out, and under reduced motion nothing moves (MOTIONS.md, ADR 0112).
 */
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Panel } from '@/components/mudavym';
import { apiClient } from '../../../services/api/client';
import type { ProspectDto } from '../../../hooks/queries/usePromotionsQueries';
import { SANS } from './cm-format';
import type { BookEntry } from './Compose/useComposeData';
import { AddVendorPanel, BTN_PRIMARY, BTN_QUIET } from './SenderActs';
import { readFailure, writeFailureSentence } from './senders-format';
import { PressAct } from '@/pages/receiving/next/PressAct';

const TAP = { minHeight: 44 } as const;
const NOTE = { fontFamily: SANS, fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: '0 0 10px' } as const;

interface Refiled {
  key: string;
  providerId: string;
  letters: number;
  notes: number;
}

/** The guest's address from their person key, `guest:<address>`. */
export function guestAddressOf(withKey: string): string | null {
  const m = /^guest:(.+@.+)$/.exec(withKey.trim());
  return m ? m[1].toLowerCase() : null;
}

/** The book's vendors, one row each, with whether each already holds the address. */
export function vendorsOf(book: BookEntry[], address: string): Array<{ providerId: string; name: string; holds: boolean }> {
  const out = new Map<string, { providerId: string; name: string; holds: boolean }>();
  for (const e of book) {
    const row = out.get(e.providerId) ?? { providerId: e.providerId, name: e.providerName || e.email, holds: false };
    if (e.email.trim().toLowerCase() === address) row.holds = true;
    out.set(e.providerId, row);
  }
  return [...out.values()].sort((a, b) => Number(b.holds) - Number(a.holds) || a.name.localeCompare(b.name));
}

async function refile(address: string, providerId: string): Promise<Refiled> {
  const { data } = await apiClient.post<Refiled>('/mail/people/refile', { address, providerId });
  return data;
}

export function TheyAreAVendor({
  withKey,
  name,
  houseName,
  onRefiled,
}: {
  withKey: string;
  name: string | null;
  houseName: string | null;
  /** The person the page reopens as: `vendor:<id>`. */
  onRefiled: (key: string) => void;
}) {
  const address = guestAddressOf(withKey);
  const [ask, setAsk] = useState<'none' | 'which' | 'new'>('none');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const qc = useQueryClient();
  const book = useQuery<BookEntry[]>({
    queryKey: ['house-letter-book', 'they-are-a-vendor'],
    queryFn: async () => (await apiClient.get<{ entries: BookEntry[] }>('/communications/letters/book')).data.entries,
    enabled: ask === 'which',
    staleTime: 0,
  });
  const vendors = useMemo(() => (address && book.data ? vendorsOf(book.data, address) : []), [book.data, address]);
  if (!address) return null;
  const who = name ?? address;

  const done = (r: Refiled) => {
    void qc.invalidateQueries({ queryKey: ['mail-people'] });
    void qc.invalidateQueries({ queryKey: ['mail-threads'] });
    void qc.invalidateQueries({ queryKey: ['house-letter-book'] });
    setAsk('none');
    onRefiled(r.key);
  };

  const toExisting = async (v: { providerId: string; holds: boolean }) => {
    setBusy(true);
    setFailure(null);
    try {
      if (!v.holds) await apiClient.post(`/providers/${v.providerId}/contacts`, { name: who, email: address });
      done(await refile(address, v.providerId));
    } catch (err) {
      setFailure(writeFailureSentence(`Filing ${who} under that vendor`, readFailure(err)));
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const prospect: ProspectDto = {
    id: withKey,
    restaurant_id: null,
    domain: address.split('@')[1] ?? address,
    sender_email: address,
    sender_name: name,
    subject: null,
    snippet: null,
    body_preview: null,
    capture_reason: null,
  } as ProspectDto;

  return (
    <>
      <button
        type="button"
        data-testid="mail-they-are-a-vendor"
        onClick={() => {
          setFailure(null);
          setAsk('which');
        }}
        style={{ ...BTN_QUIET, ...TAP, justifySelf: 'start' }}
      >
        They are a vendor…
      </button>
      {ask === 'which' && (
        <Panel
          open
          onClose={() => setAsk('none')}
          closeLabel="Close"
          label={`Say which vendor ${who} is. Their letters and the house's notes on them move to that vendor. Leaving changes nothing.`}
          eyebrow="A guest who is a vendor · this house only"
          title={`Which vendor is ${who}?`}
          footer={
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" style={{ ...BTN_QUIET, ...TAP }} onClick={() => setAsk('none')}>
                Not now
              </button>
              <button type="button" data-testid="refile-new-vendor" style={{ ...BTN_PRIMARY, ...TAP }} disabled={busy} onClick={() => setAsk('new')}>
                A new vendor…
              </button>
            </div>
          }
        >
          <div style={{ padding: '12px 16px', fontFamily: SANS }}>
            <p style={NOTE}>
              Every letter from and to {address} in this house is filed under the vendor you choose, with the house's notes on
              them. The address is added to that vendor's book, so the letters that come later are filed there too.
            </p>
            {book.isError ? (
              <p role="alert" style={{ ...NOTE, color: 'var(--alarm-deep, #8C3322)' }}>
                The vendor book could not be read ({readFailure(book.error).message}). A new vendor can still be made.
              </p>
            ) : !book.data ? (
              <p style={NOTE}>Reading the vendor book…</p>
            ) : (
              <div className="flex flex-wrap gap-2" data-testid="refile-vendors">
                {vendors.map((v) => (
                  <PressAct
                    doneLabel=""
                    key={v.providerId}
                    type="button"
                    disabled={busy}
                    onAct={() => toExisting(v)}
                    style={{ ...BTN_QUIET, ...TAP }}
                  >
                    {v.holds ? `${v.name} (already holds this address)` : v.name}
                  </PressAct>
                ))}
              </div>
            )}
            {failure && (
              <p role="alert" style={{ ...NOTE, color: 'var(--alarm-deep, #8C3322)', marginTop: 10 }}>
                {failure}
              </p>
            )}
          </div>
        </Panel>
      )}
      {ask === 'new' && (
        <AddVendorPanel
          prospect={prospect}
          houseName={houseName}
          onClose={() => setAsk('none')}
          onAdd={async () => {
            const { data } = await apiClient.post<{ id: string }>('/providers', { name: who, email: address });
            done(await refile(address, data.id));
            return { promoted: true };
          }}
        />
      )}
    </>
  );
}
