/**
 * What is arriving, for every role: one card per delivery, pressable
 * anywhere, into the door count.
 *
 * - No prices, for anyone: line cost is not floor-staff information, and this
 *   list is read out loud next to a driver.
 * - A failed read is never drawn as an empty list. A receiver who reads
 *   "nothing is coming" walks away from the door.
 */

import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Collapse } from '@/components/mudavym/Collapse';
import { useArrive } from '@/lib/mudavym/pageMotion';
import { EM, GE, fmtDate, fmtInt, fmtUnits } from './rc-format';
import type { DeliveryVM, StaffLaneData } from './useReceivingNextData';

/** Shown before "Show more": what a phone holds. */
const FIRST = 5;

/**
 * In BOTTLES when the server computed them, because that is what is checked at
 * the door. `quantity` is in the order's own unit and is never multiplied here
 * (ADR 0054): with no bottle total it is printed in the unit it was ordered in.
 */
function countSentence(d: DeliveryVM): string {
  if (d.bottlesTotal !== null) return `${fmtInt(d.bottlesTotal)} bottles expected`;
  if (d.orderedQty !== null) return `${fmtUnits(d.orderedQty, d.unitType)} ordered · bottles ${EM}`;
  return `${EM} bottles`;
}

function Truck({ d, next }: { d: DeliveryVM; next: boolean }) {
  const navigate = useNavigate();
  const name = d.vendor ?? d.line ?? 'Delivery';
  return (
    <div className={`rcv-truck${next ? ' rcv-truck--next' : ''}`}>
      <div>
        <div className="rcv-strong">{name}</div>
        {d.vendor && d.line ? <div>{d.line}</div> : null}
        {d.vendor === null && (
          <div>Vendor not named on this order{d.providerRef ? ` · vendor ref ${d.providerRef}` : ''}</div>
        )}
        <div className="rcv__cap rcv-truck__facts">
          <span>{countSentence(d)}</span>
          <span>{d.po ?? EM}</span>
          <span>ordered {fmtDate(d.requestedAt)}</span>
        </div>
      </div>
      {/* Its ::after covers the card, so a wet thumb can land anywhere on it. */}
      <button
        type="button"
        data-ux-key="receiving-next:staff-door"
        className="rcv-truck__go"
        aria-label={`Receive ${name}${d.po ? `, ${d.po}` : ''}`}
        onClick={() => navigate(`/receiving/${d.id}/door`)}
      >
        Receive
      </button>
    </div>
  );
}

export function RcStaffLane({ data, canOrder = false }: { data: StaffLaneData; canOrder?: boolean }) {
  const { deliveries, totalOutForDelivery, listTruncated, hasData, isError, isFetching, failure, refetch } = data;
  const [all, setAll] = useState(false);
  const arrive = useArrive<HTMLDivElement>(hasData && deliveries.length > 0);

  const ordered = [...deliveries.filter((d) => d.onTruck), ...deliveries.filter((d) => !d.onTruck)];
  const first = ordered.slice(0, FIRST);
  const rest = ordered.slice(FIRST);
  const groups = (rows: DeliveryVM[]) =>
    [
      { title: 'On the truck', rows: rows.filter((d) => d.onTruck) },
      { title: 'Confirmed, not sent yet', rows: rows.filter((d) => !d.onTruck) },
    ].filter((g) => g.rows.length > 0);
  // The rows past the fold go on under the heading they already have.
  const goesOn = first[first.length - 1]?.onTruck;

  return (
    <section aria-label="Deliveries on the way">
      {!hasData && !isError && (
        <div className="rcv-trucks" role="status" aria-busy="true" aria-label="Reading the deliveries">
          <div className="rcv-ghost" />
          <div className="rcv-ghost" />
          <div className="rcv-ghost" />
        </div>
      )}

      {isError && (
        <div role="alert" className="rcv-note rcv-note--warn">
          <strong>
            {failure?.forbidden
              ? 'This account is not permitted to see today’s deliveries.'
              : "Could not load today's deliveries."}
          </strong>
          <p>
            {failure?.forbidden
              ? 'There may still be a truck outside. Write the delivery down on paper and ask a manager to open your access.'
              : 'That does not mean there are none: there may well be a truck outside. Write it down on paper, and tell a manager if this stays.'}
          </p>
          {failure && (
            <p className="rcv__cap">
              {failure.status === null ? 'no status' : `HTTP ${failure.status}`} · {failure.message}
            </p>
          )}
          {!failure?.forbidden && (
            <div className="rcv-acts">
              <button
                type="button"
                className="rcv-btn"
                data-ux-key="receiving-next:staff-retry"
                onClick={refetch}
                disabled={isFetching}
              >
                {isFetching ? 'Trying…' : 'Try again'}
              </button>
            </div>
          )}
        </div>
      )}

      {hasData && !isError && deliveries.length === 0 && (
        <div className="rcv-empty">
          <h2>Nothing is out for delivery right now</h2>
          <p>A confirmed order shows up here, ready to count in.</p>
          {canOrder && (
            <Link to="/orders" className="rcv-btn rcv-btn--seal">
              Place an order
            </Link>
          )}
        </div>
      )}

      {deliveries.length > 0 && (
        <>
          <div ref={arrive}>
            {groups(first).map((g) => (
              <div key={g.title} className="rcv-group">
                <h2>{g.title}</h2>
                <div className="rcv-trucks">
                  {g.rows.map((d) => (
                    <Truck key={d.id} d={d} next={d === first[0]} />
                  ))}
                </div>
              </div>
            ))}
          </div>
          {rest.length > 0 && (
            <>
              <Collapse open={all}>
                {groups(rest).map((g) => (
                  <div key={g.title} style={{ paddingTop: g.rows[0].onTruck === goesOn ? 8 : 32 }}>
                    {g.rows[0].onTruck !== goesOn && <h2 style={{ marginBottom: 12 }}>{g.title}</h2>}
                    <div className="rcv-trucks">
                      {g.rows.map((d) => (
                        <Truck key={d.id} d={d} next={false} />
                      ))}
                    </div>
                  </div>
                ))}
              </Collapse>
              <button type="button" className="rcv-btn rcv__foot" aria-expanded={all} onClick={() => setAll((v) => !v)}>
                {all ? 'Show fewer' : `Show ${rest.length} more`}
              </button>
            </>
          )}
          {/* `deliveries.length` is a page length (25 a status); `total` is the
              gateway's exact count. Only without it does the page say ≥. */}
          <p className="rcv__cap rcv__foot">
            {totalOutForDelivery !== null
              ? `${totalOutForDelivery} out for delivery`
              : `${GE}${deliveries.length} out for delivery`}
            {listTruncated && totalOutForDelivery !== null ? ` · newest ${deliveries.length} listed` : ''}
          </p>
        </>
      )}
    </section>
  );
}

export default RcStaffLane;
