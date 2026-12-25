/**
 * Team — who can reach this restaurant, and what each of them may change.
 *
 * The roster, the invite book and every write here are genuinely live. What the
 * redesign adds is the third line under each row, and the second pass made two
 * of those lines true where the first pass had guessed:
 *
 *   member  `created_at` from `user_restaurant_access` — the date access was
 *           GRANTED. It was on the wire all along (`members.service.ts:68-70`)
 *           and the row type dropped it. It is shown under the word "granted",
 *           never "changed": that table has `created_at` and `valid_from` and no
 *           update column (baseline_from_production.sql:5810-5822), so a later
 *           role change moves nothing, and the row says so beneath.
 *   invite  `created_at` — the date it was ISSUED. Also always on the wire
 *           (`members.service.ts:101-107`), also dropped by the row type, which
 *           is how the page came to print "an invite records its expiry, not
 *           when it was issued" over data it had been handed (audit BLOCKER 4).
 *
 * AND ONE THING THE ROSTER CANNOT TELL YOU
 * ----------------------------------------
 * `getMembers` swallows a failed read into an empty array
 * (`members.service.ts:75-80`), so "nobody works here" and "the roster could not
 * be read" arrive at this page identically. That is the
 * absence-reported-as-health shape, one layer below anything this page can fix,
 * so an empty roster says both possibilities out loud rather than picking the
 * flattering one. A concrete suspect is named in the page note §9.9.
 */

import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { InviteTeamDialog } from '@/components/team/InviteTeamDialog';
import { useDataTermsSignInBusy } from '@/hooks/queries/useDataTerms';
import { INVITE_PARAM } from '@/lib/opensInviteSheet';
import { TeamLaborSettings } from '@/components/team/TeamLaborSettings';
import { TeamGoalsSettings } from '@/components/team/TeamGoalsSettings';
import { FoldRow, NoMatch, SearchField, matches } from '@/components/settings/HouseList';
import { About, ConfirmAction, Disclosure, Micro, Note, Register, Row, SaveFailure, fieldStyle } from './SectionKit';
import { EM, PROVENANCE_UNKNOWN, fmtExpiry } from './st-format';
import type { SettingsNextData } from './useSettingsNextData';

const ROLE_MEANS: Record<string, string> = {
  owner: 'may change every setting on this page, including roles and chains.',
  manager: 'may invite, order and receive; may not change roles or chains.',
  staff: 'may not open restaurant settings at all — only their own profile.',
};

