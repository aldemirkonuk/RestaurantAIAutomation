/**
 * Where the drinks money goes on /cocktails (r114 drinks g1), owners and managers only: the house's goods ranked by what
 * the drinks that poured them cost over the last 30 house days (GET .../drinks/spend-by-good; the rule and its invariant
 * live in the gateway's spend-by-good.ts). The house Sheet carries the motion (ADR 0112: the tuck, no exit animation,
 * nothing under reduced motion). Figures snap, never count up; a row opens at once. 'Reading…' holds three rows' height.
 */
import { Fragment, useEffect, useRef, useState } from 'react';
import { PieChart } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Sheet } from '../../../../components/mudavym/Sheet';
import { useAuth } from '../../../../contexts/AuthContext';
import { dishesApi, type DrinkSpend, type SpendRow } from '../../../../services/api/recipes';
import { useCanEditRecipe, useHouseMoney } from './useRecipe';

export const SPEND_UNREAD = 'Where the drinks money goes could not be read just now. Try again in a moment.';
/** One table row's height; 'Reading…' holds three of them so the sheet does not grow when the rows land. */
export const SPEND_ROW_PX = 36;

const servesWords = (n: number) => `${Math.round(n * 1000) / 1000} ${n === 1 ? 'serve' : 'serves'}`;

