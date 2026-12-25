/**
 * /receiving: what is arriving, and the button that starts counting it in.
 *
 * Everyone lands on the same list. Owners and managers also get what needs a
 * decision and the credit claims, each a tab with its count; staff never
 * request either, and see no prices (ADR 0149 row 44). `?view=` names the tab
 * and `?order=` (from `/deliveries/:id`) opens the decision list on that order.
 *
 * The role comes from useAuth. One it does not recognise gets the staff view:
 * showing less is the safe way to be wrong.
 */

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DayLine } from '@/components/mudavym/DayLine';
import { PageHead } from '@/components/mudavym/PageHead';
import { SlidingPill } from '@/components/mudavym/SlidingPill';
import { Why } from '@/components/mudavym/Why';
import { useAuth } from '@/contexts/AuthContext';
import { RcArrivalAsks } from './RcArrivalAsks';
import { RcCreditDrafts } from './RcCreditDrafts';
import { RcManagerQueue, RcUncounted } from './RcManagerQueue';
import { RcOutboxRail, outboxNeedsAPerson } from './RcOutboxRail';
import { RcOwnerLedger } from './RcOwnerLedger';
import { RcStaffLane } from './RcStaffLane';
import { EM, fmtIntFloor } from './rc-format';
import { useArrivalAsks } from './useArrivalAsks';
import { useSettled } from './useSettled';
import {
  SERVER_WINDOWS,
  useCreditDrafts,
  useDoorOutbox,
  useManagerQueue,
  useOwnerRecovery,
  useStaffDeliveries,
  type StaffLaneData,
} from './useReceivingNextData';
import './receiving-next.css';

type Rendering = 'staff' | 'manager' | 'owner';
/** How long the parts low on the page wait for the ones above them. */
const LOW_CAP = 2500;

type View = 'arriving' | 'decide' | 'credits';

function renderingForRole(role: string): Rendering {
  if (role === 'owner') return 'owner';
  if (role === 'manager' || role === 'admin') return 'manager';
  return 'staff';
}

/** Dev builds only: the fixture signs in as an owner. Changes nothing about the session. */
function RolePreview({ value, onChange }: { value: Rendering; onChange: (r: Rendering) => void }) {
  return (
    <label className="rcv-dev">
      Dev preview
      <select value={value} onChange={(e) => onChange(e.target.value as Rendering)}>
        <option value="staff">Staff</option>
        <option value="manager">Manager</option>
        <option value="owner">Owner</option>
      </select>
    </label>
  );
}

function arrivingSentence(d: StaffLaneData, late: number): string {
  if (d.isError) return 'The deliveries could not be read';
  if (!d.hasData) return 'Reading the deliveries…';
  const n = d.totalOutForDelivery ?? d.deliveries.length;
  if (n === 0) return late > 0 ? `${late} late` : 'Nothing to receive';
  const floor = d.totalOutForDelivery === null ? '≥' : '';
  return `${floor}${n} not here yet${late > 0 ? ` · ${late} late` : ''}`;
}

/** Asked for at once, shown once the drafts above it have landed. */
function OwnerRecovery({ show, onSettled }: { show: boolean; onSettled: () => void }) {
  const recovery = useOwnerRecovery();
  const read = useSettled(!recovery.isLoading, LOW_CAP);
  useEffect(() => {
    if (read) onSettled();
  }, [read, onSettled]);
  return show ? <RcOwnerLedger data={recovery} /> : null;
}

