/**
 * The closed row's title and figure. Each sentence here is one the gateway's
 * `recommendations.service.ts` or its insight verbalizer writes. The figure
 * must be in the sentence: the page restates, it never works one out.
 */

import { describe, expect, it } from 'vitest';
import { firstClause, glanceFor, readFromStamp } from './rec-glance';

const say = (ruleKey: string, observation: string, recommendation = '') =>
  glanceFor({ ruleKey, observation, recommendation });

describe('glanceFor', () => {
  const CASES: Array<[string, string, string, string | null]> = [
    ['stockout_imminent', 'Öküzgözü 2022 has a 82% chance of stocking out before a 7-day replenishment (on hand: 4).', 'Order Öküzgözü 2022 today', '82%'],
    ['sales_below_weekday_baseline', 'Wednesday sales came in 27% lower than your average Wednesday (₺38,400 vs ₺52,600, over 12 past Wednesdays).', 'Brief the floor on high-margin picks', '27% lower'],
    ['dead_stock_capital', '₺148,200 is locked in inventory that has not moved in 90 days (top: Barolo 2016).', 'Feature three idle wines', '₺148,200'],
    ['spend_acceleration', 'Purchasing spend is up 31% vs the prior 30 days (₺412,300).', 'Check open orders before the next one', '31% up'],
    ['vendor_concentration', 'Purchasing is highly concentrated (HHI 5210 — effectively 1.9 vendors).', 'Get a quote from a second vendor', '1.9'],
    ['goal_behind_g1', 'Goal "Bottles sold" is behind its pace (58% done, read Tue 22 Dec).', 'Pick one move for “Bottles sold”', '58%'],
    ['goal_behind_g2', 'Goal "Purchase spend" is over its ceiling (104% of it).', 'Pick one move for “Purchase spend”', '104%'],
    ['margin_to_target', '1 price sits outside your target margin: 1 below it, 0 above it.', 'Fix 1 price off your target margin', null],
    ['margin_advice_blind', '9 prices cannot be judged against your target margin: this house has no recorded cost for those wines.', 'Record the missing cost behind 9 prices', null],
    ['price_locks_to_review', '3 locked prices at this house need a look: 3 not on the current menu.', 'Review 3 locked prices', null],
    ['price_locks_to_review', '2 locked prices at this house could not be fully checked. The current menu could not be read.', 'Look at 2 locked prices not fully checked', null],
    ['plowhorse_repricing', '7 wines sell fast but earn below-median margin (top: House Red).', 'Raise prices or renegotiate cost on 7 fast sellers', null],
  ];

  it.each(CASES)('%s: %s', (rule, observation, title, value) => {
    const g = say(rule, observation);
    expect(g.title).toBe(title);
    expect(g.worth?.value ?? null).toBe(value);
    if (g.worth) for (const word of g.worth.value.split(' ')) expect(observation).toContain(word);
  });

  it('claims no amount when the house’s currency could not be read', () => {
    expect(
      say('dead_stock_capital', "Stock that has not moved in 90 days is holding cash (top: Barolo). The amount is not shown: the house's currency could not be read.").worth,
    ).toBeNull();
    expect(
      say('spend_acceleration', "Purchasing spend is up 31% vs the prior 30 days. The amount is not shown: the house's currency could not be read.").worth?.value,
    ).toBe('31% up');
  });

  it('says beside a bare amount that the house has no recorded currency', () => {
    expect(
      say('dead_stock_capital', "148,200 is locked in inventory that has not moved in 90 days (top: Barolo). The house's currency is not recorded.").worth,
    ).toEqual({ value: '148,200', label: 'tied up in idle stock, currency not recorded' });
  });

  it('keeps the title and drops the figure when the sentence is not one it knows', () => {
    expect(say('stockout_imminent', 'Something else entirely.')).toEqual({
      title: 'Order the wine about to run out',
      worth: null,
    });
  });

  it('reads a stored row by the rule in its key', () => {
    expect(say('weekday_gap#monday', 'x', 'Move staff training, deliveries, and inventory counts to Monday; test it.').title).toBe(
      'Move training and deliveries to Monday',
    );
  });

  it('uses the first clause of the advice for a rule it does not know, then the finding, then says so', () => {
    expect(say('new_rule', 'Seen.', 'Call the vendor today. Then wait.').title).toBe('Call the vendor today');
    expect(say('new_rule', 'Three wines carry most of the revenue.').title).toBe('Three wines carry most of the revenue');
    expect(say('__proto__', '').title).toBe('No action was stored');
  });

  it('cuts a long clause by the word', () => {
    expect(firstClause('one two three four five six seven eight nine ten eleven twelve thirteen')).toBe(
      'one two three four five six seven eight nine ten eleven twelve…',
    );
  });
});

describe('readFromStamp', () => {
  it('says how old the day behind a dip is, and nothing for one read today', () => {
    expect(readFromStamp("Before today's Saturday service: the newest day this comparison could read is Saturday 2026-08-15, 49 days ago. Brief the floor on top-margin picks.")).toBe('Read from 49 days ago');
    expect(readFromStamp('Before that weekday comes round again: the day this comparison read carries no date, so how old it is cannot be said. Brief the floor.')).toBe('Day read not known');
    expect(readFromStamp('Tonight: brief the floor on top-margin picks.')).toBeNull();
    expect(readFromStamp(null)).toBeNull();
  });
});
