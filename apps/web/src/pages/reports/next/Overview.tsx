/**
 * The page a manager lands on: how the house is doing, against what, and what
 * changed (ADR 0443). One drawing leads; every other cutting on the reader's
 * sheet is one row with its first figure, and opens full screen from there.
 * The arranged sheet itself is one press away (`?view=sheet`).
 *
 * Nothing is worked out here: every figure is the register's own, read through
 * the same `spec.view` the sheet and the full-screen view draw from.
 */
import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Maximize2 } from 'lucide-react';
import { SkeletonChart } from '@/components/mudavym';
import { Collapse } from '@/components/mudavym/Collapse';
import { SlidingPill } from '@/components/mudavym/SlidingPill';
import { Why } from '@/components/mudavym/Why';
import { useArrive } from '@/lib/mudavym/pageMotion';
import { Drawing, TILL_WINDOWS, TillGrainPicker, TillWeekdayPicker } from './Cutting';
import { Act, readAgain } from './rp-act';
import { CATALOGUE, graphOrDefault } from './rp-catalogue';
import type { ComboPick } from './rp-combo';
import { DrawKey } from './rp-draw';
import { EM, failureLine } from './rp-format';
import { grainOf, type Grain } from './rp-grain';
import { AGAINST, compareOffered, readingAge, withheldSentences, yearOffered, type ReadingRows, type TillWindow } from './rp-registers-trade';
import type { AnalysisId, GraphType } from './rp-sheet';
import { compareMode, readsRegister, type Compare, type ViewCtx } from './rp-spec';
import { cannotDraw } from './rp-strip';
import type { AnalysisView, Fig } from './rp-view';
import { weekdaysOffered } from './rp-weekdays';
import { workingLines } from './rp-working-words';
import type { Register } from './useReportsNextData';

/** How many of the engine's sentences are read before "All". */
const TOP = 3;

/** The figure a row leads with, where it is not the register's first. */
const ROW_FIGURE: Partial<Record<AnalysisId, string>> = {
  goals: 'On pace',
  ledger: 'Kept, of sales',
  restock: 'Below their reorder point',
  seats: 'Busiest by takings',
};

export interface TillControls {
  days: number;
  onDays: (d: number) => void;
  onWarm: (d: number) => void;
  compare: Compare;
  /** Absent for a role whose till is kept back: there is nothing to lay beside. */
  onCompare?: (c: Compare) => void;
  grain?: Grain;
  onGrain: (g: Grain) => void;
  weekdays: number[] | null;
  onWeekdays: (picked: number[]) => void;
}

export interface OverviewProps {
  cuttings: ReadonlyArray<{ id: AnalysisId; graph: GraphType; combo?: Partial<ComboPick> }>;
  registers: Partial<Record<AnalysisId, Register<unknown>>>;
  ctxFor: (id: AnalysisId) => ViewCtx;
  /** What the till draws now, a stand-in included (`drawnRegister`). */
  tillRead: { data: unknown; ctx: ViewCtx; standIn: boolean };
  till: TillControls;
  reading: Register<unknown>;
  salesKept: boolean;
  onOpen: (id: AnalysisId) => void;
  /** The written-up reports, folded at the foot. */
  exports: ReactNode;
}

type RowState =
  | { kind: 'reading' }
  | { kind: 'failed' | 'kept'; words: string }
  | { kind: 'silent'; say: ReactNode }
  | { kind: 'figure'; fig: Fig | null; part?: boolean };

