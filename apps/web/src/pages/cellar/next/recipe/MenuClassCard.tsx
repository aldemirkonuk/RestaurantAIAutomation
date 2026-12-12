/**
 * The menu-class card on /cocktails (DD-r114-52, DD-r115-37): each drink the
 * till sells, grouped Star, Plowhorse, Puzzle, Dog by the house's own 30
 * days (GET .../drinks/menu-class). Owners and managers only: the page mounts
 * it behind the same rule as cost (staff get no card), and the gateway refuses
 * staff with 403.
 *
 * Every unknown is said, never drawn: a refusal shows its sentence and no
 * group; a drink with no known margin is listed under 'Not classed' with its
 * reason. Nothing animates (a static list; ADR 0112 has nothing to reduce).
 */
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../../../contexts/AuthContext';
import { dishesApi, type MenuClass, type MenuClassName } from '../../../../services/api/recipes';
import { useHouseMoney, type SayMoney } from '../useHouseMoney';
import { useHousePercent, type SayPercent } from './useHousePercent';
import { useSayServes } from './DrinkSold';

export const MENU_CLASS_GROUPS: Array<{ cls: MenuClassName; title: string; said: string }> = [
  { cls: 'star', title: 'Stars', said: 'Sell well and earn well.' },
  { cls: 'plowhorse', title: 'Plowhorses', said: 'Sell well, earn less a serve.' },
  { cls: 'puzzle', title: 'Puzzles', said: 'Earn well a serve, sell less.' },
  { cls: 'dog', title: 'Dogs', said: 'Sell less and earn less.' },
];

export type MenuClassState = { status: 'reading' } | { status: 'unread'; reason: string } | { status: 'read'; data: Extract<MenuClass, { readable: true }> };

export function useMenuClass(enabled: boolean): MenuClassState {
  const { activeRestaurantId } = useAuth();
  const q = useQuery({
    queryKey: ['recipes', activeRestaurantId ?? null, 'drinks', 'menu-class'] as const,
    queryFn: () => dishesApi.menuClass(activeRestaurantId as string),
    enabled: enabled && !!activeRestaurantId,
    staleTime: 60_000,
    retry: false,
  });
  if (q.isError) return { status: 'unread', reason: q.error instanceof Error ? q.error.message : String(q.error) };
  if (!q.data) return { status: 'reading' };
  if (!q.data.readable) return { status: 'unread', reason: q.data.reason };
  return { status: 'read', data: q.data };
}

/** The line under the title: how popular and how earning are drawn. */
export function menuClassRule(d: Extract<MenuClass, { readable: true }>, money: SayMoney, pct: SayPercent): string {
  return `Popular at ${pct(Math.round(d.popularAt * 1000) / 10)} of serves or more (70% of an even share across ${d.drinks} till drinks); earning well at ${money(d.marginAt)} a serve or more, the margin weighted by what sold.`;
}

export function MenuClassView({ state, money, pct, serves }: { state: MenuClassState; money: SayMoney; pct: SayPercent; serves: (n: number) => string }) {
  if (state.status === 'reading') return <p className="cl-note" data-testid="menu-class-said">Reading the till’s last 30 days.</p>;
  if (state.status === 'unread') {
    return <p className="cl-note" role="status" data-testid="menu-class-said">No drink is classed: {state.reason}</p>;
  }
  const d = state.data;
  const loose = d.rows.filter((r) => r.cls === null);
  return (
    <>
      <p className="cl-note" data-testid="menu-class-rule">{menuClassRule(d, money, pct)}</p>
      {MENU_CLASS_GROUPS.map((g) => {
        const rows = d.rows.filter((r) => r.cls === g.cls);
        return (
          <div key={g.cls} data-testid={`menu-class-${g.cls}`}>
            <h4>
              {g.title} <span className="cl-note">{g.said}</span>
            </h4>
            {rows.length ? (
              <ul>
                {rows.map((r) => (
                  <li key={r.cocktailId}>
                    {r.name}: {serves(r.sold)} sold, {money(r.margin)} a serve
                  </li>
                ))}
              </ul>
            ) : (
              <p className="cl-note">None.</p>
            )}
          </div>
        );
      })}
      {loose.length ? (
        <div data-testid="menu-class-loose">
          <h4>Not classed</h4>
          <ul>
            {loose.map((r) => (
              <li key={r.cocktailId}>
                {r.name}: {r.notClassed}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="cl-note">
        {d.taxSaid} {d.source}
        {d.unreadLines > 0 ? ` ${d.unreadLines} till ${d.unreadLines === 1 ? 'line' : 'lines'} with no readable quantity are not counted.` : ''}
      </p>
    </>
  );
}

/** Mounted only for a role that sees cost; reads nothing otherwise. */
export default function MenuClassCard({ seesCost }: { seesCost: boolean }) {
  const state = useMenuClass(seesCost);
  const money = useHouseMoney();
  const pct = useHousePercent();
  const serves = useSayServes();
  if (!seesCost) return null;
  return (
    <section aria-labelledby="menu-class-title" data-testid="menu-class">
      <h3 id="menu-class-title">Menu class (30 days)</h3>
      <MenuClassView state={state} money={money} pct={pct} serves={serves} />
    </section>
  );
}
