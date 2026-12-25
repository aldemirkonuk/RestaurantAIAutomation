/**
 * Locked prices -- `/menu`'s section for every price this house holds (ADR
 * 0193 round 3, L17, L23).
 *
 * THE FOUNDER, 2026-09-21, verbatim: "add a section to that where you can lock
 * price, but wha f that menu item disappears?". A lock whose wine leaves the
 * menu is KEPT, not dropped: it is listed here under "Locked, not on the
 * current menu", holds again if the same wine comes back, and moves to another
 * wine only when a person moves it. Nothing here expires on a timer; each lock
 * shows its age and the facts that say whether it still fits.
 *
 * READS AND WRITES (all house-scoped by the token):
 *   GET  /pricing/locks                   every open lock (anyone of the house)
 *   POST /pricing/locks/:id/change        change and keep locked (owner, manager)
 *   POST /pricing/locks/:id/release       release; the price does not change
 *   POST /pricing/locks/:id/move          move to another wine at a named price
 *   GET  /pricing/advice                  the house's wines, to choose a move target
 * The gateway refuses staff whatever this page offers.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  changeLockedPrice,
  getPriceAdvice,
  listPriceLocks,
  movePriceLock,
  releasePriceLock,
  type LockMarker,
  type PriceLock,
} from '../../../services/api/pricing';
import { Collapse } from '@/components/mudavym/Collapse';
import { Why } from '@/components/mudavym/Why';
import { useAuthStore } from '../../../stores';
import { formatMoney } from '../../../lib/currency';
import { formatHousePercent } from '../../../lib/house-number';
import { useHouseCurrencyCode } from '../../../hooks/queries/useHouseCurrencyCode';
import { MenuAct } from './MenuAct';

const EM = '—';

/**
 * A price in the house's own money (lib/currency formatMoney): "₺80,00" in a
 * lira house, never the bare "80.00" the r23 walk read beside "₺80,00" on the
 * same page. No code yet (still reading, or none recorded) prints the number
 * with "(currency not recorded)", as /menu's rows do.
 */
function money(n: number | null | undefined, currency: string | null): string {
  return n === null || n === undefined ? EM : formatMoney(n, currency);
}

function reasonOf(err: unknown): string {
  const e = err as { response?: { status?: number; data?: { message?: unknown } }; message?: string };
  if (e?.response?.status === 403) return 'only an owner or a manager can change a lock';
  const m = e?.response?.data?.message;
  if (typeof m === 'string' && m) return m;
  if (Array.isArray(m) && m.length) return String(m[0]);
  // The transport's own words ("Network Error") say nothing to a person: the
  // request never got an answer, so say that.
  const sent = err as { code?: unknown; response?: unknown };
  if (sent?.code === 'ERR_NETWORK' && !sent.response) return 'Mudavym could not be reached just now.';
  return e?.message || 'no reason was given';
}

