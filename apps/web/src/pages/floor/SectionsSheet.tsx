/**
 * Sections and who holds them tonight (picks 5 and 6), owners and managers.
 *
 * - Add, rename, archive a section; choose its tables (a table sits in one
 *   section — the gateway moves it out of any other).
 * - Assign a member to a section for tonight's service day; Release ends it.
 */

import { useState } from 'react';
import { toast } from 'sonner';
import { Sheet } from '../../components/mudavym/Sheet';
import { getErrorMessage } from '../../services/api/client';
import { floorManager, type Assignment, type Section } from '../../services/api/floor';
import { nameOr } from './floor-format';
import type { Member } from './useFloorData';

interface TableRef {
  tableId: string;
  label: string;
}

function SectionCard({
  section,
  tables,
  holds,
  members,
  onChanged,
}: {
  section: Section;
  tables: TableRef[];
  holds: Assignment[];
  members: Member[];
  onChanged: () => void;
}) {
  const [name, setName] = useState(section.name);
  const [picking, setPicking] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(section.tableIds));
  const [assignTo, setAssignTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>, said: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      toast(said);
      onChanged();
      return true;
    } catch (e) {
      setError(getErrorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const labelOf = new Map(tables.map((t) => [t.tableId, t.label]));

  return (
    <li className="fl-item fl-item--static" style={{ gap: 10 }}>
      <form
        className="fl-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && name.trim() !== section.name) void run(() => floorManager.renameSection(section.id, { name: name.trim() }), 'Section renamed');
        }}
      >
        <input className="fl-input" aria-label="Section name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} style={{ flex: '1 1 140px' }} />
        <button type="submit" className="fl-ctl fl-ctl--sm" disabled={busy || !name.trim() || name.trim() === section.name}>
          Rename
        </button>
        <button type="button" className="fl-ctl fl-ctl--sm fl-ctl--quiet" disabled={busy} onClick={() => run(() => floorManager.archiveSection(section.id), `${section.name} archived`)}>
          Archive
        </button>
      </form>

      <span className="fl-quiet">
        Tables: {section.tableIds.length ? section.tableIds.map((id) => labelOf.get(id) ?? '—').join(', ') : 'none yet'}
      </span>
      {!picking ? (
        <span className="fl-row">
          <button type="button" className="fl-ctl fl-ctl--sm" onClick={() => setPicking(true)}>
            Choose tables
          </button>
        </span>
      ) : (
        <div className="fl-arrive" style={{ display: 'grid', gap: 8 }}>
          <div className="fl-tray" role="group" aria-label={`Tables in ${section.name}`}>
            {tables.map((t) => (
              <label key={t.tableId} className="fl-chip">
                <input
                  type="checkbox"
                  checked={chosen.has(t.tableId)}
                  onChange={(e) => {
                    const next = new Set(chosen);
                    if (e.target.checked) next.add(t.tableId);
                    else next.delete(t.tableId);
                    setChosen(next);
                  }}
                />
                {t.label}
              </label>
            ))}
          </div>
          <span className="fl-row">
            <button type="button" className="fl-ctl fl-ctl--sm fl-ctl--quiet" onClick={() => setPicking(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="fl-ctl fl-ctl--sm fl-ctl--seal"
              disabled={busy}
              onClick={async () => {
                if (await run(() => floorManager.setSectionTables(section.id, [...chosen]), 'Section tables saved')) setPicking(false);
              }}
            >
              Save tables
            </button>
          </span>
          <span className="fl-quiet">A table sits in one section; choosing it here moves it out of any other.</span>
        </div>
      )}

      <span className="fl-quiet">
        Tonight: {holds.length ? holds.map((h) => nameOr(members.find((m) => m.userId === h.user_id)?.name)).join(', ') : 'nobody holds it'}
      </span>
      {holds.length > 0 && (
        <span className="fl-row">
          {holds.map((h) => (
            <button key={h.id} type="button" className="fl-ctl fl-ctl--sm fl-ctl--quiet" disabled={busy} onClick={() => run(() => floorManager.release(h.id), 'Released')}>
              Release {nameOr(members.find((m) => m.userId === h.user_id)?.name)}
            </button>
          ))}
        </span>
      )}
      <span className="fl-row">
        <select className="fl-select" aria-label={`Assign ${section.name} to`} value={assignTo} onChange={(e) => setAssignTo(e.target.value)} style={{ flex: '1 1 140px' }}>
          <option value="">Choose a member…</option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="fl-ctl fl-ctl--sm"
          disabled={busy || !assignTo}
          onClick={async () => {
            if (await run(() => floorManager.assign(assignTo, { sectionId: section.id }), 'Section assigned')) setAssignTo('');
          }}
        >
          Assign
        </button>
      </span>
      {error && <span className="fl-alarm">{error}</span>}
    </li>
  );
}

export function SectionsSheet({
  sections,
  sectionsError,
  assignments,
  tables,
  members,
  onClose,
  onChanged,
}: {
  sections: Section[];
  sectionsError: unknown;
  assignments: Assignment[];
  tables: TableRef[];
  members: Member[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sorted = [...tables].sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));

  return (
    <Sheet open onClose={onClose} label="Sections" eyebrow="The floor" title="Sections" bodyClassName="fl-in">
      <form
        className="fl-row"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          setBusy(true);
          setError(null);
          try {
            await floorManager.addSection(name.trim(), sections.length);
            toast('Section added');
            setName('');
            onChanged();
          } catch (err) {
            setError(getErrorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <input className="fl-input" aria-label="New section name" placeholder="Terrace" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} style={{ flex: '1 1 160px' }} />
        <button type="submit" className="fl-ctl" disabled={busy || !name.trim()}>
          Add section
        </button>
      </form>
      {error && <p className="fl-alarm">{error}</p>}
      {sectionsError ? (
        <p className="fl-alarm">Sections could not be read: {getErrorMessage(sectionsError)}</p>
      ) : sections.length === 0 ? (
        <p className="fl-quiet">No section yet. A section is a group of tables one person holds for a night.</p>
      ) : (
        <ul className="fl-list">
          {sections.map((s) => (
            <SectionCard
              key={`${s.id}:${s.tableIds.join(',')}`}
              section={s}
              tables={sorted}
              holds={assignments.filter((a) => a.section_id === s.id)}
              members={members}
              onChanged={onChanged}
            />
          ))}
        </ul>
      )}
    </Sheet>
  );
}
