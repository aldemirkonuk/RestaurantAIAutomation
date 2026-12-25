/**
 * The list the house pages are built from: a searchable set of rows, each
 * saying what it is and where it stands, opening one thing at a time.
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Why } from '@/components/mudavym/Why';
import { Collapse } from '@/components/mudavym/Collapse';
import './house-list.css';

/** `quiet` is unset or still loading, `warn` needs a person, `bad` failed or could not be read. */
export type RowTone = 'plain' | 'good' | 'quiet' | 'warn' | 'bad';

const fold = (v: string) => v.toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');

/** The address the reader has searched at: rows coming back from that search are not a fresh arrival at its `#id`. */
let searchedAt: string | null = null;

/** Every word typed must appear; Turkish letters match their plain ones. */
export function matches(query: string, ...hay: Array<string | null | undefined>): boolean {
  const text = fold(hay.filter(Boolean).join(' '));
  return fold(query).split(/\s+/).filter(Boolean).every((w) => text.includes(w));
}

export function SearchField({ value, onChange, label, placeholder }: {
  value: string; onChange: (v: string) => void; label: string; placeholder?: string;
}) {
  const { key } = useLocation();
  useEffect(() => () => { searchedAt = null; }, []);
  const change = (v: string) => { searchedAt = key; onChange(v); };
  const clearOnEscape = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && value) { e.stopPropagation(); change(''); }
  };
  return (
    <div className="hl-search">
      <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18"><circle cx="9" cy="9" r="5.5" /><path d="m13.2 13.2 4 4" /></svg>
      <input type="search" value={value} aria-label={label} placeholder={placeholder ?? label}
        onChange={(e) => change(e.target.value)} onKeyDown={clearOnEscape} />
      {value ? <button type="button" onClick={() => change('')}>Clear</button> : null}
    </div>
  );
}

export function NoMatch({ query, onClear, what }: { query: string; onClear: () => void; what: string }) {
  return (
    <div className="hl-empty" role="status">
      <p>No {what} matches “{query}”.</p>
      <button type="button" className="hl-btn" onClick={onClear}>Show all</button>
    </div>
  );
}

/** `about` is the explanation, one tap away at the foot of the group. */
export function ListGroup({ id, title, aside, about, aboutLabel = 'About these', children, testId }: {
  id?: string; title?: ReactNode; aside?: ReactNode; about?: ReactNode; aboutLabel?: string; children: ReactNode; testId?: string;
}) {
  const head = useId();
  return (
    <section className="hl-group" id={id} data-testid={testId} aria-labelledby={title ? head : undefined}>
      {title ? <div className="hl-group__head"><h2 id={head}>{title}</h2>{aside ? <span>{aside}</span> : null}</div> : null}
      <div className="hl-panel">{children}</div>
      {about ? <div className="hl-about"><Why label={aboutLabel}>{about}</Why></div> : null}
    </section>
  );
}

export function StateMark({ tone, children }: { tone: RowTone; children: ReactNode }) {
  return <span className="hl-state" data-tone={tone}>{children}</span>;
}

/** A row that goes somewhere: a link, so it can be opened in a new tab. */
export function LinkRow({ label, value, tone = 'plain', to, testId }: {
  label: string; value?: ReactNode; tone?: RowTone; to: string; testId?: string;
}) {
  return (
    <Link className="hl-row" to={to} data-testid={testId}>
      <span className="hl-row__label">{label}</span>
      {value != null ? <StateMark tone={tone}>{value}</StateMark> : null}
      <span className="hl-chev" aria-hidden="true" />
    </Link>
  );
}

/** A row that opens where it stands. Uncontrolled unless `open` is given; `#id` in the address opens it. */
export function FoldRow({ id, label, value, tone = 'plain', open, defaultOpen = false, onToggle, children, testId, lazy }: {
  id?: string; label: ReactNode; value?: ReactNode; tone?: RowTone;
  open?: boolean; defaultOpen?: boolean; onToggle?: (next: boolean) => void;
  children: ReactNode; testId?: string;
  /** Keep the content out of the page while closed (forms, or reads that wait to be asked). */
  lazy?: boolean;
}) {
  const [own, setOwn] = useState(defaultOpen);
  const isOpen = open ?? own;
  const body = useId();
  const row = useRef<HTMLDivElement>(null);
  const { hash, key } = useLocation();
  const told = useRef(onToggle);
  told.current = onToggle;
  useEffect(() => {
    if (!id || hash !== `#${id}` || searchedAt === key) return;
    setOwn(true);
    told.current?.(true);
    if (typeof row.current?.scrollIntoView === 'function') row.current.scrollIntoView({ block: 'start' });
  }, [hash, key, id]);
  return (
    <div ref={row} className="hl-fold" id={id} data-testid={testId} data-open={isOpen}>
      <button type="button" className="hl-row" aria-expanded={isOpen} aria-controls={body}
        onClick={() => { setOwn(!isOpen); onToggle?.(!isOpen); }}>
        <span className="hl-row__label">{label}</span>
        {value != null ? <StateMark tone={tone}>{value}</StateMark> : null}
        <span className="hl-chev" data-down aria-hidden="true" />
      </button>
      <div id={body}>
        <Collapse open={isOpen} unmountWhenClosed={lazy}>
          <div className="hl-fold__body">{children}</div>
        </Collapse>
      </div>
    </div>
  );
}

/** Rows gathered by who provides them, in the order they came. */
export function byProvider<T extends { providerLabel: string }>(rows: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(row.providerLabel, [...(groups.get(row.providerLabel) ?? []), row]);
  return [...groups];
}

/** One provider's rows under its name. */
export function ProviderGroup({ name, children }: { name: string; children: ReactNode }) {
  return <section className="hl-by" aria-label={name}><h3>{name}</h3>{children}</section>;
}
