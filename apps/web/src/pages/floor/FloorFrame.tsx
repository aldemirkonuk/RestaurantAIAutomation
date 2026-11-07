/**
 * The door every floor route goes through (ADR 0345 E6–E8).
 *
 * 1. The switch. `floor_checker` off (or unreadable — it fails closed, E7)
 *    and the route is not there: the house's own 404 (`ShellCatchAll`), the
 *    same answer any unknown path gets, so a dark house shows no trace of
 *    the floor. While the first read is in flight it waits, quietly.
 * 2. The role. `/floor` and `/floor/builder` are owners' and managers'
 *    (ADR 0346 D2: every figure is theirs only). Staff are sent to their own
 *    floor, the phone at `/floor/me` — a waiter typing `/floor` lands where
 *    their tables are, not on a refusal. A signed-in person with no role in
 *    this house is told so. The gateway refuses either way (403); this is the
 *    page agreeing with it.
 * 3. The frame. The routes are not design-gated pages (`MUDAVYM_PAGES`), so
 *    this does the two things `PageGate` would: it claims the shell for the
 *    house's ground while mounted (`lib/mudavym/shellGround`), so the shell's
 *    overlays draw in the house shape, and it holds the sheet stack.
 */

import { ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { AuthContext } from '../../contexts/AuthContext';
import { ShellCatchAll } from '../../components/mudavym/ShellCatchAll';
import { SheetStackProvider } from '../../components/mudavym/SheetStack';
import {
  MudavymGroundContext,
  claimMudavymShell,
  readShellGroundFromDom,
  releaseMudavymShell,
  type MudavymGround,
} from '../../lib/mudavym/shellGround';
import { useFloorSwitch } from '../../lib/floor/useFloorSwitch';
import { normalRole } from '../../lib/mudavym/shellRoleFlags';
import './floor.css';

export type FloorNeed = 'manager' | 'member';

function Waiting({ chromeFree }: { chromeFree: boolean }) {
  return (
    <div className="fl-page mudavym" role="status" aria-live="polite">
      <div className={chromeFree ? 'fl-me' : 'fl-wrap'}>
        <p className="fl-quiet">Opening the floor…</p>
      </div>
    </div>
  );
}

export function FloorFrame({
  need,
  chromeFree = false,
  children,
}: {
  need: FloorNeed;
  chromeFree?: boolean;
  children: ReactNode;
}) {
  const auth = useContext(AuthContext);
  const role = normalRole(auth?.activeRole ?? auth?.user?.role ?? null);
  const on = useFloorSwitch(true);
  const token = useRef<symbol>(Symbol('floor-frame'));
  const [ground, setGround] = useState<MudavymGround | undefined>(undefined);
  const showing = on === true && (need === 'member' ? role !== null : role === 'owner' || role === 'manager');

  useEffect(() => {
    if (!showing) return;
    const id = token.current;
    const measured = readShellGroundFromDom();
    setGround(measured);
    claimMudavymShell(id, measured);
    return () => releaseMudavymShell(id);
  }, [showing]);

  if (on === null || (auth?.loading ?? false)) return <Waiting chromeFree={chromeFree} />;
  if (on === false) return <ShellCatchAll />;
  if (need === 'manager' && role === 'staff') return <Navigate to="/floor/me" replace />;
  if (role === null) {
    return (
      <div className="fl-page mudavym">
        <div className={chromeFree ? 'fl-me' : 'fl-wrap'}>
          <p className="fl-eyebrow">Floor</p>
          <h1 className="fl-title">Not a member of this house</h1>
          <p className="fl-note" style={{ marginTop: 8 }}>
            The floor belongs to the house you are working in, and your account holds no role in
            this one. Switch to a house you belong to, or ask one of its owners to add you.
          </p>
        </div>
      </div>
    );
  }

  return (
    <MudavymGroundContext.Provider value={ground}>
      <SheetStackProvider>{children}</SheetStackProvider>
    </MudavymGroundContext.Provider>
  );
}

export default FloorFrame;