/** What a cutting has to say in one row. Silence and failure are never the same word. */
export function rowState(id: AnalysisId, register: Register<unknown> | undefined, ctx: ViewCtx): RowState {
  const spec = CATALOGUE[id];
  if (register?.failure) {
    return register.failure.forbidden ? { kind: 'kept', words: 'Not shown to your role' } : { kind: 'failed', words: 'Could not read' };
  }
  if (!register || register.data === undefined) return { kind: 'reading' };
  let view: AnalysisView;
  try {
    view = spec.view(register.data, ctx);
  } catch {
    return { kind: 'failed', words: 'Could not read' };
  }
  if (view.withheld) return { kind: 'kept', words: 'For owners and managers' };
  const { glance } = view;
  if (glance === 'unread') return { kind: 'failed', words: 'Could not read' };
  if (typeof glance === 'object') return { kind: 'figure', fig: glance };
  // Every figure a dash is a register with nothing in it yet, not a row of answers; with a read missing, it is a failure.
  const dashes = view.figures.length > 0 && view.figures.every((f) => f.value === EM);
  if (dashes && view.partUnread) return { kind: 'failed', words: 'Could not read' };
  if (view.say || glance === 'quiet' || dashes)
    return { kind: 'silent', say: view.say ?? view.undrawn ?? view.figures.find((f) => f.note)?.note ?? 'Nothing recorded yet.' };
  const wanted = ROW_FIGURE[id];
  const first = view.figures.find((f) => f.label === wanted) ?? view.figures[0];
  const fig = (first?.value === EM ? view.figures.find((f) => f.value !== EM) : first) ?? null;
  // "2 of 5": how many are on pace means nothing without how many there are.
  const of = id === 'goals' && fig?.label === wanted ? view.figures.find((f) => f.label === 'Goals running')?.value : undefined;
  return { kind: 'figure', fig: fig && of && of !== EM && fig.value !== EM ? { ...fig, value: `${fig.value} of ${of}` } : fig, part: view.partUnread };
}

/** The lead is the till; without one this reader may see, the first drawing on their sheet. */
export function leadOf(cuttings: OverviewProps['cuttings'], salesKept: boolean): AnalysisId | null {
  const can = cuttings.filter((c) => readsRegister(CATALOGUE[c.id]) && c.id !== 'reading' && c.id !== 'goals');
  return (salesKept ? undefined : can.find((c) => c.id === 'till')?.id) ?? can.find((c) => c.id !== 'till')?.id ?? null;
}

function OpenButton({ id, onOpen, label, children }: { id: AnalysisId; onOpen: (id: AnalysisId) => void; label?: string; children: ReactNode }) {
  return (
    <button type="button" className="rp-ov-icon rp-focus" data-rp-open={id} aria-label={label} title={label} aria-keyshortcuts="v" onClick={() => onOpen(id)}>
      {children}
    </button>
  );
}

function Fold({ label, note, children, id }: { label: string; note?: string; children: ReactNode; id?: string }) {
  const [open, setOpen] = useState(false);
  const body = useId();
  return (
    <section className="rp-ov-fold" id={id}>
      <button type="button" className="rp-ov-row rp-focus" aria-expanded={open} aria-controls={body} onClick={() => setOpen((v) => !v)}>
        <span className="rp-ov-row__name">{label}</span>
        {note && <span className="rp-ov-row__note">{note}</span>}
        <span className="rp-ov-chev" data-open={open} aria-hidden="true" />
      </button>
      <div id={body}>
        <Collapse open={open}>
          <div className="rp-ov-fold__body">{children}</div>
        </Collapse>
      </div>
    </section>
  );
}