/** '' is not a price here: a lock act always names one. */
function readPrice(raw: string): number | null {
  const t = raw.trim().replace(/^\$/, '');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

/** A percent as the advice states it: whole when whole, else one decimal, in the house's form. */
function pct(points: number, currency: string | null): string {
  const r = Math.round(points * 100) / 100;
  return formatHousePercent(r, currency, { digits: Number.isInteger(r) ? 0 : 1 });
}

/**
 * The off-target advice in the house's own numbers (r26 walk: a lira house
 * read "Raise the bottle to 194.29 (now 58.00, 70.2% below it)"). The same
 * sentence the gateway writes (`margin-to-target.ts`), built from its figures
 * with the house's money and percent. A gateway that does not send the
 * figures yet gets its own sentence printed as it came.
 */
export function adviceWords(l: PriceLock, currency: string | null): string | null {
  const a = l.advice;
  if (!a) return null;
  const { advisedPrice, gapPct, price, currentMarginPct, targetPct } = a;
  if (
    (a.state !== 'raise' && a.state !== 'lower') ||
    advisedPrice == null || gapPct == null || price == null ||
    currentMarginPct == null || targetPct == null
  )
    return a.sentence;
  const gap = pct(Math.abs(gapPct), currency);
  const margin = pct(currentMarginPct, currency);
  const target = pct(targetPct, currency);
  return a.state === 'raise'
    ? `Raise the ${l.kind} to ${money(advisedPrice, currency)} (now ${money(price, currency)}, ${gap} below it): today's margin is ${margin}, your target is ${target}.`
    : `Lower the ${l.kind} to ${money(advisedPrice, currency)} (now ${money(price, currency)}, ${gap} above it): today's margin is ${margin}, above your ${target} target.`;
}

/** One lock's facts, in words. The menu grouping says "not on the current menu" itself. */
export function markerWords(l: PriceLock, currency: string | null = null): string[] {
  const out: string[] = [];
  const has = (m: LockMarker) => l.markers.includes(m);
  if (has('off_target') && l.advice) out.push(`off your target margin: ${adviceWords(l, currency)}`);
  if (has('advice_unknown')) out.push(`no advice: ${l.adviceUnknownReason ?? 'the reason was not given'}`);
  if (has('menu_differs')) out.push(`the current menu reads ${money(l.menuPrice, currency)}`);
  if (has('wine_removed')) out.push('the wine was removed from inventory');
  if (has('author_without_access')) out.push('set by someone who no longer manages this house');
  return out;
}

function LockRow({ l, canManage, onSaid }: { l: PriceLock; canManage: boolean; onSaid: (s: string) => void }) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<'none' | 'change' | 'move'>('none');
  const [price, setPrice] = useState('');
  const [target, setTarget] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const done = (s: string) => {
    setMode('none');
    setPrice('');
    setTarget('');
    setFormError(null);
    onSaid(s);
    void queryClient.invalidateQueries({ queryKey: ['pricing'] });
    void queryClient.invalidateQueries({ queryKey: ['menu', 'plan'] });
  };
  const change = useMutation({
    mutationFn: (p: number) => changeLockedPrice(l.lockId, p),
    onSuccess: (r) => done(r.sentence),
  });
  const release = useMutation({ mutationFn: () => releasePriceLock(l.lockId), onSuccess: (r) => done(r.sentence) });
  const move = useMutation({
    mutationFn: (v: { target: string; price: number }) => movePriceLock(l.lockId, v.target, v.price),
    onSuccess: (r) => done(r.sentence),
  });
  // The house is in every pricing key: the gateway reads it from the token,
  // and one house's locks or advice must never stand under another's name
  // (MENU-01).
  const house = useAuthStore((s) => s.activeRestaurantId) ?? null;
  const wines = useQuery({ queryKey: ['pricing', 'advice', house], queryFn: getPriceAdvice, enabled: mode === 'move' });
  const busy = change.isPending || release.isPending || move.isPending;
  const failed = change.error ?? release.error ?? move.error;

  // r26: Enter already saves (each is a <form>); Escape now closes the open
  // form without saving, as it does in the menu's own price boxes, and the
  // cursor goes back to the button that opened it. Opening "Change and keep
  // locked" puts the cursor in its price box (a move starts at its wine list).
  const changeButton = useRef<HTMLButtonElement>(null);
  const moveButton = useRef<HTMLButtonElement>(null);
  const priceBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (mode === 'change') priceBox.current?.focus();
  }, [mode]);
  const close = () => {
    const back = mode === 'move' ? moveButton.current : changeButton.current;
    setMode('none');
    setPrice('');
    setTarget('');
    setFormError(null);
    back?.focus();
  };
  const onFormKey = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing || busy) return;
    e.preventDefault();
    close();
  };
  const submitChange = (e: FormEvent) => {
    e.preventDefault();
    const p = readPrice(price);
    if (p === null) return setFormError('Say the new price: a number of 0 or more.');
    change.mutate(p);
  };
  const submitMove = (e: FormEvent) => {
    e.preventDefault();
    const p = readPrice(price);
    if (!target) return setFormError('Choose the wine this lock moves to.');
    if (p === null) return setFormError('Say the price it is locked at: a move never guesses one.');
    move.mutate({ target, price: p });
  };

  const currency = useHouseCurrencyCode();
  const words = markerWords(l, currency);
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li className="menu-line" data-testid="locked-price-row">
      <button type="button" className="menu-line__sum" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <span className="menu-line__name">
          <span className="menu-line__title">
            {l.wine.name ?? 'A wine'}
            {l.wine.vintage ? ` ${l.wine.vintage}` : ''}
          </span>
          <span className="menu-line__about">
            {l.kind}, {l.ageDays} day{l.ageDays === 1 ? '' : 's'}
          </span>
          {words.length > 0 ? (
            <span className="menu-line__chips">
              <span className="menu-chip">Worth a look</span>
            </span>
          ) : null}
        </span>
        <span className="menu-line__price" data-sum="true">{money(l.lockedPrice, currency)}</span>
        <span className="menu-chev" aria-hidden="true" />
      </button>
      <div id={id}>
      <Collapse open={open} unmountWhenClosed>
      <div className="menu-line__more">
      <div className="menu-line__facts">
        <p>
          Locked by {l.lockedBy.name ?? 'someone whose name could not be read'}, {l.ageDays} day{l.ageDays === 1 ? '' : 's'} ago.
        </p>
        {l.note ? <p>“{l.note}”</p> : null}
        {words.length > 0 ? (
          <ul data-testid="locked-price-facts">
            {words.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        ) : null}
      </div>
      {canManage ? (
        <div className="menu-acts">
          <button ref={changeButton} type="button" className="cl-btn cl-focus" disabled={busy} onClick={() => setMode(mode === 'change' ? 'none' : 'change')}>
            Change price
          </button>
          {l.dormant === true ? (
            <button ref={moveButton} type="button" className="cl-btn cl-focus" disabled={busy} onClick={() => setMode(mode === 'move' ? 'none' : 'move')}>
              Move to another wine
            </button>
          ) : null}
          <MenuAct busy={release.isPending} failed={release.isError} done="Released"
            disabled={busy && !release.isPending}
            onClick={() => release.mutate()}
            aria-label={`Release the ${l.kind} lock on ${l.wine.name ?? 'this wine'}`}
          >
            Release
          </MenuAct>
        </div>
      ) : null}
      {mode === 'change' ? (
        <form onSubmit={submitChange} onKeyDown={onFormKey} className="menu-line__form">
          <label className="menu-field">
            New {l.kind} price
            <input ref={priceBox} className="cl-field" inputMode="decimal" enterKeyHint="done" aria-label={`New ${l.kind} price for ${l.wine.name ?? 'this wine'}`} value={price} onChange={(e) => setPrice(e.target.value)} />
          </label>
          <MenuAct busy={change.isPending} failed={change.isError} done="Saved" type="submit" data-main="true" disabled={busy && !change.isPending}>
            Save, keep locked
          </MenuAct>
        </form>
      ) : null}
      {mode === 'move' ? (
        <form onSubmit={submitMove} onKeyDown={onFormKey} className="menu-line__form">
          {wines.isLoading ? (
            <span className="cl-note">Reading this house's wines…</span>
          ) : wines.isError ? (
            <span role="alert" className="cl-note">The house's wines could not be read ({reasonOf(wines.error)}).</span>
          ) : (
            <label className="menu-field menu-field--wide">
              Move to
              <select className="cl-field" aria-label="Wine the lock moves to" value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">Choose a wine</option>
                {(wines.data?.wines ?? [])
                  .filter((w) => w.inventoryId !== l.inventoryId)
                  .map((w) => (
                    <option key={w.inventoryId} value={w.inventoryId}>
                      {w.wineName ?? w.inventoryId}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <label className="menu-field">
            At
            <input className="cl-field" inputMode="decimal" enterKeyHint="done" aria-label="Price the moved lock holds" value={price} onChange={(e) => setPrice(e.target.value)} />
          </label>
          <MenuAct busy={move.isPending} failed={move.isError} done="Moved" type="submit" data-main="true" disabled={(busy && !move.isPending) || wines.isLoading}>
            Move the lock
          </MenuAct>
        </form>
      ) : null}
      {formError ? (
        <span role="alert" className="cl-said">
          {formError}
        </span>
      ) : null}
      {failed ? (
        <span role="alert" className="cl-said">
          Nothing was changed: {reasonOf(failed)}.
        </span>
      ) : null}
      </div>
      </Collapse>
      </div>
    </li>
  );
}

/** The loading line's height plus the 19 px the settled block adds at 375 (perf p1-6); held only below 600 px wide, as in MenuVersions. */
const SETTLED_ROOM = 'clamp(0px, calc((600px - 100vw) * 1000), 42px)';

export function usePriceLocks() {
  const house = useAuthStore((s) => s.activeRestaurantId) ?? null;
  return useQuery({ queryKey: ['pricing', 'locks', house], queryFn: listPriceLocks });
}

export function LockedPrices({ canManage }: { canManage: boolean }) {
  const [said, setSaid] = useState<string | null>(null);
  const q = usePriceLocks();

  let body: ReactNode;
  if (q.isLoading) {
    body = (
      <p className="cl-said" role="status" style={{ minHeight: SETTLED_ROOM }} data-testid="locked-prices-loading">
        Reading the locked prices…
      </p>
    );
  } else if (q.isError || !q.data) {
    body = (
      <p className="cl-said" role="alert" data-testid="locked-prices-error">
        The locked prices could not be read ({reasonOf(q.error)}). This is not the same as having none.
      </p>
    );
  } else if (!q.data.readable) {
    body = (
      <p className="cl-said" role="alert" data-testid="locked-prices-error">
        {q.data.reason ?? 'The locked prices could not be read.'}
      </p>
    );
  } else if (q.data.locks.length === 0) {
    body = (
      <p className="cl-said" data-testid="locked-prices-none">
        No price is locked at this house. {canManage ? 'Keep one when you choose a menu, or from a menu’s plan.' : ''}
      </p>
    );
  } else {
    const onMenu = q.data.locks.filter((l) => l.dormant === false);
    const off = q.data.locks.filter((l) => l.dormant === true);
    // Whether these are on the current menu could not be read (L25): shown in
    // a group of their own, never under "On the current menu".
    const unknown = q.data.locks.filter((l) => l.dormant !== true && l.dormant !== false);
    const noMenu = q.data.currentMenus.length === 0;
    body = (
      <>
        <p className="cl-said" data-testid="locked-prices-standing">
          {q.data.counts.open} price{q.data.counts.open === 1 ? '' : 's'} locked
          {q.data.counts.toReview > 0 ? `, ${q.data.counts.toReview} worth a look` : ''}.
        </p>
        {!q.data.namesReadable ? <p className="cl-note">{q.data.namesReason}</p> : null}
        {!q.data.markersReadable ? <p className="cl-note">{q.data.markersReason}</p> : null}
        {onMenu.length > 0 ? (
          <div className="menu-group">
            <h3 className="menu-group__name">On the current menu</h3>
            <ul className="menu-lines" data-testid="locked-on-menu">
              {onMenu.map((l) => (
                <LockRow key={l.lockId} l={l} canManage={canManage} onSaid={setSaid} />
              ))}
            </ul>
          </div>
        ) : null}
        {off.length > 0 ? (
          <div className="menu-group">
            <h3 className="menu-group__name">{noMenu ? 'Locked (there is no current menu)' : 'Locked, not on the current menu'}</h3>
            <ul className="menu-lines" data-testid="locked-off-menu">
              {off.map((l) => (
                <LockRow key={l.lockId} l={l} canManage={canManage} onSaid={setSaid} />
              ))}
            </ul>
          </div>
        ) : null}
        {unknown.length > 0 ? (
          <div className="menu-group">
            <h3 className="menu-group__name">Locked (whether on the current menu could not be read)</h3>
            <p className="cl-said">These locks hold as they are.</p>
            <ul className="menu-lines" data-testid="locked-menu-unknown">
              {unknown.map((l) => (
                <LockRow key={l.lockId} l={l} canManage={canManage} onSaid={setSaid} />
              ))}
            </ul>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <section id="locked-prices" className="menu-part" aria-labelledby="locked-prices-h">
      <h2 id="locked-prices-h">Locked prices</h2>
      {body}
      {said ? (
        <p role="status" className="cl-said menu-said mdv-settle" data-testid="locked-prices-said">
          {said}
        </p>
      ) : null}
      <Why label="What a lock does">
        <p>
          A locked price stays as it is at this house: no menu, correction or accepted advice changes it until an owner or a
          manager does.{canManage ? '' : ' Only an owner or a manager changes or releases a lock.'}
        </p>
        <p>
          When its wine leaves the menu the lock is kept, and held again if the same wine comes back. A renamed wine or a
          new vintage is a different wine: move the lock to it by hand.
        </p>
      </Why>
    </section>
  );
}

export default LockedPrices;
