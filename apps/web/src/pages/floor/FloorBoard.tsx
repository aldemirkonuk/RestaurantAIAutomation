/**
 * /floor — the manager board (ADR 0345 E8), owners and managers only.
 *
 * The live floor: every table in its status colour and word on the drawn
 * plan (or a list by section), the counts by status, and a rail of alerts,
 * the team's figures (sorted, never ranked: ADR 0346) and what is out
 * tonight. Each table, waiter, the shift report, sections and settings open
 * in a Sheet over the board, so the floor stays in view behind them.
 *
 * Live: the socket says a word (`seated`, `paid`, …), the board reads again
 * (E2). Between reads it ages each table's minutes itself, with floor-core's
 * own `freshnessOf` — a table turns Overdue on the minute, not on the next
 * read.
 *
 * Not here (said on the page, not hidden): merged tables — the gateway has no
 * merge read yet — and a list of open Food ups, which no route serves.
 */

import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { FreshnessStatus } from '@wineops/floor-core';
import { Wordmark } from '../../components/mudavym/Wordmark';
import { getErrorMessage } from '../../services/api/client';
import { useFloorLive } from '../../lib/floor/useFloorLive';
import { BoardRail, type RailTab } from './BoardRail';
import { ListView, PlanView } from './FloorPlan';
import { ReportSheet } from './ReportSheet';
import { SectionsSheet } from './SectionsSheet';
import { SettingsSheet } from './SettingsSheet';
import { TableSheet } from './TableSheet';
import { WaiterSheet } from './WaiterSheet';
import { buildAlerts, countByStatus, liveTables } from './board-model';
import { STATUS_ORDER, statusWord } from './floor-format';
import {
  floorKeys,
  useAssignments,
  useBoard,
  useFloorTables,
  useHouseId,
  useMembers,
  useNow,
  useOutTonight,
  usePlacements,
  useSections,
} from './useFloorData';

type Open =
  | { kind: 'table'; id: string }
  | { kind: 'waiter'; id: string }
  | { kind: 'report' }
  | { kind: 'sections' }
  | { kind: 'settings' }
  | null;

