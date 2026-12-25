/**
 * Register II — Security.
 *
 * WHAT THE FIELD DOES, AND WHAT WE CAN HONESTLY DO
 * ------------------------------------------------
 * Stripe, Linear and Vercel all open their security page on the same three
 * objects: the credential, the sessions, and the second factor. Two of those
 * three do not exist behind this product, and the interesting design question is
 * what to draw in their place.
 *
 * The answer this register takes is that a session row must be EVIDENCE, so it
 * builds the one row it can prove and refuses to invent the rest:
 *
 *   * "This browser" is real. Its signed-in and expiry times are the `iat`/`exp`
 *     claims of the JWT this tab is holding — values the gateway signed — and
 *     its device is this browser's own user-agent. Sign out is the live
 *     `POST /auth/logout`.
 *   * "Other devices" is `Not built`, because the gateway keeps no session
 *     register at all: logout blacklists the token presented with it
 *     (auth/services/token-blacklist.service.ts) and nothing anywhere records a
 *     device, an address or a last-seen. A competitor's page would show an empty
 *     devices table here; an empty table would say "you are signed in nowhere
 *     else", which we cannot know.
 *   * Two-factor, passkeys and API tokens are each `Not built` with the
 *     measurement behind the claim. Measured 2026-09-03 across
 *     `apps/api-gateway/src`, `apps/web/src` and `supabase/migrations`: zero
 *     matches for `2fa`, `totp`, `mfa`, `passkey`, `webauthn`, and no
 *     user-issued API token anywhere — every call this product makes is
 *     authenticated with the short-lived JWT.
 *     **[2026-09-25, ADR 0222 (Locked 2026-09-27): passkeys are built — `PasskeyRows`,
 *     over `apps/api-gateway/src/passkeys/` and `user_passkeys`
 *     (20261125100000). Two-factor and API tokens are still `Not built`, and
 *     the measurement above still holds for them.]**
 *     **[2026-09-25, ADR 0229 (Locked 2026-09-27; founder item 29): a passkey also signs
 *     you in on /login, and adding one needs a sign-in in the last ten minutes
 *     or an emailed code -- so `PasskeyRows` no longer takes `hasPassword`.]**
 *
 * No fake toggles. A switch that flips and stores nothing is the same lie as a
 * Connect button with no endpoint, and it is worse here, because the thing it
 * would claim is that the account is protected.
 */

import { useState } from 'react';
import { EM, fmtMoment } from './pf-format';
import { FoldRow } from '../../../components/settings/HouseList';
import { Btn, Card, ConnectionRow, Field, Note, Register, RetryLink, StatusLine } from './pf-ui';
import type { ProfileNextData } from './useProfileNextData';
import { SignInRows } from './ConnectionsRegister';
import { PasskeyRows } from './PasskeyRows';

