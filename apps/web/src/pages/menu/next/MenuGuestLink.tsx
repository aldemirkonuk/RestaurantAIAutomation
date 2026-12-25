/**
 * The guest link fold on /menu (r111 menu-g1, ADR 0403), for owners and managers only:
 * a 160 px QR for the house's current menu, Copy link, Download QR (SVG), New link and
 * Turn off. The link follows whichever menu is current, so it never needs reprinting
 * when a menu is made current; only New link or Turn off stop a printed QR, and both
 * ask first. Staff see nothing. Motion: the open fold inks in on the house's `ink`
 * token (opacity, 160 ms) through `.mdv-row[data-new]`; no height animation; reduced
 * motion: nothing animates.
 */
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import apiClient from '../../../services/api/client';
import './menu-rows.css';
import { MenuAct } from './MenuAct';

interface GuestLink {
  token: string;
  createdAt: string | null;
  revokedAt: string | null;
}

const KEY = ['menus', 'guest-link'];
const TARGET = { minHeight: 44, minWidth: 44 } as const;

export function guestUrl(token: string): string {
  return `${window.location.origin}/m/${token}`;
}

export function MenuGuestLink({ canManage }: { canManage: boolean }) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<'renew' | 'off' | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const qr = useRef<HTMLDivElement>(null);
  const client = useQueryClient();
  const q = useQuery({
    queryKey: KEY,
    queryFn: async () => (await apiClient.get<{ link: GuestLink | null }>('/menus/guest-link')).data.link,
    enabled: canManage && open,
  });
  const act = useMutation({
    mutationFn: async (what: 'renew' | 'off') =>
      what === 'renew'
        ? (await apiClient.post<{ link: GuestLink }>('/menus/guest-link')).data.link
        : (await apiClient.delete<{ link: GuestLink | null }>('/menus/guest-link')).data.link,
    onSuccess: (link, what) => {
      client.setQueryData(KEY, link);
      setConfirming(null);
      setSaid(what === 'renew' ? 'A new link is ready. Any QR printed before no longer opens the menu.' : 'The guest link is off. No QR opens the menu now.');
    },
    onError: () => setSaid('That did not go through, so nothing changed. Try again.'),
  });

  if (!canManage) return null;
  const link = q.data && !q.data.revokedAt ? q.data : null;
  const url = link ? guestUrl(link.token) : null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url as string);
      setSaid('The link is copied.');
    } catch {
      setSaid('The link could not be copied here. Select it above and copy it.');
    }
  };
  const download = () => {
    const svg = qr.current?.querySelector('svg');
    if (!svg) return;
    const blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'menu-qr.svg';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <section className="cl-panel" style={{ marginTop: 16 }} data-testid="menu-guest-link">
      <button
        type="button"
        className="cl-btn cl-focus"
        style={TARGET}
        aria-expanded={open}
        aria-controls="menu-guest-link-body"
        onClick={() => setOpen((o) => !o)}
      >
        Guest link
      </button>
      {open ? (
        <div id="menu-guest-link-body" className="mdv-row" data-new="true" style={{ marginTop: 10 }}>
          {q.isLoading ? (
            <p role="status" className="cl-said">Reading the guest link…</p>
          ) : q.isError ? (
            <p role="alert" className="cl-said">The guest link could not be read just now. Try again in a moment.</p>
          ) : link && url ? (
            <>
              <p className="cl-said" style={{ margin: 0 }}>
                Guests who scan this see the current menu. It follows whichever menu is made current, so it never needs printing again.
              </p>
              <div ref={qr} style={{ marginTop: 10 }} data-testid="menu-guest-qr">
                <QRCodeSVG value={url} size={160} title="QR code for the guest menu" />
              </div>
              <p className="cl-note" style={{ wordBreak: 'break-all' }} data-testid="menu-guest-url">{url}</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <button type="button" className="cl-btn cl-focus" style={TARGET} onClick={() => void copy()}>Copy link</button>
                <button type="button" className="cl-btn cl-focus" style={TARGET} onClick={download}>Download QR (SVG)</button>
                <button type="button" className="cl-btn cl-focus" style={TARGET} onClick={() => setConfirming('renew')}>New link</button>
                <button type="button" className="cl-btn cl-focus" style={TARGET} onClick={() => setConfirming('off')}>Turn off</button>
              </div>
            </>
          ) : (
            <>
              <p className="cl-said" style={{ margin: 0 }}>
                {q.data?.revokedAt
                  ? 'The guest link is off: no QR opens the menu.'
                  : 'Guests have no link to this menu yet. A link opens the current menu with no sign-in, and shows no cost and no person.'}
              </p>
              <MenuAct busy={act.isPending} failed={act.isError} done="Made" style={{ ...TARGET, marginTop: 8 }} onClick={() => act.mutate('renew')}>
                Make a guest link
              </MenuAct>
            </>
          )}
          {confirming ? (
            <div role="group" aria-label="Confirm" style={{ marginTop: 10 }} data-testid="menu-guest-confirm">
              <p className="cl-said" style={{ margin: 0 }}>
                {confirming === 'renew'
                  ? 'A new link stops every QR printed so far. Make a new one?'
                  : 'Turning it off stops every QR printed so far. Turn it off?'}
              </p>
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                <MenuAct busy={act.isPending} failed={act.isError} done="Done" style={TARGET} onClick={() => act.mutate(confirming)}>
                  {confirming === 'renew' ? 'Make a new link' : 'Turn it off'}
                </MenuAct>
                <button type="button" className="cl-btn cl-focus" style={TARGET} onClick={() => setConfirming(null)}>Keep it</button>
              </div>
            </div>
          ) : null}
          {said ? <p role="status" className="cl-said" style={{ marginTop: 6 }}>{said}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
