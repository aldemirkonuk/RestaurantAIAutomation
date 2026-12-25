/**
 * The last waiting thing is done. A tick drawn once and one plain line, in the
 * place the work was. The caller shows it only on an answered, complete zero:
 * a register that was not read is never "all clear" (ADR 0020).
 */
import type { ReactNode } from 'react';
import { CaughtUpCheck } from './emptyArt';
import './empty-state.css';

export function AllClear({ children }: { children: ReactNode }) {
  return (
    <p className="mdv-allclear" role="status">
      <CaughtUpCheck />
      <span>{children}</span>
    </p>
  );
}

export default AllClear;
