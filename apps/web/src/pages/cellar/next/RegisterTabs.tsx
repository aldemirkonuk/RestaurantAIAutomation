/** The one way between the registers: the book first, then each shelf this house carries. */
import { useLayoutEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { REGISTER_TITLE, registerHref, type RegisterId } from './cellar-format';

export default function RegisterTabs({ book, ids, open, waiting }: {
  /** What this house's book is called, on the first tab. */
  book: string;
  ids: RegisterId[];
  open: RegisterId;
  /** The house's registers are still being read: the row keeps its height and says nothing yet. */
  waiting: boolean;
}) {
  const nav = useRef<HTMLElement>(null);
  const go = useNavigate();
  const ways = [
    { to: '/cellar', label: book, on: false },
    ...ids.map((id) => ({ to: registerHref(id), label: REGISTER_TITLE[id], on: open === id })),
    { to: '/menu', label: 'Menu', on: false },
  ];
  // Between a phone and a desk the row can scroll sideways: the open shelf is brought into it.
  useLayoutEffect(() => {
    const row = nav.current;
    const on = row?.querySelector<HTMLElement>('[aria-current]');
    if (row && on) row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  }, [open, ids.length, waiting]);
  return (
    <>
      <nav ref={nav} aria-label="Cellar registers" className="cl-tabs" style={{ visibility: waiting ? 'hidden' : undefined }}>
        {ways.map((w) => (
          <Link key={w.to} to={w.to} className="cl-tab cl-ink cl-focus" aria-current={w.on ? 'page' : undefined}>{w.label}</Link>
        ))}
      </nav>
      {/* A thumb gets one control for the same way: eight tabs do not fit a phone. */}
      <span className="cl-tabs-phone" style={{ visibility: waiting ? 'hidden' : undefined }}>
        <select className="cl-field cl-focus" aria-label="Cellar register" value={ways.find((w) => w.on)?.to ?? registerHref(open)} onChange={(e) => go(e.target.value)}>
          {ways.some((w) => w.on) ? null : <option value={registerHref(open)}>{REGISTER_TITLE[open]}</option>}
          {ways.map((w) => <option key={w.to} value={w.to}>{w.label}</option>)}
        </select>
      </span>
    </>
  );
}
