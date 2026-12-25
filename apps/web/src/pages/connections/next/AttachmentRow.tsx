/**
 * One attached thing on `/connections`: closed, it is a name and where it
 * stands; open, it says whose it is, what it may do, what it last did, and how
 * to stop it. `stopNote` is required, so a row that cannot be stopped here has
 * to say who can. A thing nobody has connected gets the same row as a live one.
 *
 * An `alert` opens the row: a refused write must be seen where it was asked for.
 */

import { createContext, isValidElement, useContext, useEffect, useState, type ReactNode } from 'react';
import { FoldRow, matches, type RowTone } from '../../../components/settings/HouseList';
import { Watched } from '../../../components/house/Watched';
import { Why } from '../../../components/mudavym/Why';
import { HoldToApprove } from '../../../components/mudavym/HoldToApprove';
import { DASH } from './cx-format';

/** What is typed in the page's search; rows that do not match draw nothing. */
export const RowQuery = createContext('');

export type ChipTone = 'on' | 'off' | 'warn' | 'plain';

export interface RowChip {
  label: string;
  tone: ChipTone;
}

export interface RowPermission {
  text: string;
  /** false renders it as something the attachment may NOT do. */
  can: boolean;
}

/**
 * A plain control. There is NO `seal` flag on it any more, and its absence is
 * the point (audit, 2026-09-04).
 *
 * `is-seal` used to be a colour a caller could ask for, and callers did: the
 * calendar feed's "Regenerate" wore the seal's ring while being an ordinary
 * click. So the seal marked two different things — an act that had been proven
 * and an act that merely felt weighty — and the reader could not tell which
 * from looking. Now the seal's appearance is produced by `HoldToApprove` and by
 * nothing else, through `hold` below, so seeing it means a gesture is required.
 */
export interface RowControl {
  /** Keeps the button the same one while its label turns over (Consent, Withdraw consent). */
  key?: string;
  label: string;
  onClick?: () => void;
  /** Disabled controls MUST carry a reason — see `AttachmentRow`'s header. */
  disabled?: boolean;
  busy?: boolean;
  /** What came of it: a control that has this answers on itself. */
  landed?: boolean | null;
  busyLabel?: string;
  doneLabel?: string;
  /**
   * Render this control as a hold-to-approve gesture instead of a button.
   *
   * `onChallenge` is called when the hold BEGINS and must resolve the one-time
   * seal the write will carry; `onApprove` receives it. A control that reaches
   * a server-side seal MUST be one of these — a button that sends "I was
   * sealed" is the assertion-in-its-own-request flaw, and the type is what
   * stops the next person writing one.
   */
  hold?: {
    onChallenge: () => Promise<string | null>;
    onApprove: (challenge?: string | null) => void;
  };
  /** Lets a long label wrap instead of being clipped. See `.cx-hold-wide`. */
  wrap?: boolean;
}

export interface AttachmentRowProps {
  /** Opens this row from the address bar. */
  id?: string;
  /** Opens the row each time this changes to something truthy. */
  openWhen?: unknown;
  /** What a person fills in before the controls below it. */
  children?: ReactNode;
  title: string;
  chips?: RowChip[];
  /** "the house's" · "a person's" · "the deployment's" · "public to anyone". */
  owner: string;
  /** The address, the identifier, the thing you would paste into a ticket. */
  subtitle?: string | null;
  /**
   * The subtitle IS a credential, not a label for one — an iCal feed address, a
   * signed URL, a token. It renders normally; the attribute exists so anything
   * that captures the page can find it. The nightly walk masks
   * `[data-secret]` before it screenshots (ADR 0135), because a screenshot is a
   * picture and the artifact scrub reads bytes: a rendered token matches no
   * regex and would be published as "clean".
   */
  subtitleIsSecret?: boolean;
  /** What this is and why it matters, in the house's voice. */
  why: ReactNode;
  permissionsLabel?: string;
  permissions?: RowPermission[];
  lastLabel?: string;
  /** The headline fact. `null` renders the em dash, never "never" or "0". */
  last: string | null;
  lastDetail?: ReactNode;
  controls?: RowControl[];
  /** Required. A row with no control says who can stop it. */
  stopNote: string;
  /**
   * What just happened to THIS row, in the server's own words.
   *
   * Added 2026-09-04 with the sealed payment writes. A refused seal answers 403
   * with a whole sentence naming the check that failed and saying nothing was
   * changed; without a place to put it the row would go on looking exactly as
   * it did before, which is the "absence reported as health" shape aimed at a
   * write. It is `role="status"` so a screen reader hears the refusal, and it
   * is deliberately not a chip: a chip is the row's standing state, and this is
   * an account of one attempt.
   */
  alert?: string | null;
}

/** A why-line longer than this waits behind "Why it is here". */
export const WHY_COLLAPSE_AT = 140;

const INLINE_TEXT_TAGS = new Set(['em', 'strong', 'b', 'i', 'code', 'span']);