export default function FloorBoard() {
  const rid = useHouseId();
  const qc = useQueryClient();
  const now = useNow();
  const board = useBoard();
  const sections = useSections();
  const assignments = useAssignments();
  const out = useOutTonight();
  const drawn = useFloorTables();
  const placed = usePlacements(drawn.data);
  const { members } = useMembers();

  const [view, setView] = useState<'plan' | 'list'>('plan');
  const [tab, setTab] = useState<RailTab>('alerts');
  const [open, setOpen] = useState<Open>(null);
  const [foodUps, setFoodUps] = useState<Array<{ at: number; tableId: string | null }>>([]);

  useFloorLive({
    keys: [floorKeys.board(rid), floorKeys.assignments(rid), floorKeys.sections(rid), floorKeys.outTonight(rid)],
    onWord: (word, tableId) => {
      if (word === 'food_up') setFoodUps((f) => [...f.slice(-19), { at: Date.now(), tableId }]);
      if (word === 'food_ack' && tableId) setFoodUps((f) => f.filter((x) => x.tableId !== tableId));
    },
  });

  const refreshAll = useCallback(() => {
    void qc.invalidateQueries({ queryKey: floorKeys.all(rid) });
  }, [qc, rid]);

  const tables = useMemo(() => liveTables(board.data, board.dataUpdatedAt, now), [board.data, board.dataUpdatedAt, now]);
  const counts = countByStatus(tables);
  const alerts = useMemo(() => buildAlerts(tables, foodUps), [tables, foodUps]);
  const labelOf = (id: string) => tables.find((t) => t.tableId === id)?.label ?? '—';

  const openTable = open?.kind === 'table' ? tables.find((t) => t.tableId === open.id) ?? null : null;
  const openWaiter = open?.kind === 'waiter' ? board.data?.waiters.find((w) => w.userId === open.id) ?? null : null;

  return (
    <div className="fl-page mudavym">
      <main className="fl-wrap">
        <header className="fl-head">
          <div>
            <Wordmark size={12} />
            <h1 className="fl-title">Floor</h1>
            <p className="fl-sub">
              {board.data
                ? `${board.data.serviceDate ? `Service day ${board.data.serviceDate}` : 'No service day: the house has no time zone'} · due soon after ${board.data.warnAfterMin} min, overdue after ${board.data.lateAfterMin} min`
                : 'Reading the floor…'}
            </p>
          </div>
          <div className="fl-row">
            <div className="fl-seg" role="group" aria-label="View">
              <button type="button" className="fl-ctl fl-ctl--sm" aria-pressed={view === 'plan'} onClick={() => setView('plan')}>
                Plan
              </button>
              <button type="button" className="fl-ctl fl-ctl--sm" aria-pressed={view === 'list'} onClick={() => setView('list')}>
                List
              </button>
            </div>
            <button type="button" className="fl-ctl fl-ctl--sm" onClick={() => setOpen({ kind: 'report' })}>
              Shift report
            </button>
            <button type="button" className="fl-ctl fl-ctl--sm" onClick={() => setOpen({ kind: 'sections' })}>
              Sections
            </button>
            <button type="button" className="fl-ctl fl-ctl--sm" onClick={() => setOpen({ kind: 'settings' })}>
              Settings
            </button>
            <Link to="/floor/builder" className="fl-ctl fl-ctl--sm fl-ctl--quiet">
              Builder
            </Link>
          </div>
        </header>

        {board.isLoading ? (
          <p className="fl-quiet" role="status">
            Reading the floor…
          </p>
        ) : board.error ? (
          <div className="fl-panel" role="alert">
            <p className="fl-alarm">The floor could not be read: {getErrorMessage(board.error)}</p>
            <button type="button" className="fl-ctl fl-ctl--sm" onClick={() => board.refetch()}>
              Try again
            </button>
          </div>
        ) : (
          <>
            <ul className="fl-strip" aria-label="Tables by status">
              {STATUS_ORDER.map((s: FreshnessStatus) => (
                <li key={s} className={`fl-st-${s}`}>
                  <span className="fl-eyebrow">{statusWord(s)}</span>
                  <span className="fl-figure">{counts[s]}</span>
                </li>
              ))}
            </ul>
            <div className="fl-body">
              <section className="fl-panel" aria-label="Tables">
                {drawn.error && view === 'plan' ? (
                  <p className="fl-note">The plan could not be read ({getErrorMessage(drawn.error)}); the list below is the board’s own.</p>
                ) : null}
                {view === 'plan' && !drawn.error ? (
                  <PlanView tables={tables} placed={placed} selected={openTable?.tableId ?? null} onOpen={(id) => setOpen({ kind: 'table', id })} />
                ) : (
                  <ListView tables={tables} sections={sections.data ?? []} onOpen={(id) => setOpen({ kind: 'table', id })} />
                )}
                <p className="fl-quiet" style={{ marginTop: 10 }}>
                  Merged tables are not shown yet: the floor has no merge record to read.
                </p>
              </section>
              <BoardRail
                tab={tab}
                setTab={setTab}
                board={board.data}
                alerts={alerts}
                out={out.data}
                outError={out.error}
                outLoading={out.isLoading}
                onOpenTable={(id) => setOpen({ kind: 'table', id })}
                onOpenWaiter={(id) => setOpen({ kind: 'waiter', id })}
                onOutChanged={() => void qc.invalidateQueries({ queryKey: floorKeys.outTonight(rid) })}
              />
            </div>
          </>
        )}
      </main>

      {openTable && (
        <TableSheet
          table={openTable}
          sections={sections.data ?? []}
          assignments={assignments.data?.assignments ?? []}
          members={members}
          onClose={() => setOpen(null)}
          onChanged={refreshAll}
        />
      )}
      {openWaiter && (
        <WaiterSheet waiter={openWaiter} labelOf={labelOf} members={members} onClose={() => setOpen(null)} onChanged={refreshAll} />
      )}
      {open?.kind === 'report' && <ReportSheet onClose={() => setOpen(null)} />}
      {open?.kind === 'settings' && <SettingsSheet members={members} onClose={() => setOpen(null)} onChanged={refreshAll} />}
      {open?.kind === 'sections' && (
        <SectionsSheet
          sections={sections.data ?? []}
          sectionsError={sections.error}
          assignments={assignments.data?.assignments ?? []}
          tables={tables.map((t) => ({ tableId: t.tableId, label: t.label }))}
          members={members}
          onClose={() => setOpen(null)}
          onChanged={refreshAll}
        />
      )}
    </div>
  );
}