/** A label/value pair inside a row's expanded working. */
function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'contents' }}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export function SecurityRegister({ data }: { data: ProfileNextData }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<{ tone: 'error' | 'done'; text: string } | null>(
    null,
  );


  const changePassword = async () => {
    if (next.length < 8) {
      setPasswordMsg({ tone: 'error', text: 'A new password needs at least eight characters.' });
      return;
    }
    if (next !== confirm) {
      setPasswordMsg({ tone: 'error', text: 'The two new passwords do not match.' });
      return;
    }
    setPasswordMsg(null);
    setSavingPassword(true);
    try {
      await data.changePassword(current, next);
      setCurrent('');
      setNext('');
      setConfirm('');
      setPasswordMsg({ tone: 'done', text: 'Password updated. Every other session on Mudavym was signed out; this one stays signed in.' });
    } catch (e) {
      // The gateway's own sentence, not axios's "status code 403": adding a
      // first password asks for a sign-in in the last ten minutes (QA round
      // 11, R11-08) and says so.
      const said = (e as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
      setPasswordMsg({
        tone: 'error',
        text: `Not changed — ${typeof said === 'string' && said ? said : String((e as Error).message)}`,
      });
    } finally {
      setSavingPassword(false);
    }
  };

  const session = data.session;
  const sessionSubtitle = session.readable
    ? `${session.device ?? EM} · signed in ${fmtMoment(session.signedInAt)}`
    : `${session.device ?? EM} · this browser is holding no readable token, so the sign-in time is unknown`;

  return (
    <Register
      title="Signing in"
      aboutLabel="About signing in"
      about={
        <>
          <p>The server refuses to remove your last way in.</p>
          <p>
            This account can seal a purchase order, so what protects it matters. Passkeys are built; a two-factor code
            is not. Only this browser is listed, because no record of other sessions is kept.
          </p>
        </>
      }
    >
      {data.meState === 'error' && (
        <StatusLine tone="error">
          The account record could not be read ({data.meError}). Phone, password state and
          linked accounts are unknown — not empty.{' '}
          <RetryLink onClick={data.refetchMe} />
        </StatusLine>
      )}
      <Card
        id="pf-security"
        title="Password"
        value={data.hasPassword === null ? EM : data.hasPassword ? 'Set' : 'Not set'}
        tone={data.hasPassword === null ? 'bad' : data.hasPassword ? 'good' : 'quiet'}
        lead={
          data.hasPassword === null
            ? 'Whether this account has a password is unknown — the record has not answered.'
            : data.hasPassword
              ? 'Change the password you sign in with.'
              : 'You signed in through a linked account. Set a password to also use email sign-in.'
        }
      >
        {data.hasPassword !== false && (
          <Field
            id="pf-current-password"
            label="Current password"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={setCurrent}
            hint={
              data.hasPassword === null ? (
                <Note>Fill this in if the account has one; the server will say if it is wrong.</Note>
              ) : undefined
            }
          />
        )}
        <Field
          id="pf-new-password"
          label="New password"
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={setNext}
        />
        <Field
          id="pf-confirm-password"
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={setConfirm}
        />
        <Btn onClick={() => void changePassword()} disabled={!next} busy={savingPassword} landed={passwordMsg?.tone === 'done'} busyLabel="Saving…" doneLabel="Saved">
          {data.hasPassword === false ? 'Set password' : 'Update password'}
        </Btn>
        {passwordMsg && <StatusLine tone={passwordMsg.tone}>{passwordMsg.text}</StatusLine>}
      </Card>

      <SignInRows data={data} />
      <PasskeyRows />
        <ConnectionRow
          title="This browser"
          value="Signed in"
          subtitle={sessionSubtitle}
          state={session.readable ? 'connected' : 'unknown'}
          detail={
            <div>
              <dl className="pf-facts">
                <Fact label="Device" value={session.device ?? EM} />
                <Fact label="Signed in" value={fmtMoment(session.signedInAt)} />
                <Fact label="Token expires" value={fmtMoment(session.expiresAt)} />
                <Fact label="Address" value={EM} />
              </dl>
              <Note>
                Read from the token this tab holds. The address is a dash because the browser cannot see the address
                the gateway saw, and no endpoint reports it back.
              </Note>
            </div>
          }
        />

        <FoldRow label="Not possible yet" value="Other devices, two-factor, API tokens" tone="quiet">
          <div className="pf-gap">
            <h3>Sign out other devices</h3>
            <Note>
              The gateway keeps no session register: signing out blacklists only the token presented with the request,
              and nothing records a device, an address or a last-seen. An empty list here would claim you are signed in
              nowhere else, which nothing in this product knows.
            </Note>
          </div>
          <div className="pf-gap">
            <h3>Two-factor authentication</h3>
            <Note>
              No second factor exists in the gateway — no secret, no enrolment, no verification step, no recovery codes
              (measured 2026-09-03 across the whole auth module). A toggle here would turn nothing on, so there is not one.
            </Note>
          </div>
          <div className="pf-gap">
            <h3>API tokens</h3>
            <Note>
              The gateway issues no personal API tokens. Every call it accepts is authenticated with the short-lived JWT
              a sign-in produces, so there is nothing here to create, list or revoke — and no token of yours can be
              outstanding somewhere without your knowing.
            </Note>
          </div>
        </FoldRow>
    </Register>
  );
}

export default SecurityRegister;
