import { Figure } from '@/components/mudavym/Figure';
import { SkeletonRows } from '@/components/mudavym/Skeletons';
import { useMemo, useState } from 'react';
import type { AreasReadout } from '../../../services/api/areas';
import type { Shift, TeamMember } from '../../../services/api/team';
import { useArrive } from '@/lib/mudavym/pageMotion';
import { EM, resolveName } from './tm-format';
import type { OnNow } from './on-now';

/** Who is on shift this minute, by area where the house uses areas, by role where it does not. */
export function OnNowCard({
  now,
  failed,
  members,
  membersFailed,
  areas,
}: {
  /** `null` until this week answers. */
  now: OnNow | null;
  failed: boolean;
  members: TeamMember[] | null;
  membersFailed: boolean;
  areas: AreasReadout | null;
}) {
  const [open, setOpen] = useState(false);
  const byId = useMemo(() => new Map((members ?? []).map((m) => [m.id, m])), [members]);
  const nameOf = (s: Shift) => {
    const m = byId.get(s.member_id ?? '');
    return m ? resolveName(m).text : membersFailed ? `${EM} name unreadable` : 'No longer on the roster';
  };
  const groups = useMemo(() => {
    const kindOf = new Map((areas?.inUse ? areas.memberships : []).map((m) => [m.memberId, m.kind] as const).reverse());
    const areaName = new Map((areas?.areas ?? []).map((a) => [a.kind, a.name] as const));
    const out = new Map<string, Shift[]>();
    for (const s of now?.on ?? []) {
      const kind = kindOf.get(s.member_id ?? '');
      const key = (kind && areaName.get(kind)) || s.role || 'No role written';
      out.set(key, [...(out.get(key) ?? []), s]);
    }
    return [...out].sort((a, b) => b[1].length - a[1].length);
  }, [now, areas]);
  const rows = useArrive<HTMLDivElement>(now !== null);

  return (
    <section className="tm-card2" aria-label="On now">
      <div className="tm-card2__head">
        <h2>On now</h2>
        <output className="tm-num">
          <Figure value={now === null ? null : now.on.length} />
        </output>
      </div>
      {now === null && failed ? (
        <p className="tm-quiet" role="alert">
          This week could not be read, so who is on is unknown.
        </p>
      ) : now === null ? (
        <SkeletonRows rows={3} rowHeight={48} />
      ) : (
        <>
          <div ref={rows} className="tm-groups">
            {groups.map(([label, list]) => (
              <div key={label} className="tm-group">
                <h3>{label}</h3>
                <output>{list.length}</output>
                {open ? (
                  <ul className="tm-people">
                    {list.map((s) => (
                      <li key={s.id}>
                        <span>{nameOf(s)}</span>
                        <time>until {s.end_time.slice(0, 5)}</time>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="tm-names">{list.map((s) => nameOf(s).split(' ')[0]).join(', ')}</p>
                )}
              </div>
            ))}
          </div>
          {now.out.length > 0 && (
            <p className="tm-note tm-out">
              Called out: <b>{now.out.map(nameOf).join(', ')}</b>
            </p>
          )}
          <p className="tm-quiet">
            {now.next
              ? `Next in at ${now.next.at}, ${now.next.count} ${now.next.count === 1 ? 'person' : 'people'}`
              : now.on.length === 0
                ? 'Nobody is on the schedule for the rest of today.'
                : 'No one else starts today.'}
          </p>
          {now.on.length > 0 && (
            <button type="button" className="tm-ctl tm-ctl--quiet" style={{ marginTop: 12 }} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              {open ? 'Show less' : 'Full names and end times'}
            </button>
          )}
        </>
      )}
    </section>
  );
}