/** The desk's half: mounted for owners and managers only, so staff never ask for it. */
function Desk({ owner, foot }: { owner: boolean; foot: React.ReactNode }) {
  const deliveries = useStaffDeliveries();
  const queue = useManagerQueue();
  const drafts = useCreditDrafts();
  const asks = useArrivalAsks(true);
  const [params, setParams] = useSearchParams();
  const order = params.get('order');
  const asked = params.get('view');
  const view: View = asked === 'arriving' || asked === 'decide' || asked === 'credits' ? asked : order ? 'decide' : 'arriving';

  // Each part waits for the one above it, so nothing that has been read is pushed down.
  const trucksRead = deliveries.hasData || deliveries.isError;
  const waited = useSettled(trucksRead && !queue.isLoading);
  const trucks = waited && trucksRead;
  const late = useSettled(trucks && !queue.isLoading && !asks.isLoading, LOW_CAP);
  const decided = useSettled(!queue.isLoading, LOW_CAP);
  const claims = useSettled(drafts.hasData || drafts.isError, LOW_CAP);
  const [paid, setPaid] = useState(false);
  const tail = view === 'arriving' ? late : view === 'decide' ? decided : claims && (paid || !owner);
  // The uncounted note sits above the trucks when it was read by the time they
  // showed (a failed read waits for them). One that comes later goes under them:
  // a list never moves away from a thumb.
  const noteFirst = useRef(true);
  const placed = useRef(false);
  if (trucks && !placed.current) {
    placed.current = true;
    noteFirst.current = !queue.isLoading;
  }

  // On its own tab the failure is a note with a retry, right under the title;
  // the title's own line stays blank, so the page does not jump as the read fails.
  const failedHere = deliveries.isError && view === 'arriving';
  const count = (n: number, known: boolean, failed: boolean, atFloor: boolean) =>
    failed ? EM : known ? fmtIntFloor(n, atFloor) : undefined;

  // An uncounted delivery needs a person too, and one can also be a queue row.
  const toDecide = new Set([...queue.items, ...(queue.unverified ?? [])].map((i) => i.orderId)).size;
  const toDecideAtFloor = queue.itemsAtFloor || queue.unverifiedAtFloor || queue.unverified === null;

  return (
    <>
      <PageHead title="Receiving" status={failedHere ? '\u00a0' : arrivingSentence(deliveries, asks.data?.asks.length ?? 0)}>
        <SlidingPill<View>
          role="tablist"
          ariaLabel="Receiving"
          value={view}
          onChange={(v) =>
            setParams(
              (p) => {
                const next = new URLSearchParams(p);
                next.set('view', v);
                return next;
              },
              { replace: true },
            )
          }
          options={[
            { value: 'arriving', label: 'Arriving' },
            {
              value: 'decide',
              label: 'To decide',
              count: count(toDecide, queue.hasData, queue.isError, toDecideAtFloor),
            },
            {
              value: 'credits',
              label: 'Credits',
              count: count(
                drafts.drafts.length,
                drafts.hasData,
                drafts.isError,
                drafts.drafts.length >= SERVER_WINDOWS.CREDITS_LIST,
              ),
            },
          ]}
        />
      </PageHead>
      <Around tail={tail} foot={foot}>
        {view === 'arriving' && (
          <>
            {waited && (trucks || !queue.isError) && noteFirst.current && <RcUncounted data={queue} alone />}
            <RcStaffLane data={deliveries} canOrder wait={!trucks} />
            {!noteFirst.current && <RcUncounted data={queue} alone />}
            {late && <RcArrivalAsks enabled />}
          </>
        )}
        {view === 'decide' && <RcManagerQueue data={queue} highlightOrderId={order} />}
        {view === 'credits' && (
          <>
            <RcCreditDrafts data={drafts} />
            {owner && <OwnerRecovery show={claims} onSettled={() => setPaid(true)} />}
          </>
        )}
      </Around>
    </>
  );
}

function Door({ foot }: { foot: React.ReactNode }) {
  const deliveries = useStaffDeliveries();
  const [params] = useSearchParams();
  const order = params.get('order');
  const read = useSettled(deliveries.hasData || deliveries.isError, LOW_CAP);
  return (
    <>
      <PageHead title="Receiving" status={arrivingSentence(deliveries, 0)} />
      <Around tail={read} foot={foot}>
        {/* Staff have no decision list to open the order in, so say where it lives. */}
        {order && (
          <p role="status" data-testid="highlight-elsewhere-note" className="rcv-note">
            Order {order} is waiting in the decision queue. Ask a manager or owner to open it.
          </p>
        )}
        <div>
          <RcStaffLane data={deliveries} />
          {read && (
            <Why label="Where are the prices?">
              Left out on purpose. Counting happens at the door; matching it to the invoice happens at the desk.
            </Why>
          )}
        </div>
      </Around>
    </>
  );
}

/** What this phone holds comes first when only a person can fix it, and last otherwise. */
function Around({ tail, foot, children }: { tail: boolean; foot: React.ReactNode; children: React.ReactNode }) {
  const outbox = useDoorOutbox();
  const first = outboxNeedsAPerson(outbox);
  return (
    <div className="rcv__stack">
      {first && <RcOutboxRail data={outbox} brief />}
      {children}
      {tail && (
        <>
          <RcOutboxRail data={outbox} rest={first} />
          <DayLine />
          {foot}
        </>
      )}
    </div>
  );
}

export default function ReceivingNext() {
  const { user } = useAuth();
  const [preview, setPreview] = useState<Rendering | null>(null);
  const rendering = preview ?? renderingForRole((user?.role ?? '').toLowerCase());

  const foot = import.meta.env.DEV ? <RolePreview value={rendering} onChange={setPreview} /> : null;
  return (
    <div className="rcv mudavym">
      <div className="rcv__page">
        {rendering === 'staff' ? <Door foot={foot} /> : <Desk owner={rendering === 'owner'} foot={foot} />}
      </div>
    </div>
  );
}