export function TeamSection({ data }: { data: SettingsNextData }) {
  const { team, role, canManage, restaurantId, writer, setMemberRole, removeMember, revokeInvite, userId } = data;
  // `?invite=1` (the first-menu page's "Invite your people") opens the sheet on arrival.
  // The sheet's open state lives in that param, both ways: the button sets it and
  // closing drops it (replace, no history entry). The layout's theme ask reads the
  // same param (`opensInviteSheet`) and waits until the sheet has closed (r109).
  const [searchParams, setSearchParams] = useSearchParams();
  const inviting = canManage && searchParams.get(INVITE_PARAM) === '1';
  const setInviting = (on: boolean) =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (on) next.set(INVITE_PARAM, '1');
      else next.delete(INVITE_PARAM);
      return next;
    }, { replace: true });
  // ADR 0112, one topmost overlay: the sign-in data-terms sheet cannot be
  // dismissed, so the invite intent waits under it and the sheet opens once the
  // terms are no longer busy (DD-r108-13). The terms are never skipped.
  const termsBusy = useDataTermsSignInBusy();
  const [query, setQuery] = useState('');
  const [labourOpen, setLabourOpen] = useState(false);
  const inviteAnchor = useRef<HTMLButtonElement>(null);

  if (!restaurantId) {
    return <Note role="status">No branch is selected. Choose one from the header and the roster will load for it.</Note>;
  }

  return (
    <>

      {canManage && (
        <div className="st-acts">
          <button ref={inviteAnchor} type="button" onClick={() => setInviting(true)} className="hl-btn" data-tone="main">
            Invite someone
          </button>
        </div>
      )}

      <Register remote={team} name="the team roster" rows={13} rowHeight={56}>
        {(reg) => (
          <>
            {reg.members.length > 8 ? <SearchField value={query} onChange={setQuery} label="Find a person" /> : null}
            {reg.members.length === 0 && (
              <Note role="status">
                The roster came back empty. That is either a branch with nobody on it <em>or</em> a read that failed:
                the endpoint logs a failed read and returns an empty list, so the two arrive here identically and this
                page cannot tell them apart. You are signed in, so at least your own access exists.
              </Note>
            )}
            <div className="hl-panel st-panel">
            {reg.members.filter((m) => matches(query, m.users?.name, m.users?.email, m.role)).map((m) => {
              const name = m.users?.name?.trim() || m.users?.email || 'Team member';
              const isSelf = m.user_id === userId;
              return (
                <FoldRow key={m.user_id} label={`${name}${isSelf ? ' (you)' : ''}`} value={m.role.charAt(0).toUpperCase() + m.role.slice(1)}>
                <Row
                  label={isSelf ? 'Your access' : 'Their access'}
                  say={
                    <>
                      {m.users?.email ?? <span>{EM} no email on the record</span>}
                    </>
                  }
                  consequence={ROLE_MEANS[m.role] ?? `role “${m.role}” — this page holds no description of it.`}
                  provenance={{
                    kept: 'restaurant',
                    verb: 'granted',
                    when: m.created_at ?? null,
                    whenUnknown: 'this access row carries no granted date',
                  }}
                  control={
                    <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      {role === 'owner' ? (
                        <select
                          aria-label={`Role for ${name}`}
                          value={m.role}
                          disabled={writer.busy === `role:${m.user_id}`}
                          onChange={(e) => void setMemberRole(m.user_id, e.target.value)}
                          className="st-focus"
                          style={fieldStyle}
                        >
                          <option value="owner">Owner</option>
                          <option value="manager">Manager</option>
                          <option value="staff">Staff</option>
                        </select>
                      ) : (
                        <Micro>{m.role}</Micro>
                      )}
                      {(isSelf || role === 'owner') && (
                        <ConfirmAction
                          label={isSelf ? 'Leave' : 'Remove'}
                          confirmLabel={isSelf ? 'Yes, leave' : 'Yes, remove'}
                          busy={writer.busy === `remove:${m.user_id}`}
                          consequence={isSelf
                            ? 'You lose access to this branch and need a new invite to come back.'
                            : 'They lose access to this branch immediately.'}
                          onConfirm={() => removeMember(m.user_id)}
                        />
                      )}
                    </span>
                  }
                />
                </FoldRow>
              );
            })}
            </div>
            {reg.members.length > 0 && reg.members.every((m) => !matches(query, m.users?.name, m.users?.email, m.role))
              ? <NoMatch query={query} what="person" onClear={() => setQuery('')} /> : null}
            {reg.members.length > 0 && (
              <About label="About the dates">
                <p>
                  “Granted” is when the access row was written, not when the role last changed —{' '}
                  {PROVENANCE_UNKNOWN.memberChange}. A role change <em>is</em> filed, with who made it and the role before
                  and after, under What changed here.
                </p>
              </About>
            )}

            <Micro tone="seal">Pending invites{reg.invites ? ` · ${reg.invites.length}` : ''}</Micro>
            {reg.invitesDenied && (
              <Note role="status">
                The invite book was not opened for your role. That is a refusal, not an empty book — there may be invites
                outstanding that you cannot see.
              </Note>
            )}
            {reg.invites?.length === 0 && <Note role="status">No invite is outstanding.</Note>}
            {reg.invites?.map((inv) => (
              <Row
                key={inv.id}
                label={inv.code}
                say={`Joins as ${inv.role} · ${fmtExpiry(inv.expires_at)}`}
                provenance={{
                  kept: 'restaurant',
                  verb: 'issued',
                  when: inv.created_at ?? null,
                  whenUnknown: 'this invite carries no issued date',
                }}
                control={
                  <ConfirmAction
                    label="Revoke"
                    confirmLabel="Yes, revoke"
                    busy={writer.busy === `invite:${inv.code}`}
                    consequence="The link stops working for anyone holding it."
                    onConfirm={() => revokeInvite(inv.code)}
                  />
                }
              />
            ))}

            <About label="What each role may do">
              <p>Your role here is <strong>{role ?? EM}</strong> — {role ? ROLE_MEANS[role] ?? 'its powers are not described here.' : 'the gateway has not said which, so nothing is claimed about what you may change.'}</p>
              {Object.entries(ROLE_MEANS).map(([r, means]) => <p key={r}><strong>{r.charAt(0).toUpperCase() + r.slice(1)}</strong> {means}</p>)}
            </About>
            <SaveFailure failed={writer.failed} what="The roster above is still the server’s." />

            {canManage && (
              <Disclosure summary="Labour & goals" open={labourOpen} onToggle={() => setLabourOpen((o) => !o)}>
                <TeamLaborSettings />
                <TeamGoalsSettings />
              </Disclosure>
            )}
          </>
        )}
      </Register>

      <InviteTeamDialog
        open={inviting && !termsBusy}
        onClose={() => { setInviting(false); team.reload(); }}
        restaurantId={restaurantId}
        anchorRef={inviteAnchor}
      />
    </>
  );
}

export default TeamSection;
