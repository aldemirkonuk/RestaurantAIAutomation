/**
 * Where an explanation goes when it is not needed to act: closed by default,
 * one tap away, never deleted (ADR 0443). A warning that changes what a person
 * should do is not an explanation; it stays on the page.
 */

import { useId, useState, type ReactNode } from 'react';
import { Collapse } from './Collapse';
import './page-kit.css';

export function Why({ label = 'How this works', children }: { label?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="mdv-why">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        {label}
        <span aria-hidden="true" data-open={open} />
      </button>
      <div id={id}>
        <Collapse open={open}>
          <div className="mdv-why__body">{children}</div>
        </Collapse>
      </div>
    </div>
  );
}

export default Why;
