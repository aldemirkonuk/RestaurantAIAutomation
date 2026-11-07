/**
 * The board's two views of one floor (ADR 0345 E8; the checker's "pins" and
 * "list" views, ADR 0347 D6's plan units).
 *
 * - **Plan**: each placed table drawn where the builder put it, in its
 *   status colour AND its status word. A table never placed is listed under
 *   the plan, never guessed onto it (the checker's default 50,50 is gone,
 *   ADR 0347 D5).
 * - **List**: tables by section, worst first inside each.
 *
 * Both open the same table sheet. The minutes printed here are a manager's
 * (owners and managers only, ADR 0346 D2).
 */

import { Link } from 'react-router-dom';
import { STATUS_RANK } from '@wineops/floor-core';
import type { Section } from '../../services/api/floor';
import type { LiveTable } from './board-model';
import { minutesText, nameOr } from './floor-format';
import type { Placed } from './useFloorData';

function sub(t: LiveTable): string {
  if (!t.seatingId) return t.statusLabel;
  if (t.paidAt) return 'Paid';
  return `${t.statusLabel} · ${minutesText(t.sinceMin)}`;
}

export function PlanView({
  tables,
  placed,
  selected,
  onOpen,
}: {
  tables: LiveTable[];
  placed: Map<string, Placed>;
  selected: string | null;
  onOpen: (tableId: string) => void;
}) {
  const onPlan = tables.filter((t) => placed.has(t.tableId));
  const off = tables.filter((t) => !placed.has(t.tableId));
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className="fl-plan" role="group" aria-label="The floor, as drawn">
        {onPlan.map((t) => {
          const p = placed.get(t.tableId)!;
          const shape = p.shape === 'round' ? 'fl-dot--round' : p.shape === 'rect' ? 'fl-dot--rect' : 'fl-dot--plain';
          return (
            <button
              key={t.tableId}
              type="button"
              className={`fl-dot ${shape} fl-st-${t.status}`}
              style={{ left: `${p.x}%`, top: `${p.y}%` }}
              aria-pressed={selected === t.tableId}
              aria-label={`Table ${t.label}, ${sub(t)}`}
              onClick={() => onOpen(t.tableId)}
            >
              <span>
                {t.label}
                <span className="fl-dot__sub">{t.seatingId ? (t.paidAt ? 'Paid' : minutesText(t.sinceMin)) : ''}</span>
              </span>
            </button>
          );
        })}
        {onPlan.length === 0 && (
          <div className="fl-plan__empty">
            <p className="fl-note">
              No table is drawn yet. <Link to="/floor/builder">Open the builder</Link> to place the
              tables the till taught, or switch to the list.
            </p>
          </div>
        )}
      </div>
      {off.length > 0 && onPlan.length > 0 && (
        <div>
          <p className="fl-section-h">Not placed on the plan</p>
          <div className="fl-row">
            {off.map((t) => (
              <button
                key={t.tableId}
                type="button"
                className={`fl-ctl fl-ctl--sm fl-ctl--quiet fl-st-${t.status}`}
                onClick={() => onOpen(t.tableId)}
              >
                <span className={`fl-badge fl-st-${t.status}`} aria-hidden />
                {t.label} · {sub(t)}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function ListView({
  tables,
  sections,
  onOpen,
}: {
  tables: LiveTable[];
  sections: Section[];
  onOpen: (tableId: string) => void;
}) {
  const sectionName = new Map(sections.map((s) => [s.id, s.name]));
  const groups = new Map<string, LiveTable[]>();
  for (const t of tables) {
    const key = t.sectionId && sectionName.has(t.sectionId) ? t.sectionId : '';
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const order = [...sections.map((s) => s.id).filter((id) => groups.has(id)), ...(groups.has('') ? [''] : [])];
  if (tables.length === 0) {
    return <p className="fl-note">This house has no table on the floor yet.</p>;
  }
  return (
    <div>
      {order.map((key) => (
        <section key={key || 'none'} aria-label={key ? sectionName.get(key) : 'No section'}>
          <p className="fl-section-h">{key ? sectionName.get(key) : 'No section'}</p>
          <div className="fl-grid">
            {[...groups.get(key)!]
              .sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.label.localeCompare(b.label, 'en', { numeric: true }))
              .map((t) => (
                <button key={t.tableId} type="button" className={`fl-card fl-st-${t.status}`} onClick={() => onOpen(t.tableId)}>
                  <span className="fl-row" style={{ justifyContent: 'space-between' }}>
                    <span className="fl-card__label">{t.label}</span>
                    <span className={`fl-badge fl-st-${t.status}`}>{t.paidAt ? 'Paid' : t.statusLabel}</span>
                  </span>
                  <span className="fl-card__meta">
                    {t.seatingId ? `Since last visit ${minutesText(t.sinceMin)}` : 'Empty'}
                  </span>
                  <span className="fl-card__meta">
                    {t.holders.length ? t.holders.map((h) => nameOr(h.name)).join(', ') : 'Nobody holds it'}
                  </span>
                </button>
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}
