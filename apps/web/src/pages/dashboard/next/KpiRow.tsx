/**
 * Today in figures: one row each, the name on the left and the figure on the
 * right, every row opening the page it counts.
 *
 * Labels are honest about what the gateway actually returns: the money
 * figures are procurement SPEND (paid to vendors), never "revenue" — the
 * endpoint misnomer is documented in services/api/dashboard.ts. Unknown is an
 * em dash. What waits on somebody is counted on the list beside this one, not
 * twice.
 */

import { Link } from 'react-router-dom';
import type { DashboardStats } from '@/services/api/types';
import { Figure } from '@/components/mudavym';
import { formatNumber } from '@/lib/utils';
import { moneyIn, unsignedNote, type HouseMoney } from './useHouseMoney';
import type { TodaySales } from './SalesCalendar';

interface KpiTileProps {
  label: string;
  value: number | null;
  format?: (n: number) => string;
  sub?: string;
  /** Keep the sub's line while loading, so the row does not grow when it lands. */
  waitsForSub?: boolean;
  to?: string;
  loading?: boolean;
}

function KpiTile({ label, value, format, sub, waitsForSub, to, loading }: KpiTileProps) {
  const body = (
    <div className="dn-line">
      <span className="min-w-0">
        <span className="dn-line__name">{label}</span>
        {/* DASH-W26 (P5): the sub wraps instead of being cut mid-word. */}
        {loading ? (
          waitsForSub && <span className="dn-line__sub">Reading…</span>
        ) : (
          sub && <span className="dn-line__sub">{sub}</span>
        )}
      </span>
      {loading ? (
        <span className="dn-skel h-5 w-12" aria-hidden />
      ) : (
        <span className="dn-line__num text-[18px] font-semibold">
          <Figure value={value} format={format} />
        </span>
      )}
    </div>
  );
  return to ? (
    <Link to={to} className="dn-fig">
      {body}
    </Link>
  ) : (
    body
  );
}

export interface KpiRowProps {
  /** undefined = loading · null = unknown · value = real */
  stats: DashboardStats | null | undefined;
  /**
   * DASH-W22 (founder, 2026-10-01, "A: hide amounts for staff"): false for a
   * role that sees counts, not money. The two spend rows become today's
   * deliveries and this month's bottles in; the gateway withholds the spend
   * for that role too, so this is the page agreeing with it, not the guard.
   */
  seesAmounts?: boolean;
  /** Undefined while it is read; null where the role sees no sales or no register is connected. */
  todaySales?: TodaySales | null;
  /** The house's money; without it amounts carry no sign. */
  money?: HouseMoney;
}

const UNSIGNED = moneyIn(null);

const count = (n: number) => formatNumber(Math.round(n));

export function KpiRow({ stats, seesAmounts = true, todaySales, money = UNSIGNED }: KpiRowProps) {
  const loading = stats === undefined;
  const unsigned = unsignedNote(money.read);
  const s = stats ?? null;

  const wines = s ? s.totalWines : null;
  const bottles = s ? s.totalBottles : null;
  // B4 verify: the bottle figure sums drinks kept in bottles only. A gateway
  // that says how many goods are in other units gets them named under it,
  // never added in (2,000 g of flour is not 2,000 bottles).
  const otherUnits = s && typeof s.itemsInOtherUnits === 'number' ? s.itemsInOtherUnits : 0;
  const inBottles = s && typeof s.itemsInBottles === 'number' ? s.itemsInBottles : null;
  const cellarSub =
    wines == null
      ? undefined
      : otherUnits > 0
        ? `across ${formatNumber(inBottles ?? wines - otherUnits)} in bottles; ${formatNumber(otherUnits)} kept in other units not added in`
        : `across ${formatNumber(wines)} ${wines === 1 ? 'item' : 'items'}`;
  // Deployed gateways predating the honest rename still send the spend
  // figures as `todaySales`/`monthSales` (same numbers, old misnomer — see
  // the DashboardStats doc comment in services/api/types.ts). Read both.
  const legacy = (s ?? {}) as { todaySales?: number; monthSales?: number };
  const spend = (now: unknown, was: unknown): number | null =>
    typeof now === 'number' ? now : typeof was === 'number' ? was : null;
  const monthSpend = s ? spend(s.monthProcurementSpend, legacy.monthSales) : null;
  const todaySpend = s ? spend(s.todayProcurementSpend, legacy.todaySales) : null;
  // Counts the gateway adds beside the spend (DASH-W22); a gateway older than
  // that sends neither, and an absent count is unknown, never zero.
  const counts = (s ?? {}) as { todayDeliveries?: number; monthBottlesIn?: number };
  const todayDeliveries = typeof counts.todayDeliveries === 'number' ? counts.todayDeliveries : null;
  const monthBottlesIn = typeof counts.monthBottlesIn === 'number' ? counts.monthBottlesIn : null;

  // DASH-W37: "items", never "wines" — the house holds every drink (ADR 0115,
  // ADR 0186), and the founder chose the word that still holds when food lands.
  return (
    <div className="dn-list" data-tour="dashboard-kpis">
      {todaySales === undefined && <KpiTile label={seesAmounts ? 'Net sales · today' : '\u00a0'} value={null} waitsForSub loading />}
      {todaySales && (
        <div className="dn-line" data-testid="dn-today-sales">
          <span className="min-w-0">
            <span className="dn-line__name">Net sales · today</span>
            {todaySales.amount === null && !todaySales.words ? (
              <span className="dn-line__sub">Couldn’t be read just now</span>
            ) : (
              todaySales.note && <span className="dn-line__sub">{todaySales.note}</span>
            )}
          </span>
          <span className="dn-line__num text-[18px] font-semibold">
            {todaySales.words ?? <Figure value={todaySales.amount} format={money.full} />}
          </span>
        </div>
      )}
      {seesAmounts ? (
        <>
          <KpiTile
            label="Paid to vendors · today"
            value={todaySpend}
            format={money.short}
            to="/orders?station=delivered"
            loading={loading || money.read === 'reading'}
          />
          <KpiTile
            label="Paid to vendors · month"
            value={monthSpend}
            format={money.short}
            to="/reports"
            loading={loading || money.read === 'reading'}
          />
        </>
      ) : (
        <>
          <KpiTile
            label="Deliveries · today"
            value={todayDeliveries}
            format={count}
            to="/orders?station=delivered"
            loading={loading}
          />
          <KpiTile label="Bottles in · month" value={monthBottlesIn} format={count} loading={loading} />
        </>
      )}
      <KpiTile label="In the cellar" value={bottles} format={count} sub={cellarSub} waitsForSub to="/inventory" loading={loading} />
      {seesAmounts && unsigned && (
        <p className="dn-note pt-2" data-testid="dn-money-unsigned">
          {unsigned}{' '}
          <Link to="/settings?tab=currency" className="text-inkm-1 underline underline-offset-2">
            Open the currency setting
          </Link>
        </p>
      )}
    </div>
  );
}

export default KpiRow;
