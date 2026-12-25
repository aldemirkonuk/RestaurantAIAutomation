/**
 * `/`: what needs me now, and how is today going (ADR 0044, ADR 0443).
 *
 * Two homes behind one address. Staff get StaffHome: count, receive, ask, and
 * the bottles running low. Everyone else gets the desk: the queue that waits on
 * a person first, today's figures beside it, then the month (SalesCalendar).
 * Staff reach the same desk at `/?view=day`, without money, and a link that
 * names a day or a month opens the desk for them too.
 *
 * A role the page does not know yet gets the desk without money (DASH-G5).
 *
 * The root carries the `.mudavym` scope itself, so the page stands alone in
 * tests and sandboxes. The ground does not follow the app's theme toggle.
 */

import { useCallback, useEffect, useState, useMemo, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { DayLine } from '@/components/mudavym/DayLine';
import { PageHead } from '@/components/mudavym/PageHead';
import { SlidingPill } from '@/components/mudavym/SlidingPill';
import { Why } from '@/components/mudavym/Why';
import { useArrive } from '@/lib/mudavym/pageMotion';
import { useMudavymDesign } from '@/lib/mudavym/useMudavymDesign';
import { houseZoneOf, useDashboardSpine } from './useDashboardNextData';
import { DASH, hourIn } from './format';
import KpiRow from './KpiRow';
import SalesCalendar, { type TodaySales } from './SalesCalendar';
import { useHouseMoney } from './useHouseMoney';
import WaitingOnYou from './WaitingOnYou';
import OneTapPanel from './OneTapPanel';
import StaffHome from './StaffHome';
import { ActivityPanel, LowStockPanel, WeekAhead } from './RailPanels';
import { TryAgain } from './TryAgain';
import './dashboard-next.css';

/**
 * Time-of-day voice — the Editorial opening the founder named as liked. Read
 * on the house's clock (DASH-W20), the one the figures below are kept in.
 *
 * DASH-W25 (P5): the greeting only. It used to add where the house stood in
 * its service ("before service" at 16:00–23:00), guessed from the hour alone —
 * so a house open 12:00–23:00 read "before service" mid-shift. The day line
 * states the house's real hours; the opening no longer guesses them.
 */
function greetingFor(now: Date, zone: string | null): string {
  const h = hourIn(now, zone);
  if (h >= 5 && h < 11) return 'Good morning';
  if (h >= 11 && h < 16) return 'Good afternoon';
  if (h >= 16 && h < 23) return 'Good evening';
  return 'Still up';
}

export interface DashboardNextProps {
  /**
   * State the ground out loud. Charcoal is now the `.mudavym` default in every
   * theme, so this changes nothing on its own — it is kept because a surface
   * may want to name its ground, and because `[data-ground="charcoal"]` is a
   * hook other rules hang off (see DoorNext).
   */
  ground?: 'charcoal';
}

type Tab = 'orders' | 'tasks' | 'low';

/** A read count for a tab: an em dash where it could not be read, nothing while it is on its way. A string, so a zero is not dimmed under contrast. */
const tabCount = (n: number | null | undefined) => (n === null ? DASH : n === undefined ? undefined : String(n));

/**
 * A tab's panel. The ones behind stay mounted, so a half-made decision is still
 * there on the way back; they are shut with `visibility`, not `display`, so
 * their rows keep their places and nothing flies in when one is reopened.
 */
function TabPanel({ on, label, children }: { on: boolean; label: string; children: ReactNode }) {
  return (
    <div role="tabpanel" aria-label={label} style={on ? { position: 'relative' } : { position: 'relative', height: 0, overflow: 'hidden', visibility: 'hidden' }}>
      {children}
    </div>
  );
}

export default function DashboardNext(props: DashboardNextProps) {
  const { activeRole, activeRestaurantId } = useAuth();
  const [params] = useSearchParams();
  const wantsDay = params.get('view') === 'day' || params.has('day') || params.has('month');
  // Keyed by the house: a restaurant switch happens in place, and no figure,
  // list or half-made decision of the last house may outlive it.
  return activeRole === 'staff' && !wantsDay ? (
    <StaffHome key={activeRestaurantId} />
  ) : (
    <Desk key={activeRestaurantId} {...props} />
  );
}

function Desk({ ground }: DashboardNextProps) {
  const { user, activeRestaurantId, activeRole } = useAuth();
  const spine = useDashboardSpine(activeRestaurantId);
  // DASH-W22 (founder, 2026-10-01, "A: hide amounts for staff"): staff see
  // counts, not money. The gateway is the guard — it withholds the spend for
  // that role and says so in `amounts` — so its word wins; the role only
  // covers a gateway too old to say, and the approvals queue, whose order
  // routes still carry prices.
  // DASH-G5 (founder, 2026-10-01, "Hide money, this PR"): a role the page does
  // not know yet sees no money — only a known owner or manager does — so a
  // failed role read can never open the prices to staff.
  const statsAmounts = (spine.stats as { amounts?: string } | null | undefined)?.amounts;
  const roleSeesAmounts = activeRole === 'owner' || activeRole === 'manager';
  const seesAmounts = statsAmounts !== 'withheld' && roleSeesAmounts;

  const money = useHouseMoney(activeRestaurantId);

  const now = useMemo(() => new Date(), []);
  const zone = houseZoneOf(spine.stats);
  const greeting = greetingFor(now, zone);
  const firstName = user?.name?.split(' ')[0];

  const pendingCount =
    spine.pending === undefined ? undefined : spine.pending === null ? null : spine.pending.length;
  const lowStockCount =
    spine.lowStock === undefined ? undefined : spine.lowStock === null ? null : spine.lowStock.length;

  // The opening sentence only speaks what it actually knows. DASH-W19: what
  // it could not read it names, in the house's words, and offers to read again.
  let standing: string;
  const unread: string[] = [];
  if (pendingCount === undefined || lowStockCount === undefined) {
    standing = 'Reading today…';
  } else if (pendingCount === null && lowStockCount === null) {
    standing = 'The house’s figures couldn’t be reached just now.';
    if (spine.stats === null) unread.push('the totals');
  } else {
    const parts: string[] = [];
    if (pendingCount != null && pendingCount > 0)
      parts.push(`${pendingCount} ${pendingCount === 1 ? 'order' : 'orders'} to approve`);
    if (lowStockCount != null && lowStockCount > 0)
      parts.push(`${lowStockCount} ${lowStockCount === 1 ? 'item' : 'items'} running low`);
    if (pendingCount === null) unread.push('the approvals');
    if (lowStockCount === null) unread.push('stock levels');
    if (spine.stats === null) unread.push('the totals');
    // "Nothing is waiting on you" is only true when both halves answered.
    standing =
      parts.length > 0
        ? `${parts.join(' and ')}.`
        : pendingCount === null
          ? 'No item is running low.'
          : lowStockCount === null
            ? 'No approvals are waiting.'
            : 'Nothing is waiting on you.';
    if (unread.length > 0) {
      const list = unread.length === 1 ? unread[0] : `${unread.slice(0, -1).join(', ')} and ${unread[unread.length - 1]}`;
      standing += ` ${list.charAt(0).toUpperCase()}${list.slice(1)} couldn’t be reached just now.`;
    }
  }
  const canRetry = pendingCount === null || lowStockCount === null || spine.stats === null;

  const [tasks, setTasks] = useState<number | null | undefined>(undefined);
  const [picked, setPicked] = useState<Tab | null>(null);
  // The first list with something in it, until all three have answered or a
  // person picks: a list that empties under your hand does not swap itself away.
  const first: Tab =
    pendingCount !== 0 ? 'orders' : tasks ? 'tasks' : lowStockCount ? 'low' : 'orders';
  const settled = pendingCount !== undefined && lowStockCount !== undefined && tasks !== undefined;
  useEffect(() => {
    if (settled) setPicked((p) => p ?? first);
  }, [settled, first]);
  const tab = picked ?? first;

  const [todaySales, setTodaySales] = useState<TodaySales | null | undefined>(undefined);
  const onToday = useCallback((s: TodaySales | null) => {
    // A failed read replaces the figure, but never invents the line for a house already known to have no sales to say.
    setTodaySales((was) => (s && s.amount === null && !s.words && was === null ? null : s));
  }, []);
  const shellOn = useMudavymDesign('shell');
  const arrive = useArrive<HTMLDivElement>();

  const isNew = spine.stats?.totalWines === 0 && !pendingCount && !lowStockCount;
  const action =
    isNew && roleSeesAmounts ? (
      <Link to={activeRole === 'manager' ? '/menu' : '/get-started'} className="dn-btn dn-btn--main mdv-press">
        Read your menu
      </Link>
    ) : pendingCount ? (
      <Link to="/orders?station=pending" className="dn-btn dn-btn--main mdv-press">
        {pendingCount === 1 ? 'Review the order' : `Review ${pendingCount} orders`}
      </Link>
    ) : lowStockCount ? (
      <Link to="/inventory" className="dn-btn dn-btn--main mdv-press">
        Restock {lowStockCount} {lowStockCount === 1 ? 'item' : 'items'}
      </Link>
    ) : pendingCount === undefined || lowStockCount === undefined ? (
      // The button's own place, kept while what it will say is read.
      <span className="dn-btn dn-btn--wait" aria-hidden="true" />
    ) : null;

  // `min-h-screen`, not `min-h-full`: <main> has no resolved height, so a
  // percentage minimum leaves the app shell's ground showing under the page.
  return (
    <div
      className="mudavym min-h-screen bg-paper-0 text-inkm-1"
      data-ground={ground}
      style={{ fontFamily: '"Plus Jakarta Sans", "DM Sans", system-ui, sans-serif' }}
    >
      <div className="dn-page">
        <PageHead
          title={
            <>
              {greeting}
              {firstName ? `, ${firstName}` : ''}
              <span className="text-seal">.</span>
            </>
          }
          status={
            <>
              {standing}
              {canRetry && <TryAgain onRetry={spine.refetch} />}
            </>
          }
          action={action}
          more={
            activeRole === 'staff' ? (
              <Link to="/" className="dn-btn">
                Back to your home
              </Link>
            ) : null
          }
        />

        <div ref={arrive} className="dn-grid">
          <div className="dn-card">
            <h2 className="dn-h2">Needs you</h2>
            <div className="mt-2">
              <SlidingPill<Tab>
                role="tablist"
                ariaLabel="What needs you"
                value={tab}
                onChange={setPicked}
                options={[
                  { value: 'orders', label: 'Orders', count: tabCount(pendingCount), testId: 'dn-tab-orders' },
                  { value: 'tasks', label: 'Tasks', count: tabCount(tasks), testId: 'dn-tab-tasks' },
                  { value: 'low', label: 'Running low', count: tabCount(lowStockCount), testId: 'dn-tab-low' },
                ]}
              />
            </div>
            <TabPanel on={tab === 'orders'} label="Orders">
              <WaitingOnYou
                pending={spine.pending}
                onChanged={spine.refetch}
                restaurantId={activeRestaurantId}
                seesAmounts={seesAmounts}
              />
            </TabPanel>
            <TabPanel on={tab === 'tasks'} label="Tasks">
              <OneTapPanel restaurantId={activeRestaurantId} active={tab === 'tasks'} onCount={setTasks} />
            </TabPanel>
            <TabPanel on={tab === 'low'} label="Running low">
              <LowStockPanel items={spine.lowStock} onRetry={spine.refetch} />
            </TabPanel>
          </div>

          <section className="dn-card" aria-label="Today">
            <h2 className="dn-h2">Today</h2>
            <KpiRow stats={spine.stats} seesAmounts={seesAmounts} todaySales={seesAmounts ? todaySales : activeRole ? null : undefined} money={money} />
            {shellOn && (
              <Why label="Hour by hour">
                <DayLine />
              </Why>
            )}
          </section>

          <div className="dn-wide">
            <SalesCalendar
              restaurantId={activeRestaurantId}
              zone={zone}
              seesAmounts={seesAmounts}
              money={money}
              alerts={spine.alerts}
              activity={spine.activity}
              onToday={onToday}
            />
            {/* Vendor money is money out, and net sales add up the subtotal each
                register check carries (ADR 0290). The basis of that subtotal is
                the register's, so "before tax and surcharge" is said only as far
                as it sends it so. Only where money is drawn (DASH-W22). */}
            {seesAmounts && (
              <Why label="How these figures are counted">
                <span data-testid="dn-figures-note">
                  Paid to vendors is money out, not sales. Net sales add up the subtotals register checks
                  carry, voided checks left out — before tax and surcharge when the register sends it that
                  way. A check that carries none is counted, never guessed.
                </span>
              </Why>
            )}
          </div>

          <div className="dn-wide dn-pair">
            <div>
              <h2 className="dn-h2">This week</h2>
              <WeekAhead restaurantId={activeRestaurantId} zone={zone} />
            </div>
            <div>
              <h2 className="dn-h2">Lately</h2>
              <ActivityPanel items={spine.activity} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
