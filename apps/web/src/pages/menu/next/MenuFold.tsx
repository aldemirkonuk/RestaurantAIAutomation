/**
 * A fold of the menu page. It stays a native <details>, so a jump to a line
 * inside it and the browser's own find still open it; it opens on the house
 * collapse and closes at once.
 */
import type { ReactNode } from 'react';

export function MenuFold({ label, testId, children }: { label: ReactNode; testId?: string; children: ReactNode }) {
  return (
    <details className="menu-fold" data-testid={testId}>
      <summary className="cl-focus">{label}</summary>
      <div className="menu-fold__room">
        <div className="menu-fold__in">{children}</div>
      </div>
    </details>
  );
}
