/**
 * `/profile`: one person's account, and only theirs. What the restaurant attached
 * lives on `/connections` (ADR 0114).
 *
 * Every row says where a thing stands before it is opened. A read that failed is
 * said as unread, never drawn as "none" (ADR 0020), and a protection that is not
 * built says so instead of showing a switch that does nothing.
 */

import { IntegrationReturnNotice } from '../../authorize-integration/IntegrationReturnNotice'
import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { HoldToApprove } from '../../../components/mudavym';
import { PageHead } from '../../../components/mudavym/PageHead';
import { FoldRow } from '../../../components/settings/HouseList';
import { useArrive } from '../../../lib/mudavym/pageMotion';
import { useMudavymDesign } from '../../../lib/mudavym/useMudavymDesign';
import { EM, countWord, roleLabel } from './pf-format';
import { Btn, Card, Field, Note, Register, StatusLine } from './pf-ui';
import { IdentityRegister } from './IdentityRegister';
import { SecurityRegister } from './SecurityRegister';
import { ConnectionsRegister } from './ConnectionsRegister';
import { McpRegister } from './McpRegister';
import { PaymentRegister } from './PaymentRegister';
import { HouseRegister } from './HouseRegister';
import { ConsentRegister } from './ConsentRegister';
import { useProfileNextData, type ProfileNextData } from './useProfileNextData';

export interface ProfileNextProps {
  /** Force the Warm Charcoal ground regardless of app theme (ADR 0042). */
  ground?: 'charcoal';
}

/** How this person gets in, or that nothing could be read about it. */
function standingLine(data: ProfileNextData): string | null {
  if (data.credentialCount !== null) {
    const n = data.credentialCount;
    return n === 1 ? 'One way to sign in' : `${countWord(n).replace(/^./, (c) => c.toUpperCase())} ways to sign in`;
  }
  return data.meState === 'error' ? 'Your account record could not be read' : null;
}

export default function ProfileNext({ ground }: ProfileNextProps) {
  const data = useProfileNextData();
  const connectionsOn = useMudavymDesign('connections');
  const navigate = useNavigate();
  const { hash } = useLocation();
  const arrive = useArrive<HTMLDivElement>();

  const [leaveArmed, setLeaveArmed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [exitMsg, setExitMsg] = useState<{ tone: 'error' | 'done'; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState('');

  const activeBranch = data.memberships.find((r) => r.id === data.activeRestaurantId);
  const oneWayIn = data.credentialCount === 1 && hash !== '#pf-passkeys' && hash !== '#pf-security';

  const leave = async () => {
    if (!leaveArmed) {
      setLeaveArmed(true);
      window.setTimeout(() => setLeaveArmed(false), 4000);
      return;
    }
    setLeaveArmed(false);
    setLeaving(true);
    setExitMsg(null);
    try {
      await data.leaveRestaurant();
      setExitMsg({ tone: 'done', text: 'You have left this restaurant. Re-entry needs a new invitation.' });
    } catch (e) {
      setExitMsg({ tone: 'error', text: `You were not removed — ${String((e as Error).message)}` });
    } finally {
      setLeaving(false);
    }
  };

  const destroy = () => {
    setExitMsg(null);
    void data
      .deleteAccount()
      .catch((e: unknown) =>
        setExitMsg({
          tone: 'error',
          text: `The account was NOT deleted — ${String((e as Error).message)}`,
        }),
      );
  };

  return (
    <div className="mudavym hl-page" data-ground={ground}>
      <div className="hl-page__in">
        <IntegrationReturnNotice />
        <PageHead
          title={data.user?.name || 'Your account'}
          status={[roleLabel(data.role), activeBranch?.name ?? EM, standingLine(data)].filter(Boolean).join(' · ')}
          action={
            <Btn
              onClick={() => { setSigningOut(true); void data.signOut(); }}
              disabled={signingOut}
              busy={signingOut}
              aria-label={signingOut ? undefined : 'Sign out of this browser'}
            >
              {signingOut ? 'Signing out…' : 'Sign out'}
            </Btn>
          }
        />
        <div ref={arrive}>
          {oneWayIn && (
            <div className="hl-next">
              <p className="hl-next__say">
                <strong>Add a second way to sign in</strong>
                <span>Lose the one you have and you are locked out.</span>
              </p>
              <button type="button" className="hl-btn"
                onClick={() => navigate(data.hasPassword ? '#pf-passkeys' : '#pf-security', { replace: true })}>
                {data.hasPassword ? 'Add a passkey' : 'Set a password'}
              </button>
            </div>
          )}

          <IdentityRegister data={data} />
          <SecurityRegister data={data} />
          <ConnectionsRegister data={data} />

          {/* With the connections page on, what the restaurant attached lives there; what
              may act as this person stays here (ADR 0114). */}
          {connectionsOn ? (
            <ConsentRegister data={data} />
          ) : (
            <>
              <McpRegister data={data} />
              <PaymentRegister data={data} />
              <HouseRegister data={data} />
            </>
          )}

          <Register title="Leaving">
            <Card
              title="Leave this restaurant"
              value={activeBranch?.name}
              tone="quiet"
              lead={`Removes you from ${activeBranch?.name ?? 'the active restaurant'}. Your account survives; access does not, until someone invites you back.`}
            >
              <Btn onClick={() => void leave()} disabled={!data.activeRestaurantId} busy={leaving} landed={exitMsg?.tone === 'done'}
                busyLabel="Leaving…" doneLabel="You have left">
                {leaveArmed ? 'Click again to leave' : 'Leave restaurant'}
              </Btn>
            </Card>
            <Card
              title="Delete account"
              value="Cannot be undone"
              tone="quiet"
              lead="Permanently deletes your Mudavym account. The server refuses while you are the sole owner of any restaurant — that check runs before anything is destroyed, so hand ownership over first if it stops you."
            >
              <Field id="pf-confirm-delete" label="Type DELETE to arm the seal" value={confirmDelete}
                onChange={setConfirmDelete} placeholder="DELETE" autoComplete="off" />
              <div className="pf-hold">
                <HoldToApprove
                  onApprove={destroy}
                  disabled={confirmDelete !== 'DELETE'}
                  label="Hold to delete this account"
                  approvedLabel="Sent to the server"
                />
              </div>
              {confirmDelete !== 'DELETE' && <Note>The hold does nothing until DELETE is typed above.</Note>}
            </Card>
            {exitMsg && <StatusLine tone={exitMsg.tone}>{exitMsg.text}</StatusLine>}
          </Register>

          {connectionsOn && (
            <Register title="The restaurant’s, not yours">
              <FoldRow label="Payment, servers and the restaurant record" value="Kept elsewhere" tone="quiet">
                <ConnectionsMoved isManagerOrOwner={data.isManagerOrOwner} />
              </FoldRow>
            </Register>
          )}
        </div>
        <footer className="hl-foot">
          <Link to="/settings">Restaurant settings</Link>
          <Link to="/help">Help</Link>
        </footer>
      </div>
    </div>
  );
}

function ConnectionsMoved({ isManagerOrOwner }: { isManagerOrOwner: boolean }) {
  return isManagerOrOwner ? (
    <>
      <p className="pf-note">They belong to the house, and outlive whoever attached them.</p>
      <div className="pf-acts">
        <a className="hl-btn" href="/connections#payment">Connections</a>
        <a className="hl-btn" href="/settings?tab=locations">Settings</a>
      </div>
    </>
  ) : (
    <p className="pf-note">
      They belong to the house. They are on Connections, which is open to managers and owners only: the gateway refuses
      those reads for every other role.
    </p>
  );
}
