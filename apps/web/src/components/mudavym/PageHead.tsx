/**
 * The top of a room: its name, one line that says how things stand, and what
 * you can do. One per page (ADR 0443).
 *
 * `status` is one short sentence of live fact, never a description of the page.
 * `action` is the page's single main action; anything else goes in `more`.
 */

import type { ReactNode } from 'react';
import './page-kit.css';
import './page-head.css';

export interface PageHeadProps {
  title: ReactNode;
  status?: ReactNode;
  action?: ReactNode;
  more?: ReactNode;
  /** Tabs or filters that belong to the whole page, on their own row. */
  children?: ReactNode;
}

export function PageHead({ title, status, action, more, children }: PageHeadProps) {
  return (
    <header className="mdv-head">
      <div className="mdv-head__row">
        <div className="mdv-head__name">
          <h1>{title}</h1>
          {status ? <p>{status}</p> : null}
        </div>
        {(action || more) && (
          <div className="mdv-head__acts" data-main={action && more ? 'first' : undefined}>
            {/* First for the keyboard and a screen reader; the eye finds it at the edge. */}
            {action}
            {more}
          </div>
        )}
      </div>
      {children ? <div className="mdv-head__tools">{children}</div> : null}
    </header>
  );
}

export default PageHead;
