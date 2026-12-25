import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Collapse } from '@/components/mudavym/Collapse';

/** One line that answers, and opens in place for the rest. */
export function Fold({
  label,
  value,
  note,
  warn,
  ariaLabel,
  defaultOpen = false,
  children,
}: {
  label: string;
  value?: ReactNode;
  /** A few words beside the value: what it is out of, or what is wrong. */
  note?: ReactNode;
  warn?: boolean;
  ariaLabel?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section className="tm-fold" aria-label={ariaLabel ?? label} data-open={open}>
      <h2 className="tm-fold__h">
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
          <span className="tm-fold__label">{label}</span>
          {note ? (
            <span className="tm-fold__note" data-warn={warn ? 'true' : undefined}>
              {note}
            </span>
          ) : null}
          {value !== undefined ? <span className="tm-fold__value">{value}</span> : null}
          <ChevronDown className="tm-icon tm-fold__turn" aria-hidden="true" />
        </button>
      </h2>
      <div id={id}>
        <Collapse open={open}>
          <div className="tm-fold__body">{children}</div>
        </Collapse>
      </div>
    </section>
  );
}
