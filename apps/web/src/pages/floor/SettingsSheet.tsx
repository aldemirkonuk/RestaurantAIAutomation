/**
 * The floor's settings, owners and managers:
 *
 * - Warn and late minutes (the house's own thresholds, floor-core's
 *   `freshnessOf` reads them). The gateway holds the bounds; the form checks
 *   the same ones first so the answer is immediate.
 * - Till names (pick 9's POS links): a link the till proposed is confirmed
 *   to a member, re-pointed, or unlinked. Nothing is linked by a guess.
 */

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Sheet } from '../../components/mudavym/Sheet';
import { getErrorMessage } from '../../services/api/client';
import { floorManager, type PosLink } from '../../services/api/floor';
import { EM, nameOr } from './floor-format';
import { floorKeys, useHouseId, type Member } from './useFloorData';

export function thresholdProblem(warn: number, late: number): string | null {
  if (!Number.isInteger(warn) || warn < 1 || warn > 120) return 'Due soon is a whole number of minutes, 1 to 120.';
  if (!Number.isInteger(late) || late < 2 || late > 240) return 'Overdue is a whole number of minutes, 2 to 240.';
  if (late <= warn) return 'Overdue must come after Due soon.';
  return null;
}

function LinkRow({ link, members, onChanged }: { link: PosLink; members: Member[]; onChanged: () => void }) {
  const [userId, setUserId] = useState(link.user_id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, said: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      toast(said);
      onChanged();
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const who = link.user_id ? nameOr(members.find((m) => m.userId === link.user_id)?.name) : null;
  const state = link.state === 'confirmed' ? `Linked to ${who ?? 'a member'}` : link.state === 'unlinked' ? 'Unlinked' : who ? `Proposed: ${who}` : 'Not linked';
  return (
    <li className="fl-item fl-item--static">
      <span className="fl-item__top">
        <span className="fl-item__name">{link.till_server_name ?? link.till_server_id ?? EM}</span>
        <span className="fl-quiet">{state}</span>
      </span>
      {link.proposed_reason && link.state === 'proposed' ? <span className="fl-quiet">{link.proposed_reason}</span> : null}
      <span className="fl-row">
        <select className="fl-select" aria-label={`Member for ${link.till_server_name ?? 'this till name'}`} value={userId} onChange={(e) => setUserId(e.target.value)} style={{ flex: '1 1 140px' }}>
          <option value="">Choose a member…</option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.name}
            </option>
          ))}
        </select>
        <button type="button" className="fl-ctl fl-ctl--sm" disabled={busy || !userId} onClick={() => run(() => floorManager.confirmLink(link.id, userId), 'Till name linked')}>
          Confirm
        </button>
        {link.state !== 'unlinked' && (
          <button type="button" className="fl-ctl fl-ctl--sm fl-ctl--quiet" disabled={busy} onClick={() => run(() => floorManager.unlink(link.id), 'Till name unlinked')}>
            Unlink
          </button>
        )}
      </span>
      {error && <span className="fl-alarm">{error}</span>}
    </li>
  );
}

export function SettingsSheet({ members, onClose, onChanged }: { members: Member[]; onClose: () => void; onChanged: () => void }) {
  const rid = useHouseId();
  const settings = useQuery({ queryKey: floorKeys.settings(rid), queryFn: () => floorManager.settings(), enabled: rid !== null });
  const links = useQuery({ queryKey: floorKeys.links(rid), queryFn: () => floorManager.posLinks(), enabled: rid !== null });
  const [warn, setWarn] = useState('');
  const [late, setLate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (settings.data) {
      setWarn(String(settings.data.warnAfterMin));
      setLate(String(settings.data.lateAfterMin));
    }
  }, [settings.data]);

  const w = Number(warn);
  const l = Number(late);
  const problem = warn === '' || late === '' ? null : thresholdProblem(w, l);
  const dirty = settings.data != null && (w !== settings.data.warnAfterMin || l !== settings.data.lateAfterMin);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await floorManager.saveSettings(w, l);
      toast('Visit minutes saved');
      await settings.refetch();
      onChanged();
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} label="Floor settings" eyebrow="The floor" title="Settings" bodyClassName="fl-in" dirty={dirty}>
      <section style={{ display: 'grid', gap: 8 }}>
        <p className="fl-panel__title" style={{ margin: 0 }}>
          Visit minutes
        </p>
        {settings.isLoading ? (
          <p className="fl-quiet">Reading…</p>
        ) : settings.error ? (
          <p className="fl-alarm">Settings could not be read: {getErrorMessage(settings.error)}</p>
        ) : (
          <>
            <div className="fl-row">
              <label className="fl-field">
                <span>Due soon after (min)</span>
                <input className="fl-input fl-input--num" inputMode="numeric" value={warn} onChange={(e) => setWarn(e.target.value.replace(/\D/g, ''))} />
              </label>
              <label className="fl-field">
                <span>Overdue after (min)</span>
                <input className="fl-input fl-input--num" inputMode="numeric" value={late} onChange={(e) => setLate(e.target.value.replace(/\D/g, ''))} />
              </label>
            </div>
            {problem && <p className="fl-alarm">{problem}</p>}
            <div className="fl-row">
              <button type="button" className="fl-ctl fl-ctl--seal" disabled={busy || !dirty || problem !== null || warn === '' || late === ''} onClick={save}>
                Save
              </button>
            </div>
            {settings.data && !settings.data.zoneSet && (
              <p className="fl-note">The house has no time zone, so it has no service day yet. Set it in Settings › Time zone.</p>
            )}
          </>
        )}
        {error && <p className="fl-alarm">{error}</p>}
      </section>

      <section style={{ display: 'grid', gap: 8 }}>
        <p className="fl-panel__title" style={{ margin: 0 }}>
          Till names
        </p>
        <p className="fl-quiet">The names the till uses for staff. A name is linked to a member only when someone confirms it here.</p>
        {links.isLoading ? (
          <p className="fl-quiet">Reading…</p>
        ) : links.error ? (
          <p className="fl-alarm">Till names could not be read: {getErrorMessage(links.error)}</p>
        ) : (links.data?.length ?? 0) === 0 ? (
          <p className="fl-quiet">The till has not named anyone yet.</p>
        ) : (
          <ul className="fl-list">
            {links.data!.map((link) => (
              <LinkRow key={link.id} link={link} members={members} onChanged={() => links.refetch()} />
            ))}
          </ul>
        )}
      </section>
    </Sheet>
  );
}