/** Compare, grain and weekdays: the ways to read the till that a first glance does not need. */
function TillFilters({ till, words }: { till: TillControls; words: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const mode = compareMode(till.compare);
  const options = [
    { value: 'off', label: 'Nothing' },
    ...(compareOffered(till.days) ? [{ value: 'prior', label: `${till.days} days before` }] : []),
    ...(yearOffered(till.days) ? [{ value: 'year', label: 'Last year' }] : []),
  ];
  const grains = grainOf(till.grain, till.days);
  return (
    <>
      <button type="button" className="rp-btn rp-focus" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        {words}
      </button>
      <div id={id} className="rp-ov-filters">
        <Collapse open={open}>
          <div className="rp-ov-filters__in">
            {till.onCompare && options.length > 1 && (
              <div>
                <p>Compare with</p>
                <SlidingPill
                  className="rp-pill"
                  ariaLabel="Compare with"
                  options={options}
                  value={mode ?? 'off'}
                  onChange={(v: string) => till.onCompare?.(v === 'off' ? false : (v as Compare))}
                />
              </div>
            )}
            {till.onCompare && options.length === 1 && <p>A year has no year before it to read against.</p>}
            {till.days >= 30 && (
              <div>
                <p>Bars by</p>
                <TillGrainPicker days={till.days} grain={till.grain} onGrain={till.onGrain} />
              </div>
            )}
            {weekdaysOffered(till.days, grains) && (
              <div>
                <p>Only these days</p>
                <TillWeekdayPicker weekdays={till.weekdays} onWeekdays={till.onWeekdays} />
              </div>
            )}
          </div>
        </Collapse>
      </div>
    </>
  );
}

const DELTA = /^([+-−])?(.+)$/;

/** The lead while its register is read: the answer, the drawing and the figures, each at its own height. */
export function LeadHold() {
  return (
    <div className="rp-ov-hold" role="status" aria-label="Reading the register">
      <div className="rp-ov-hold__answer">
        <span className="rp-skel" />
      </div>
      <div className="rp-ov-draw">
        <SkeletonChart bars={14} />
      </div>
      <div className="rp-ov-figs">
        {[0, 1, 2].map((i) => (
          <span key={i} className="rp-skel" />
        ))}
      </div>
    </div>
  );
}

function Lead({ id, graph, combo, register, data, ctx, standIn, till, onOpen }: {
  id: AnalysisId;
  graph: GraphType;
  combo?: Partial<ComboPick>;
  register: Register<unknown> | undefined;
  data: unknown;
  ctx: ViewCtx;
  standIn: boolean;
  till?: TillControls;
  onOpen: (id: AnalysisId) => void;
}) {
  const spec = CATALOGUE[id];
  const warm = (at: EventTarget) => {
    const d = Number((at as Element).closest?.('[data-value]')?.getAttribute('data-value'));
    if (d) till?.onWarm(d);
  };
  const never = id === 'till' && data !== undefined && (data as TillWindow).posConnected === false && !(data as TillWindow).salesWithheld;
  const view = data === undefined || register?.failure ? null : spec.view(data, ctx);

  if (never)
    return (
      <section className="rp-ov-lead rp-ov-start" aria-label="Start here">
        <h2>Connect your till to see how the house is doing</h2>
        <p>Takings, busy hours, tables and servers all fill in from it.</p>
        <Link to="/settings?tab=pos" className="rp-btn rp-focus" data-strong="true">
          Connect a till
        </Link>
        <Why label="What is missing">
          <p>No POS check has ever landed for this restaurant. That is an absent feed, not a day of no sales, so nothing is drawn.</p>
        </Why>
      </section>
    );

  const mode = compareMode(ctx.compare);
  const against = view?.figures.find((f) => f.label === AGAINST[mode ?? 'prior']);
  const [first, ...rest] = view?.figures ?? [];
  const prior = rest.find((f) => /^(Prior|Same) \d+ days/.test(f.label));
  const delta = against && against.value !== EM ? DELTA.exec(against.value) : null;
  const more = rest.filter((f) => f !== against && (delta || f !== prior));
  const beside = mode === 'year' ? 'on the same days last year' : `on the ${ctx.days} days before`;
  const drawn = view && !view.say ? graphOrDefault(id, graph) : graph;
  const shown = view && !view.say && cannotDraw(view, drawn) ? 'table' : drawn;
  const notes = view ? view.notes.filter(Boolean) : [];
  const basis = view ? workingLines(view.basis) : [];

  return (
    <section className="rp-ov-lead" aria-label={spec.title} data-rp-cut aria-busy={standIn || undefined}>
      <div className="rp-ov-lead__head">
        <h2>{first && !view?.say ? `${first.label}, ${spec.window(ctx).replace(/^the /, '').replace(' of POS checks', '')}` : spec.title}</h2>
        <OpenButton id={id} onOpen={onOpen} label={`Show ${spec.title} full screen`}>
          <Maximize2 size={16} strokeWidth={1.6} aria-hidden />
        </OpenButton>
      </div>

      {register?.failure ? (
        <div className="rp-ov-hold" role="status" data-failed>
          <p>{failureLine(spec.register, register.failure)}</p>
          {!register.failure.forbidden && (
            <Act className="rp-btn rp-focus" run={() => readAgain(register.refetch)} done="Read">
              Read it again
            </Act>
          )}
        </div>
      ) : !view ? (
        <LeadHold />
      ) : (
        <>
          {!view.say && first && (
            <p className="rp-ov-answer">
              <strong key={first.value} title={first.value === EM ? first.note : undefined}>
                {first.value}
              </strong>
              {against && (
                <span key={`${against.value}${beside}`}>
                  {delta ? (
                    <>
                      <b>{delta[1] ? `${delta[1] === '+' ? 'Up' : 'Down'} ${delta[2]}` : `${delta[2]} change`}</b> {beside}
                    </>
                  ) : (
                    prior && prior.value !== EM ? `against ${prior.value} ${beside.replace(/^on/, 'in')}` : 'Nothing to compare with yet'
                  )}
                </span>
              )}
            </p>
          )}
          {view.glance === 'unread' && register && (
            <Act className="rp-btn rp-focus rp-ov-again" run={() => readAgain(register.refetch)} done="Read">
              Read it again
            </Act>
          )}
          <div className="rp-ov-draw rp-standin" data-stale={standIn ? '' : undefined}>
            <DrawKey.Provider value={`lead:${id}:${shown}`}>
              <Drawing view={view} graph={shown} windowLine={spec.window(ctx)} combo={{ pick: combo }} />
            </DrawKey.Provider>
          </div>
          {!view.say && more.length > 0 && (
            <dl className="rp-ov-figs">
              {more.slice(0, 3).map((f) => (
                <div key={f.label}>
                  <dt>{f.label}</dt>
                  <dd title={f.value === EM ? f.note : undefined}>{f.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </>
      )}

      {till && (
        <div className="rp-ov-tools">
          <div
            className="rp-ov-tools__window"
            onPointerOver={(e) => warm(e.target)}
            onFocus={(e) => warm(e.target)}
            onTouchStart={(e) => warm(e.target)}
          >
            <SlidingPill
              className="rp-pill"
              ariaLabel="Till window"
              options={TILL_WINDOWS.map((d) => ({ value: String(d), label: d === 365 ? 'Year' : `${d} days` }))}
              value={String(till.days)}
              onChange={(v) => till.onDays(Number(v))}
            />
          </div>
          <TillFilters till={till} words="Compare and filter" />
        </div>
      )}

      {!view && !register?.failure && <div className="rp-ov-lead__foot" aria-hidden="true" />}
      {(notes.length > 0 || basis.length > 0) && (
        <Why label={notes.length > 0 ? `About these figures, ${notes.length} ${notes.length === 1 ? 'note' : 'notes'}` : 'About these figures'}>
          {against && against.value === EM && against.note && <p>{against.note}.</p>}
          {notes.map((n, i) => (
            <p key={`n${i}`}>{n}</p>
          ))}
          {basis.map((l, i) => (
            <p key={`b${i}`}>{l}</p>
          ))}
        </Why>
      )}
    </section>
  );
}

function Changed({ reading, onOpen }: { reading: Register<unknown>; onOpen: (id: AnalysisId) => void }) {
  const rows = reading.data as ReadingRows | undefined;
  if (!reading.failure && rows && rows.length === 0 && !(rows.withheldForRole ?? 0)) return null;
  const age = rows?.[0] ? readingAge([rows[0]]) : null;
  return (
    <section className="rp-ov-sec" data-rp-cut>
      <h2>What changed</h2>
      {reading.failure ? (
        <div className="rp-ov-hold" role="status">
          <p>{failureLine('insight register', reading.failure)}</p>
          {!reading.failure.forbidden && (
            <Act className="rp-btn rp-focus" run={() => readAgain(reading.refetch)} done="Read">
              Read it again
            </Act>
          )}
        </div>
      ) : !rows ? (
        <div className="rp-ov-said" role="status" aria-label="Reading the registers" data-wait>
          {[92, 78, 85].map((w) => (
            <span key={w} className="rp-skel" style={{ height: 14, width: `${w}%` }} />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="rp-ov-quiet">{withheldSentences(rows.withheldForRole ?? 0)}</p>
      ) : (
        <>
          {/* The engine's own sentences, verbatim: this page never words one. */}
          <ul className="rp-ov-said">
            {rows.slice(0, TOP).map((r) => (
              <li key={r.ruleKey}>{r.sentence}</li>
            ))}
          </ul>
          <div className="rp-ov-more">
            <button type="button" className="rp-btn rp-focus" data-rp-open="reading" onClick={() => onOpen('reading')}>
              {rows.length > TOP ? `All ${rows.length}` : 'Open'}
            </button>
            <Why label="Where these come from">
              <p data-testid="rp-opening-age">
                {age ? `Written by the engine ${age}` : 'Written by the engine'} from your own rows. The figures on this page are read live.
              </p>
            </Why>
          </div>
        </>
      )}
    </section>
  );
}

export default function Overview({ cuttings, registers, ctxFor, tillRead, till, reading, salesKept, onOpen, exports }: OverviewProps) {
  const lead = leadOf(cuttings, salesKept);
  const leadCut = cuttings.find((c) => c.id === lead);
  // The reading is "What changed" above; with nothing to say it waits with the other quiet ones.
  const said = reading.data as ReadingRows | undefined;
  const readingQuiet = !reading.failure && said !== undefined && said.length === 0 && !(said.withheldForRole ?? 0);
  const rest = cuttings.filter((c) => c.id !== lead && (c.id !== 'reading' || readingQuiet) && readsRegister(CATALOGUE[c.id]));
  const states = rest.map((c) => ({ id: c.id, state: rowState(c.id, registers[c.id], ctxFor(c.id)) }));
  // Rows are not moved about while registers are still landing: the quiet ones fold once all have answered.
  const settled = states.every((s) => s.state.kind !== 'reading');
  const quiet = settled ? states.filter((s) => s.state.kind === 'silent') : [];
  const rows = states.filter((s) => !quiet.includes(s));
  const box = useArrive<HTMLDivElement>();

  return (
    <div className="rp-ov" ref={box}>
      <div className="rp-ov-top">
        {leadCut && lead && (
          <Lead
            id={lead}
            graph={leadCut.graph}
            combo={leadCut.combo}
            register={registers[lead]}
            data={lead === 'till' ? tillRead.data : registers[lead]?.data}
            ctx={lead === 'till' ? tillRead.ctx : ctxFor(lead)}
            standIn={lead === 'till' && tillRead.standIn}
            till={lead === 'till' ? till : undefined}
            onOpen={onOpen}
          />
        )}
        <Changed reading={reading} onOpen={onOpen} />
      </div>

      <section className="rp-ov-sec">
        <h2>More reports</h2>
        <div className="rp-ov-list">
          {rows.length > 0 && <ul className="rp-ov-rows">
            {rows.map(({ id, state }) => (
              <li key={id} data-rp-cut data-state={state.kind}>
                <button type="button" className="rp-ov-row rp-focus" data-rp-open={id} data-state={state.kind} aria-keyshortcuts="v" onClick={() => onOpen(id)}>
                  <span className="rp-ov-row__name">{CATALOGUE[id].title}</span>
                  <span className="rp-ov-row__note">
                    {state.kind === 'figure' ? `${state.fig?.label ?? ''}${state.part ? '. Part could not be read' : ''}` : state.kind === 'reading' ? 'Reading' : state.kind === 'silent' ? 'Nothing yet' : state.words}
                  </span>
                  <span className="rp-ov-row__fig">
                    {state.kind === 'figure' ? (state.fig?.value ?? '') : state.kind === 'reading' ? <span className="rp-skel" style={{ height: 14, width: 64 }} /> : null}
                  </span>
                  <span className="rp-ov-chev" data-side="true" aria-hidden="true" />
                </button>
                {(state.kind === 'failed' || (state.kind === 'figure' && state.part)) && (
                  <Act
                    className="rp-btn rp-focus"
                    aria-label={`Read ${CATALOGUE[id].title} again`}
                    run={() => readAgain(() => registers[id]?.refetch())}
                    done="Read"
                  >
                    Read again
                  </Act>
                )}
              </li>
            ))}
          </ul>}
        {quiet.length > 0 && (
          <Fold label="Waiting for data" note={quiet.length === 1 ? '1 report' : `${quiet.length} reports`}>
            <ul className="rp-ov-wait">
              {quiet.map(({ id, state }) => (
                <li key={id}>
                  <h3>{CATALOGUE[id].title}</h3>
                  <div>{state.kind === 'silent' ? state.say : null}</div>
                </li>
              ))}
            </ul>
          </Fold>
        )}
        <Fold id="rp-exports" label="Written reports" note="CSV and print">
          {exports}
        </Fold>
        </div>
      </section>
    </div>
  );
}
