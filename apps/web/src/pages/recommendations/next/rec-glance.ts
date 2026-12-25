/**
 * One recommendation in a glance: a short thing to do, and the one figure the
 * rule itself states. The engine sends sentences, not fields, so a figure is
 * lifted verbatim from the rule's own sentence. A sentence that does not match
 * gives no figure. Figures are never added up: they are different quantities.
 */

import type { EntryVM } from './useRecommendationsNextData';

export interface Worth {
  value: string;
  label: string;
}

export interface Glance {
  title: string;
  worth: Worth | null;
}

const MAX_WORDS = 12;

/** The first clause of a sentence, for a rule this file does not know by name. */
export function firstClause(sentence: string | null | undefined): string | null {
  const text = (sentence ?? '').trim();
  if (!text) return null;
  const cut = text.split(/(?:[.;:]|\s[—–])\s/)[0].replace(/\.$/, '');
  const clause = cut.split(/\s+/).length >= 3 ? cut : text.replace(/\.$/, '');
  const words = clause.split(/\s+/);
  return words.length > MAX_WORDS ? `${words.slice(0, MAX_WORDS).join(' ')}…` : clause;
}

type Read = Pick<EntryVM, 'ruleKey' | 'observation' | 'recommendation'>;

export function glanceFor(e: Read): Glance {
  const said = e.observation ?? '';
  const get = (re: RegExp) => said.match(re);
  // A stored row keeps its suppression key: `rule#subject#period`.
  const rule = e.ruleKey.split('#')[0];
  let m: RegExpMatchArray | null;

  if (rule.startsWith('goal_behind_')) {
    m = get(/^Goal "(.+)" is .*\((\d+%) (done|of it)/);
    return {
      title: m ? `Pick one move for “${m[1]}”` : 'Pick one move for this goal',
      worth: m ? { value: m[2], label: m[3] === 'done' ? 'of the goal done' : 'of its ceiling used' } : null,
    };
  }

  switch (rule) {
    case 'stockout_imminent':
      m = get(/^(.+) has an? (\d+%) chance of stocking out/);
      return {
        title: m ? `Order ${m[1]} today` : 'Order the wine about to run out',
        worth: m ? { value: m[2], label: 'chance to run out' } : null,
      };
    case 'sales_below_weekday_baseline':
      m = get(/came in (\d+%) (lower) than your average (\w+)/);
      return {
        title: 'Brief the floor on high-margin picks',
        worth: m ? { value: `${m[1]} lower`, label: `than a usual ${m[3]}` } : null,
      };
    case 'weekly_demand_slide':
      m = get(/fell (\d+%) vs the previous/);
      return { title: 'Run a staff tasting this week', worth: m ? { value: `${m[1]} down`, label: 'on the week before' } : null };
    case 'dead_stock_capital':
      m = get(/^(.+?) is locked in inventory/);
      return {
        title: 'Feature three idle wines',
        worth: m
          ? { value: m[1], label: `tied up in idle stock${said.includes('currency is not recorded') ? ', currency not recorded' : ''}` }
          : null,
      };
    case 'plowhorse_repricing':
      m = get(/^(\d+) wines sell fast/);
      return { title: m ? `Raise prices or renegotiate cost on ${m[1]} fast sellers` : 'Raise prices or renegotiate cost on the fast sellers', worth: null };
    case 'puzzle_activation':
      return { title: 'Pour one high-margin wine by the glass', worth: null };
    case 'margin_target_unset':
      return { title: 'Set your target margin', worth: null };
    case 'margin_to_target':
      m = get(/^(\d+) prices? sits? outside/);
      return { title: m ? `Fix ${m[1]} ${m[1] === '1' ? 'price' : 'prices'} off your target margin` : 'Fix the prices off your target margin', worth: null };
    case 'pour_size_unconfirmed':
      return { title: 'Confirm your pour size', worth: null };
    case 'price_locks_to_review':
      m = get(/^(\d+) locked prices? at this house could not be fully checked/);
      if (m) return { title: `Look at ${m[1]} locked ${m[1] === '1' ? 'price' : 'prices'} not fully checked`, worth: null };
      m = get(/^(\d+) locked prices?/);
      return { title: m ? `Review ${m[1]} locked ${m[1] === '1' ? 'price' : 'prices'}` : 'Review the locked prices', worth: null };
    case 'margin_advice_blind':
      m = get(/^(\d+) prices? cannot be judged/);
      return { title: m ? `Record the missing cost behind ${m[1]} ${m[1] === '1' ? 'price' : 'prices'}` : 'Record the missing costs', worth: null };
    case 'vendor_concentration':
      m = get(/effectively ([\d.]+) vendors/);
      return { title: 'Get a quote from a second vendor', worth: m ? { value: m[1], label: 'vendors in effect' } : null };
    case 'revenue_concentration':
      return { title: 'Protect the stock of your top sellers', worth: null };
    case 'weekday_gap':
      m = (e.recommendation ?? '').match(/inventory counts to (\w+);/);
      return { title: `Move training and deliveries to ${m ? m[1] : 'the quiet day'}`, worth: null };
    case 'spend_acceleration':
      m = get(/spend is up (\d+%) vs the prior 30 days/);
      return { title: 'Check open orders before the next one', worth: m ? { value: `${m[1]} up`, label: 'on the 30 days before' } : null };
    case 'staff_spread':
      m = get(/(\d+%) above the group average/);
      return { title: 'Run a 15-minute pre-shift', worth: m ? { value: m[1], label: 'top server over average' } : null };
    case 'pairing_promotion':
      m = get(/^(.+) land on the same check ([\d.]+×) more than chance/);
      return { title: m ? `Put ${m[1]} on the menu together` : 'Put the pair on the menu together', worth: m ? { value: m[2], label: 'more than chance' } : null };
    default:
      return {
        title: firstClause(e.recommendation) ?? firstClause(e.observation) ?? 'No action was stored',
        worth: null,
      };
  }
}

/**
 * How old the day behind a sales-dip entry is, for the closed row: the rule can
 * only say it inside its advice, which shows when the row is opened. Null when
 * the advice names no age (a dip about yesterday or today).
 */
export function readFromStamp(recommendation: string | null | undefined): string | null {
  const m = /newest day this comparison could read is .*?, (\d+) days? ago\./.exec(recommendation ?? '');
  if (m) return `Read from ${m[1]} days ago`;
  return /the day this comparison read carries no date/.test(recommendation ?? '') ? 'Day read not known' : null;
}
