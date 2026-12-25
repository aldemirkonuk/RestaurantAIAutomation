import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { PublicShell } from '../../components/mudavym/PublicShell';
import '../../components/auth/door.css';

/** What a signed-out visitor sees at an address that does not exist. */
export function PublicNotFound() {
  const { pathname, search } = useLocation();
  const asked = pathname + search;
  return (
    <PublicShell
      title="This page is not here"
      voice="The link may be old, or the address mistyped."
      footer={
        <Link className="mdv-link" to="/">
          What is Mudavym?
        </Link>
      }
    >
      <div className="mdv-pub__plate door-plate mdv-pub__stack">
        <p style={{ overflowWrap: 'anywhere' }}>
          You asked for <strong>{asked}</strong>
        </p>
        <Link className="mdv-btn mdv-btn--seal" to="/">
          Go to the front page
        </Link>
        <Link className="mdv-btn" to={`/login?redirect=${encodeURIComponent(asked)}`}>
          Sign in
        </Link>
      </div>
    </PublicShell>
  );
}

/**
 * For the `*` route: a signed-out visitor is told the page does not exist
 * instead of being asked to sign in for it. Everyone else gets the house's own answer.
 */
export function SignedOutNotFound({ children }: { children: ReactNode }) {
  const { loading, isAuthenticated } = useAuth();
  return !loading && !isAuthenticated ? <PublicNotFound /> : <>{children}</>;
}