/**
 * The plain text of a why-line that is only words (strings, fragments, inline
 * emphasis), or null when it carries anything else (a button, a link, a
 * component), which must stay in view. The real callers pass fragments, not
 * strings, so a string-only test never folded anything.
 */
export function plainWhyText(node: ReactNode): string | null {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) {
    let out = '';
    for (const n of node) {
      const t = plainWhyText(n);
      if (t == null) return null;
      out += t;
    }
    return out;
  }
  if (isValidElement(node)) {
    const el = node as { type: unknown; props: { children?: ReactNode } };
    const isFragment = typeof el.type === 'symbol';
    const isInline = typeof el.type === 'string' && INLINE_TEXT_TAGS.has(el.type);
    if (!isFragment && !isInline) return null;
    return plainWhyText(el.props.children);
  }
  return null;
}

function toneOf(chips: RowChip[]): RowTone {
  if (chips.some((c) => c.tone === 'warn')) return 'warn';
  return chips.some((c) => c.tone === 'on') ? 'good' : 'quiet';
}

export function AttachmentRow({
  id, title, chips = [], owner, subtitle, subtitleIsSecret = false, why, permissionsLabel = 'May do', permissions = [],
  lastLabel = 'Last action', last, lastDetail, controls = [], stopNote, alert = null, children, openWhen,
}: AttachmentRowProps) {
  const query = useContext(RowQuery);
  const [open, setOpen] = useState(false);
  useEffect(() => { if (alert || openWhen) setOpen(true); }, [alert, openWhen]);
  if (!matches(query, title, owner, ...chips.map((c) => c.label), subtitleIsSecret ? null : subtitle)) return null;
  return (
    <FoldRow id={id} label={title} value={chips.map((c) => c.label).join(' · ') || undefined} tone={toneOf(chips)}
      open={open} onToggle={setOpen}>
      <div className="cx-row">
        {subtitle ? <p className="cx-row-sub" data-secret={subtitleIsSecret ? 'credential' : undefined}>{subtitle}</p> : null}
        {(plainWhyText(why)?.trim().length ?? 0) > WHY_COLLAPSE_AT
          ? <Why label="Why it is here"><p>{why}</p></Why>
          : <div className="cx-row-why">{why}</div>}
        <dl className="cx-facts">
          <div><dt>Whose</dt><dd className="cx-owner">{owner}</dd></div>
          <div className="cx-scope">
            <dt>{permissionsLabel}</dt>
            <dd>
              {permissions.length ? (
                <ul>{permissions.map((p) => <li key={p.text} className={p.can ? undefined : 'is-not'}>{p.text}</li>)}</ul>
              ) : DASH}
            </dd>
          </div>
          <div className="cx-last">
            <dt>{lastLabel}</dt>
            <dd>
              <span>{last ?? DASH}</span>
              {lastDetail ? <span className="cx-last-d">{lastDetail}</span> : null}
            </dd>
          </div>
        </dl>
        {children}
        {alert ? <p className="cx-ctl-alert" role="status">{alert}</p> : null}
        <div className="cx-ctl">
          {controls.map((c) =>
            c.hold ? (
              <HoldToApprove
                key={c.label}
                className={c.wrap ? 'cx-hold cx-hold-wide' : 'cx-hold'}
                label={c.busy ? `${c.label}…` : c.label}
                approvedLabel="Sealed"
                disabled={c.disabled || c.busy}
                onChallenge={c.hold.onChallenge}
                onApprove={c.hold.onApprove}
              />
            ) : c.busy === undefined ? (
              <button key={c.label} type="button" className="hl-btn" disabled={c.disabled} onClick={c.onClick}>{c.label}</button>
            ) : (
              <Watched key={c.key ?? c.label} className="hl-btn" busy={c.busy} landed={c.landed} disabled={c.disabled}
                busyLabel={c.busyLabel} doneLabel={c.doneLabel} onClick={c.onClick}>
                {c.label}
              </Watched>
            ),
          )}
        </div>
        <p className="cx-ctl-note">{stopNote}</p>
      </div>
    </FoldRow>
  );
}

/** A register that did not answer. Unread is said as unread, never drawn as empty. */
export function UnreadRegister({ id, name, detail, refused }: { id?: string; name: string; detail: string; refused: boolean }) {
  const query = useContext(RowQuery);
  if (!matches(query, name)) return null;
  return (
    <FoldRow id={id} label={name} value={refused ? 'Not yours to see' : 'Could not be read'} tone={refused ? 'quiet' : 'bad'}>
      <div className="cx-unread" role="status">
        <b>{name} could not be read.</b>{' '}
        {refused
          ? 'The gateway refused this read for your role, so nothing about it is shown — including whether anything is there.'
          : 'This is silence, and silence is not the same as nothing attached.'}
        <span className="cx-gateway-words">{detail}</span>
      </div>
    </FoldRow>
  );
}

export function LoadingRegister({ id, name }: { id?: string; name: string }) {
  return <p className="cx-loading" id={id} role="status">Reading {name}…</p>;
}