function Row({ row, total, money, open, toggle }: { row: SpendRow; total: number; money: (v: number | null) => string; open: boolean; toggle: () => void }) {
  const share = row.priced && row.spendExact !== null && total > 0 ? `${Math.round((row.spendExact / total) * 100)}%` : '';
  const name =
    row.kind === 'good' && row.inventoryId ? (
      <Link className="cl-focus" to={`/inventory?open=${encodeURIComponent(row.inventoryId)}`}>{row.name}</Link>
    ) : (
      <span>{row.name}</span>
    );
  return (
    <Fragment>
      <tr data-testid="spend-row" data-key={row.key}>
        <th scope="row">
          <button type="button" className="cl-spend-open cl-focus" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} the drinks that drew ${row.name}`} onClick={toggle}>
            {open ? '−' : '+'}
          </button>{' '}
          {name}
          {row.kind === 'made' ? <span className="cl-dim"> · made</span> : null}
        </th>
        <td className="cl-num" data-testid="spend-cell">{row.priced ? money(row.spendExact) : 'Not priced'}</td>
        <td className="cl-num">{share}</td>
        <td className="cl-num">{row.priced ? (row.givenServes > 0 ? money(row.givenExact) : 'None') : row.givenServes > 0 ? servesWords(row.givenServes) : 'None'}</td>
      </tr>
      {open ? (
        <tr className="cl-spend-drawn" data-testid="spend-drawn">
          <td colSpan={4}>
            {row.kind === 'made' && row.goods?.length ? <p className="cl-note">Made from {row.goods.join(', ')}. Its cost is one figure, not split by good.</p> : null}
            {!row.priced ? <p className="cl-note">A line pouring this has no price yet, so these serves carry no money rather than 0.</p> : null}
            <ul>
              {row.drinks.map((d) => (
                <li key={d.cocktailId}>
                  {d.name} <span className="cl-dim">· {servesWords(d.serves)}{d.given > 0 ? `, ${d.given} given` : ''}</span>
                  {d.spendExact !== null ? <b className="cl-num"> {money(d.spendExact)}</b> : null}
                </li>
              ))}
            </ul>
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}

function LeftOut({ read }: { read: Extract<DrinkSpend, { readable: true }> }) {
  const said: string[] = [];
  const u = read.leftOut.unread;
  if (u.drinks > 0) said.push(`${u.drinks} ${u.drinks === 1 ? 'drink' : 'drinks'} (${servesWords(u.serves)}) left out: lines with no readable quantity`);
  const n = read.leftOut.noRecipe;
  if (n.drinks > 0) said.push(`${n.drinks} ${n.drinks === 1 ? 'drink' : 'drinks'} (${servesWords(n.serves)}) left out: no saved recipe`);
  if (read.leftOut.untrackedLines > 0) said.push(`${read.leftOut.untrackedLines} untracked ${read.leftOut.untrackedLines === 1 ? 'line' : 'lines'} left out`);
  return said.length ? <p className="cl-note" data-testid="spend-left-out">{said.join('. ')}.</p> : null;
}

export default function SpendByGood() {
  const { activeRestaurantId } = useAuth();
  const sees = useCanEditRecipe();
  const money = useHouseMoney();
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState<DrinkSpend | 'reading' | 'unread' | null>(null);
  const [shown, setShown] = useState<Record<string, boolean>>({});
  // One number per ask: a late answer for the house left behind never lands on the house now open.
  const ask = useRef(0);
  useEffect(() => {
    ask.current += 1;
    setRead(null);
    setShown({});
  }, [activeRestaurantId]);

  if (!sees) return null;

  const start = async () => {
    setOpen(true);
    if (!activeRestaurantId) return;
    setRead('reading');
    const mine = ++ask.current;
    try {
      const got = await dishesApi.drinkSpendByGood(activeRestaurantId);
      if (mine === ask.current) setRead(got);
    } catch {
      if (mine === ask.current) setRead('unread');
    }
  };

  const ok = read && typeof read === 'object' && read.readable ? read : null;
  return (
    <>
      <button type="button" className="cl-btn cl-focus" onClick={start} disabled={!activeRestaurantId} data-testid="spend-open">
        <PieChart size={13} aria-hidden />
        Where the money goes
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} label="Where the drinks money goes" eyebrow="Last 30 house days" title="Where the drinks money goes">
        {read === 'unread' ? <p className="cl-note" role="alert" data-testid="spend-unread">{SPEND_UNREAD}</p> : null}
        {read && typeof read === 'object' && !read.readable ? <p className="cl-note" role="status" data-testid="spend-refused">{read.reason}</p> : null}
        {read === 'reading' || ok ? (
          <div className="cl-spend">
            <table className="cl-table">
              <thead>
                <tr>
                  <th scope="col">Good</th>
                  <th scope="col" className="cl-num">Spend</th>
                  <th scope="col" className="cl-num">{ok && ok.leftOut.unpriced.lines > 0 ? 'Share of priced spend' : 'Share'}</th>
                  <th scope="col" className="cl-num">of which given</th>
                </tr>
              </thead>
              <tbody>
                {read === 'reading' ? (
                  <tr data-testid="spend-reading" style={{ height: 3 * SPEND_ROW_PX }}>
                    <td colSpan={4} role="status">Reading…</td>
                  </tr>
                ) : ok && ok.rows.length === 0 ? (
                  <tr style={{ height: 3 * SPEND_ROW_PX }}>
                    <td colSpan={4}>No drink poured a good the till counted in these {ok.days} days.</td>
                  </tr>
                ) : (
                  ok?.rows.map((r) => (
                    <Row key={r.key} row={r} total={ok.totalExact} money={money} open={Boolean(shown[r.key])} toggle={() => setShown((s) => ({ ...s, [r.key]: !s[r.key] }))} />
                  ))
                )}
              </tbody>
            </table>
            {ok ? (
              <>
                <p className="cl-note" data-testid="spend-total">
                  {ok.leftOut.unpriced.lines > 0
                    ? `${money(ok.totalExact)} on priced lines across ${ok.counted.drinks} ${ok.counted.drinks === 1 ? 'drink' : 'drinks'} and ${servesWords(ok.counted.serves)}, ${ok.from} to ${ok.to}; ${ok.leftOut.unpriced.lines} ${ok.leftOut.unpriced.lines === 1 ? 'line' : 'lines'} (${servesWords(ok.leftOut.unpriced.serves)}) have no price yet. Shares are rounded.`
                    : `${money(ok.totalExact)} across ${ok.counted.drinks} ${ok.counted.drinks === 1 ? 'drink' : 'drinks'} and ${servesWords(ok.counted.serves)}, ${ok.from} to ${ok.to}. Shares are rounded.`}
                </p>
                <LeftOut read={ok} />
                <p className="cl-dim">{ok.source}</p>
              </>
            ) : null}
          </div>
        ) : null}
      </Sheet>
    </>
  );
}
