/**
 * ProfileNext primitives — the page's one row shape, one chip, one field.
 *
 * The structural idea the whole page rests on: **every ROW — every thing
 * attached to this account — renders through the same `ConnectionRow`, so a
 * connection that works and one whose backend does not exist differ only in
 * their state chip and in whether the control is live or `disabled` with a
 * stated reason.** A section cannot quietly promote itself by being drawn
 * richer than its evidence, and a control whose backend is missing is a
 * `disabled` element carrying its reason in words — never a Connect button that
 * appears to work.
 *
 * Being exact about the scope of that claim, because it is easy to overstate:
 * `ConnectionRow` has fifteen call sites, across Registers II-VI (5 · 4 · 1 ·
 * 4 · 1), and no second row component exists. It does NOT draw Register I (identity fields) or Register VII (the
 * exit) — those are forms, and a form is a different kind of object, which is
 * what `Card` is for. The claim is "one shape for every attachment", not "one
 * shape for every element on the page".
 */

import { Answer } from '../../../components/house/Answer';
import { Watched } from '../../../components/house/Watched';
import { type ReactNode } from 'react';
import { FoldRow, ListGroup, type RowTone } from '../../../components/settings/HouseList';
import { EM } from './pf-format';
import type { ConnectionState } from './useProfileNextData';
import './profile-next.css';

export function Note({ children, id }: { children: ReactNode; id?: string }) {
  return <p id={id} className="pf-note">{children}</p>;
}

/** What just happened, said beside the control that did it. */
export function StatusLine({ tone, children }: { tone: 'error' | 'done'; children: ReactNode }) {
  return <p role="status" className="pf-said" data-tone={tone}>{children}</p>;
}

/** A group of rows. */
export const Register = ListGroup;

/** A sub-heading between rows of one group. */
export function Rail({ title, lead, children }: { title: string; lead: string; children: ReactNode }) {
  return (
    <>
      <div className="pf-rail"><h3>{title}</h3><Note>{lead}</Note></div>
      {children}
    </>
  );
}

/** One thing you can change. `id` opens it from the address bar. */
export function Card({ id, title, value, tone, lead, defaultOpen, children }: {
  id?: string; title: string; value?: ReactNode; tone?: RowTone; lead?: ReactNode; defaultOpen?: boolean; children: ReactNode;
}) {
  return (
    <FoldRow id={id} label={title} value={value} tone={tone} defaultOpen={defaultOpen}>
      {lead ? <p className="pf-note">{lead}</p> : null}
      {children}
    </FoldRow>
  );
}

/** Goes away when the read lands; still here means it did not. */
export function RetryLink({ onClick }: { onClick: () => unknown }) {
  return <Answer leaves why={null} className="pf-link" run={onClick} busy="Reading…" done="Read">Try again</Answer>;
}

const STATE_WORD: Record<ConnectionState, string> = {
  connected: 'Connected',
  available: 'Not connected',
  unavailable: 'Unavailable',
  unbuilt: 'Not built',
  unprovisioned: 'Provider not connected',
  unknown: EM,
};

const STATE_TONE: Record<ConnectionState, RowTone> = {
  connected: 'good', available: 'quiet', unavailable: 'quiet', unbuilt: 'quiet', unprovisioned: 'quiet', unknown: 'bad',
};

/** One attached thing: what it is, where it stands, and what you may do about it once open. */
export function ConnectionRow({ id, title, value, subtitle, state, reason, controls, detail, detailLabel }: {
  id?: string;
  title: string;
  /** Replaces the state word when the row has something truer to say. */
  value?: ReactNode;
  subtitle: ReactNode;
  state: ConnectionState;
  /** Why it is in this state. Never withheld when the control is off. */
  reason?: string | null;
  controls?: ReactNode;
  detail?: ReactNode;
  detailLabel?: string;
}) {
  return (
    <FoldRow id={id} label={title} value={value ?? STATE_WORD[state]} tone={STATE_TONE[state]}>
      <p className="pf-say">{subtitle}</p>
      {reason ? <p className="pf-note">{reason}</p> : null}
      {detail ? <div className="pf-detail">{detailLabel ? <h3>{detailLabel}</h3> : null}{detail}</div> : null}
      {controls ? <div className="pf-acts">{controls}</div> : null}
    </FoldRow>
  );
}

/** With `landed` it answers on itself: busy, then what came of it. */
export function Btn({ children, onClick, disabled, busy, landed, busyLabel, doneLabel, emphasis = 'quiet', title, type = 'button', 'aria-label': ariaLabel }: {
  children: ReactNode; onClick?: () => void; disabled?: boolean; busy?: boolean; emphasis?: 'quiet' | 'seal';
  landed?: boolean | null; busyLabel?: string; doneLabel?: string;
  title?: string; type?: 'button' | 'submit'; 'aria-label'?: string;
}) {
  if (landed !== undefined) {
    return (
      <Watched type={type} className="hl-btn" data-tone={emphasis === 'seal' ? undefined : 'quiet'} busy={busy ?? false} landed={landed}
        busyLabel={busyLabel} doneLabel={doneLabel} onClick={onClick} disabled={disabled} title={title} aria-label={ariaLabel}>
        {children}
      </Watched>
    );
  }
  return (
    <button type={type} className="hl-btn" data-tone={emphasis === 'seal' ? undefined : 'quiet'}
      onClick={onClick} disabled={disabled} aria-busy={busy || undefined} title={title} aria-label={ariaLabel}>
      {children}
    </button>
  );
}

export function Field({ id, label, value, onChange, type = 'text', disabled, readOnly, placeholder, autoComplete, inputMode, hint }: {
  id: string; label: string; value: string; onChange?: (v: string) => void; type?: string; disabled?: boolean;
  readOnly?: boolean; placeholder?: string; autoComplete?: string; inputMode?: 'text' | 'numeric' | 'email'; hint?: ReactNode;
}) {
  return (
    <div className="pf-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type={type} value={value} disabled={disabled} readOnly={readOnly} placeholder={placeholder}
        autoComplete={autoComplete} inputMode={inputMode} onChange={onChange ? (e) => onChange(e.target.value) : undefined} />
      {hint}
    </div>
  );
}

export function Choice({ id, label, value, onChange, options, disabled, hint }: {
  id: string; label: string; value: string; onChange: (v: string) => void;
  options: { value: string; label: string }[]; disabled?: boolean; hint?: ReactNode;
}) {
  return (
    <div className="pf-field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {hint}
    </div>
  );
}

export function Figure({ children }: { children: ReactNode }) {
  return <span className="pf-figure">{children}</span>;
}
