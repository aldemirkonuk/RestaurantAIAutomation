import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CocktailRecipe, CostPreview, RecipeLine, WhatIsIn } from '../../../../services/api/recipes';
import { listTaxFromReadout } from './useListTax';
import type { ListTax } from './listTax';
import DrinkCards, { POUR_COST_BASIS, ROUNDING_NOTE, marginPerServe, pourCostShare, type DraftCost } from './DrinkCards';
import WhatIsInAServe from './WhatIsInAServe';
import { formatHousePercent } from '../../../../lib/house-number';

const fig = (value: number | null, missing: string[] = [], atLeast = false) => ({ value, atLeast, missing });
const say = (n: number) => `$${n.toFixed(2)}`;

const line = (over: Partial<RecipeLine>): RecipeLine => ({
  id: `l-${over.label}`,
  position: 0,
  role: 'stocked',
  inventoryId: 'item',
  label: 'gin',
  itemName: null,
  itemKind: null,
  qtyEntered: 50,
  unitCode: 'ml',
  qtyBase: 500,
  baseUnit: 'ml10',
  status: 'linked',
  costPerServe: 1.57,
  costBasis: 'invoice_lot_wac',
  ...over,
});

/** The browser walk's House G&T: gin 50 ml @ 22/700 ml, tonic 200 ml @ 0.90, Angostura not counted. */
function gAndT(over: Partial<CocktailRecipe> = {}, whatIsIn?: WhatIsIn): CocktailRecipe {
  return {
    cocktail: { id: 'c', name: 'House G&T', price: 12, glass: null, garnish: null, method: null, description: null },
    current: {
      versionId: 'v2',
      version: 2,
      yieldServes: 1,
      method: null,
      glass: null,
      garnish: null,
      createdAt: '',
      lines: [
        line({ label: 'House London Dry Gin', itemName: 'Gin 700 ml' }),
        line({ label: 'Tonic Water', itemName: 'Tonic 200 ml', costPerServe: 0.9 }),
        line({ label: 'Angostura', role: 'untracked', inventoryId: null, status: 'untracked', costPerServe: null, costBasis: null }),
      ],
    },
    cost: { perServe: 2.47, perServeExact: 2.471429, priced: 2, of: 2, complete: true, partial: 0 },
    whatIsIn,
    versionCount: 2,
    legacyLines: [],
    ...over,
  };
}

const readable = (alcohol: ReturnType<typeof fig> | undefined): WhatIsIn => ({
  readable: true,
  figures: {
    energyKcal: fig(178.45, ['Angostura'], true),
    fatG: fig(null, ['Angostura']),
    saturatesG: fig(null, ['Angostura']),
    carbohydrateG: fig(17, ['Angostura'], true),
    sugarsG: fig(17, ['Angostura'], true),
    proteinG: fig(null, ['Angostura']),
    saltG: fig(0.06, ['Angostura'], true),
    ...(alcohol ? { alcoholMl: alcohol } : {}),
  },
  notCounted: [{ label: 'Angostura', why: 'it is not counted from the shelf' }],
  allergens: {},
  allergensUnstatedBy: ['Angostura'],
});

describe('DrinkCards', () => {
  it('reads the House G&T as the walk measured it: 2.47 a serve, 12 on the list, 178.5 kcal, 20 ml of alcohol', () => {
    render(<DrinkCards data={gAndT({}, readable(fig(20, ['Angostura'], true)))} sayMoney={say} unsaved={false} />);
    expect(screen.getByTestId('drink-card-cost').textContent).toBe("Cost per serve$2.47At today's prices, all 2 ingredients priced. 1 line is not counted.");
    expect(screen.getByTestId('drink-card-price').textContent).toBe('Price$12.00A serve, as your list has it.');
    expect(screen.getByTestId('drink-card-ingredients').textContent).toBe('Ingredients32 from your shelf, 1 not counted.');
    expect(screen.getByTestId('drink-card-energy').textContent).toBe('Energy a serveat least 178.5 kcalUnknown for Angostura.');
    expect(screen.getByTestId('drink-card-alcohol').textContent).toBe(
      "Pure alcohol a serveat least 20 ml15.8 g of pure alcohol, from each ingredient's stated strength; unknown for Angostura.Standard drinks not worked out: Angostura states no strength.",
    );
  });

  it('never shows a partial sum as the cost: an unpriced or unlinked line makes it not known, named', () => {
    const d = gAndT();
    const lines = [d.current!.lines[0], line({ label: 'lime', inventoryId: null, status: 'not_linked', costPerServe: null, costBasis: null })];
    render(
      <DrinkCards
        data={gAndT({ current: { ...d.current!, lines }, cost: { perServe: null, priced: 1, of: 2, complete: false } })}
        sayMoney={say}
        unsaved={false}
      />,
    );
    const cost = screen.getByTestId('drink-card-cost');
    expect(cost).toHaveAttribute('data-known', 'false');
    expect(cost.textContent).toBe('Cost per serveNot known1 of 2 ingredients priced; no price yet for lime.');
    expect(cost.textContent).not.toContain('1.57');
    expect(screen.getByTestId('drink-card-ingredients')).toHaveAttribute('data-warn', 'true');
    expect(screen.getByTestId('drink-card-ingredients').textContent).toContain('1 not linked to it yet');
  });

  it('says a drink with nothing from the shelf has no cost here, and no price as no price, never 0', () => {
    const d = gAndT();
    render(
      <DrinkCards
        data={gAndT({
          cocktail: { ...d.cocktail, price: null },
          current: { ...d.current!, lines: [d.current!.lines[2]] },
          cost: { perServe: null, priced: 0, of: 0, complete: false },
        })}
        sayMoney={say}
        unsaved={false}
      />,
    );
    expect(screen.getByTestId('drink-card-cost').textContent).toContain('Not known');
    expect(screen.getByTestId('drink-card-price').textContent).toBe('PriceNo priceYour list has no price for it.');
    expect(document.body.textContent).not.toContain('$0');
  });

  it('a role without money gets no cost or price card; an older gateway with no alcohol figure reads not read', () => {
    render(<DrinkCards data={gAndT({ cost: null }, readable(undefined))} sayMoney={null} unsaved />);
    expect(screen.queryByTestId('drink-card-cost')).toBeNull();
    expect(screen.queryByTestId('drink-card-price')).toBeNull();
    expect(screen.getByTestId('drink-card-alcohol').textContent).toContain('Not read');
    expect(screen.getByTestId('drink-cards').textContent).toContain('Save to count your changes.');
  });

  it('per serve on a batch: says how many serves the figures divide by', () => {
    const d = gAndT();
    render(<DrinkCards data={gAndT({ current: { ...d.current!, yieldServes: 10 } })} sayMoney={say} unsaved={false} />);
    expect(screen.getByTestId('drink-card-ingredients').textContent).toContain('Makes 10 serves; every card is per serve.');
  });

  it('shows nothing before a recipe is saved', () => {
    const { container } = render(<DrinkCards data={gAndT({ current: null, cost: null })} sayMoney={say} unsaved={false} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('DrinkCards: the cost of unsaved lines', () => {
  const draft = (cost: Partial<CostPreview>, labels = ['House London Dry Gin', 'Tonic Water']): DraftCost => ({
    labels,
    cost: {
      perServe: 3.1,
      perServeExact: 3.1,
      priced: 2,
      of: 2,
      complete: true,
      partial: 0,
      lines: [
        { status: 'linked', costPerServe: 2.2, costBasis: 'invoice_lot_wac' },
        { status: 'linked', costPerServe: 0.9, costBasis: 'invoice_lot_wac' },
      ],
      ...cost,
    },
  });

  it('shows the draft cost with its own said-line, and says which figures are still the saved ones', () => {
    render(<DrinkCards data={gAndT({}, readable(fig(20)))} sayMoney={say} unsaved draftCost={draft({})} />);
    expect(screen.getByTestId('drink-card-cost').textContent).toBe("Cost per serve$3.10Your unsaved lines, at today's prices.");
    expect(screen.getByTestId('drink-card-price').textContent).toBe('Price$12.00A serve, as your list has it.');
    expect(screen.getByTestId('drink-cards').textContent).toContain(
      'The cost is your unsaved lines. The other figures are the saved recipe\u2019s; save to count them.',
    );
    expect(screen.getByTestId('drink-cards').textContent).not.toContain('Save to count your changes.');
  });

  it('keeps the saved cost and the old note while the draft is not priced (absent draftCost)', () => {
    render(<DrinkCards data={gAndT({}, readable(fig(20)))} sayMoney={say} unsaved draftCost={null} />);
    expect(screen.getByTestId('drink-card-cost').textContent).toBe("Cost per serve$2.47At today's prices, all 2 ingredients priced. 1 line is not counted.");
    expect(screen.getByTestId('drink-cards').textContent).toContain('These are the saved recipe\u2019s figures. Save to count your changes.');
  });

  it('a drink never saved shows only its draft cost and its price, and says nothing else is counted yet', () => {
    render(<DrinkCards data={gAndT({ current: null, cost: null })} sayMoney={say} unsaved draftCost={draft({})} />);
    expect(screen.getByTestId('drink-card-cost').textContent).toBe("Cost per serve$3.10Your unsaved lines, at today's prices.");
    expect(screen.getByTestId('drink-card-price')).toBeInTheDocument();
    expect(screen.queryByTestId('drink-card-ingredients')).toBeNull();
    expect(screen.getByTestId('drink-cards').textContent).toContain('Nothing else is counted until the recipe is saved.');
  });

  it('a drink never saved, with no draft priced yet, still shows nothing', () => {
    const { container } = render(<DrinkCards data={gAndT({ current: null, cost: null })} sayMoney={say} unsaved draftCost={null} />);
    expect(container.innerHTML).toBe('');
  });

  it('ignores a draft cost once the sheet is not unsaved', () => {
    render(<DrinkCards data={gAndT({}, readable(fig(20)))} sayMoney={say} unsaved={false} draftCost={draft({})} />);
    expect(screen.getByTestId('drink-card-cost').textContent).toContain('$2.47');
  });

  it('says an unknown draft cost as not known and names the line, never 0', () => {
    render(
      <DrinkCards
        data={gAndT({}, readable(fig(20)))}
        sayMoney={say}
        unsaved
        draftCost={draft({
          perServe: null,
          perServeExact: null,
          priced: 1,
          complete: false,
          lines: [
            { status: 'linked', costPerServe: 2.2, costBasis: 'invoice_lot_wac' },
            { status: 'linked', costPerServe: null, costBasis: 'unknown' },
          ],
        })}
      />,
    );
    const cost = screen.getByTestId('drink-card-cost');
    expect(cost).toHaveAttribute('data-known', 'false');
    expect(cost.textContent).toBe('Cost per serveNot known1 of 2 ingredients priced; no price yet for Tonic Water.');
    expect(cost.textContent).not.toMatch(/\$0/);
  });

  it('says a partial draft cost the way the saved one does', () => {
    render(<DrinkCards data={gAndT({}, readable(fig(20)))} sayMoney={say} unsaved draftCost={draft({ partial: 1 })} />);
    expect(screen.getByTestId('drink-card-cost').textContent).toBe(
      "Cost per serve$3.10Your unsaved lines, at today's prices; 1 ingredient is priced from the bottles with an invoice only.",
    );
  });

  it('r36 gap 1: says how many ingredients are priced at what they last cost, beside a partial one', () => {
    render(<DrinkCards data={gAndT({}, readable(fig(20)))} sayMoney={say} unsaved draftCost={draft({ lastBought: 2 })} />);
    expect(screen.getByTestId('drink-card-cost').textContent).toBe(
      "Cost per serve$3.10Your unsaved lines, at today's prices; 2 ingredients are priced at what they last cost, with none priced on hand.",
    );
  });

  it('r36 gap 1: one ingredient at its last cost and one from part of the stock are both said', () => {
    render(<DrinkCards data={gAndT({}, readable(fig(20)))} sayMoney={say} unsaved draftCost={draft({ partial: 1, lastBought: 1 })} />);
    expect(screen.getByTestId('drink-card-cost').textContent).toBe(
      "Cost per serve$3.10Your unsaved lines, at today's prices; 1 ingredient is priced from the bottles with an invoice only; 1 ingredient is priced at what it last cost, with none priced on hand.",
    );
  });
});

describe('pour cost (ADR 0366 item 6)', () => {
  const cost = { perServe: 2.47, perServeExact: 2.471429, priced: 2, of: 2, complete: true, partial: 0 };

  it('is the complete cost a serve over the listed price, and says what the % is of', () => {
    render(<DrinkCards data={gAndT()} sayMoney={say} unsaved={false} />);
    expect(screen.getByTestId('drink-card-pour-cost').textContent).toBe(`Pour cost20.6%${POUR_COST_BASIS}`);
    expect(POUR_COST_BASIS).toContain('whether that price includes tax is not recorded');
  });

  it('is written in the house form it is given: "%20,6" in a lira house, "20.6%" in a pound house (r28 gap 15)', () => {
    const { unmount } = render(<DrinkCards data={gAndT()} sayMoney={say} unsaved={false} sayPct={(p) => formatHousePercent(p, 'TRY')} />);
    expect(screen.getByTestId('drink-card-pour-cost').textContent).toBe(`Pour cost%20,6${POUR_COST_BASIS}`);
    unmount();
    render(<DrinkCards data={gAndT()} sayMoney={say} unsaved={false} sayPct={(p) => formatHousePercent(p, 'GBP')} />);
    expect(screen.getByTestId('drink-card-pour-cost').textContent).toBe(`Pour cost20.6%${POUR_COST_BASIS}`);
  });

  it('is not known, and says which side is missing, when the cost is partial or there is no price', () => {
    render(
      <DrinkCards
        data={gAndT({ cocktail: { ...gAndT().cocktail, price: null }, cost: { perServe: null, priced: 1, of: 2, complete: false } })}
        sayMoney={say}
        unsaved={false}
      />,
    );
    const card = screen.getByTestId('drink-card-pour-cost');
    expect(card.textContent).toBe('Pour costNot knownThe cost is not complete and your list has no price for it.');
    expect(card).toHaveAttribute('data-known', 'false');
  });

  it("an unsaved draft's priced cost is the one divided", () => {
    const draftCost: DraftCost = { cost: { perServe: 6, perServeExact: 6, priced: 1, of: 1, complete: true, partial: 0, lines: [] } as CostPreview, labels: ['gin'] };
    render(<DrinkCards data={gAndT()} sayMoney={say} unsaved draftCost={draftCost} />);
    expect(screen.getByTestId('drink-card-pour-cost').textContent).toContain('50.0%');
  });

  it('a role without money gets no pour-cost card', () => {
    render(<DrinkCards data={gAndT()} sayMoney={null} unsaved={false} />);
    expect(screen.queryByTestId('drink-card-pour-cost')).toBeNull();
  });

  it('only a complete cost and a price above 0 make a %', () => {
    expect(pourCostShare(cost, 12)).toEqual({ pct: 20.6 });
    expect(pourCostShare({ ...cost, perServeExact: null }, 10)).toEqual({ pct: 24.7 });
    expect(pourCostShare({ ...cost, complete: false }, 12)).toEqual({ missing: ['the cost is not complete'] });
    expect(pourCostShare(cost, 0)).toEqual({ missing: ['the price on your list is 0'] });
    expect(pourCostShare(cost, null)).toEqual({ missing: ['your list has no price for it'] });
    expect(pourCostShare(null, 12)).toEqual({ missing: ['the cost is not complete'] });
  });
});

describe('DrinkCards on a dish (ADR 0366)', () => {
  const dish = (over: Partial<CocktailRecipe> = {}): CocktailRecipe => ({ ...gAndT({}, readable(fig(20))), kind: 'dish', ...over });

  it('says plates and Food cost, and has no pure-alcohol card', () => {
    render(<DrinkCards data={dish({ current: { ...gAndT().current!, yieldServes: 4 } })} sayMoney={say} unsaved={false} />);
    expect(screen.getByTestId('drink-card-cost')).toHaveTextContent('Cost per plate$2.47');
    expect(screen.getByTestId('drink-card-pour-cost').textContent).toBe(`Food cost20.6%${POUR_COST_BASIS}`);
    expect(screen.getByTestId('drink-card-ingredients')).toHaveTextContent('Makes 4 plates; every card is per plate.');
    expect(screen.getByTestId('drink-card-energy')).toHaveTextContent('Energy a plate');
    expect(screen.queryByTestId('drink-card-alcohol')).toBeNull();
    expect(screen.getByTestId('drink-cards')).toHaveAttribute('aria-label', 'This dish in figures');
  });

  it('Food cost is Not known on an incomplete cost, never a % of a partial one', () => {
    render(<DrinkCards data={dish({ cost: { perServe: null, perServeExact: 2.47, priced: 1, of: 2, complete: false, partial: 0 } })} sayMoney={say} unsaved={false} />);
    const card = screen.getByTestId('drink-card-pour-cost');
    expect(card).toHaveAttribute('data-known', 'false');
    expect(card.textContent).not.toMatch(/%/);
  });
});

describe('the cost card says what its figure leaves out, and the share is in the house form', () => {
  it('says how many lines are not counted beside the figure, and nothing when none are', () => {
    const d = gAndT();
    render(<DrinkCards data={{ ...d, cost: { ...d.cost!, of: 3, priced: 3 } }} sayMoney={say} unsaved={false} />);
    expect(screen.getByTestId('drink-card-cost').textContent).not.toMatch(/not counted/);
  });

  it('says it on the figure that is not known too, when a line is not counted and another has no price', () => {
    const d = gAndT();
    render(<DrinkCards data={{ ...d, cost: { perServe: null, perServeExact: null, priced: 1, of: 2, complete: false, partial: 0 } }} sayMoney={say} unsaved={false} />);
    expect(screen.getByTestId('drink-card-cost').textContent).toMatch(/1 of 2 ingredients priced.*1 line is not counted\.$/);
  });

  it('says it when the lines, each to the cent, do not add to the total', () => {
    const d = gAndT();
    const withLines = (costs: number[]): CocktailRecipe => ({
      ...d,
      current: { ...d.current!, lines: costs.map((c, i) => line({ label: `L${i}`, itemName: `Item ${i}`, costPerServe: c })) },
      cost: { perServe: 1.05, perServeExact: 1.05, priced: 3, of: 3, complete: true, partial: 0 },
    });
    const { unmount } = render(<DrinkCards data={withLines([0.35, 0.35, 0.34])} sayMoney={say} unsaved={false} />);
    expect(screen.getByTestId('drink-card-cost').textContent).toContain(ROUNDING_NOTE);
    unmount();
    render(<DrinkCards data={withLines([0.35, 0.35, 0.35])} sayMoney={say} unsaved={false} />);
    expect(screen.getByTestId('drink-card-cost').textContent).not.toContain(ROUNDING_NOTE);
  });

  it('writes the pour-cost share through the house form it is given', () => {
    render(<DrinkCards data={gAndT()} sayMoney={say} unsaved={false} sayPct={(p) => `%${String(p).replace('.', ',')}`} />);
    expect(screen.getByTestId('drink-card-pour-cost').textContent).toContain('%20,6');
  });
});

describe('the margin card (r36 recipes audit, gap 9)', () => {
  it('is the price less the cost a serve, in money, with the pour cost’s basis', () => {
    render(<DrinkCards data={gAndT({}, readable(fig(20)))} sayMoney={say} unsaved={false} />);
    const card = screen.getByTestId('drink-card-margin');
    expect(card.textContent).toBe(`Margin a serve$9.53Your price less the cost a serve. ${POUR_COST_BASIS}`);
    expect(card).toHaveAttribute('data-known', 'true');
    expect(card).toHaveAttribute('data-warn', 'false');
  });

  it('says a plate on a dish', () => {
    render(<DrinkCards data={{ ...gAndT({}, readable(fig(20))), kind: 'dish' }} sayMoney={say} unsaved={false} />);
    expect(screen.getByTestId('drink-card-margin').textContent).toBe(`Margin a plate$9.53Your price less the cost a plate. ${POUR_COST_BASIS}`);
  });

  it('reads a drink that costs more than its price as a minus, and marks it', () => {
    render(<DrinkCards data={gAndT({ cocktail: { ...gAndT().cocktail, price: 2 } })} sayMoney={say} unsaved={false} />);
    const card = screen.getByTestId('drink-card-margin');
    expect(card.textContent).toBe(`Margin a serve\u2212$0.47It costs more to make than your list charges for it. ${POUR_COST_BASIS}`);
    expect(card).toHaveAttribute('data-warn', 'true');
  });

  it.each([
    ['an incomplete cost', { cost: { perServe: null, perServeExact: 2.47, priced: 1, of: 2, complete: false, partial: 0 } }, 'The cost is not complete.'],
    ['no price', { cocktail: { ...gAndT().cocktail, price: null } }, 'Your list has no price for it.'],
    ['a price of 0', { cocktail: { ...gAndT().cocktail, price: 0 } }, 'The price on your list is 0.'],
  ] as const)('is not known with %s, and says why', (_n, over, said) => {
    render(<DrinkCards data={gAndT(over as Partial<CocktailRecipe>)} sayMoney={say} unsaved={false} />);
    const card = screen.getByTestId('drink-card-margin');
    expect(card.textContent).toBe(`Margin a serveNot known${said}`);
    expect(card).toHaveAttribute('data-known', 'false');
  });

  it('is not shown to a role that does not see money', () => {
    render(<DrinkCards data={gAndT()} sayMoney={null} unsaved={false} />);
    expect(screen.queryByTestId('drink-card-margin')).toBeNull();
  });

  it('follows the unsaved lines’ cost when the cost card does', () => {
    const preview: CostPreview = {
      lines: [{ costPerServe: 4, status: 'linked' }] as CostPreview['lines'],
      perServe: 4,
      perServeExact: 4,
      priced: 1,
      of: 1,
      complete: true,
      partial: 0,
    } as CostPreview;
    render(<DrinkCards data={gAndT()} sayMoney={say} unsaved draftCost={{ cost: preview, labels: ['Gin'] }} />);
    expect(screen.getByTestId('drink-card-margin')).toHaveTextContent('$8.00');
  });

  it('works from the exact cost, to the cent', () => {
    expect(marginPerServe({ perServe: 2.47, perServeExact: 2.471429, priced: 2, of: 2, complete: true, partial: 0 }, 12)).toEqual({ margin: 9.53 });
    expect(marginPerServe({ perServe: null, priced: 1, of: 2, complete: false, partial: 0 }, 12)).toEqual({ missing: ['the cost is not complete'] });
  });
});

describe('the energy and alcohol cards open what is in a serve (r36 recipes audit, gap 9)', () => {
  const data = gAndT({}, readable(fig(20, ['Angostura'], true)));

  it('opens the card below and puts the focus on it', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(
      <>
        <DrinkCards data={data} sayMoney={say} unsaved={false} nutritionId="n-1" />
        <WhatIsInAServe data={data} unsaved={false} id="n-1" />
      </>,
    );
    const section = screen.getByTestId('recipe-whatisin');
    expect(section).toHaveAttribute('id', 'n-1');
    expect(section).toHaveAttribute('tabindex', '-1');
    const energy = screen.getByTestId('drink-card-energy-open');
    expect(energy).toHaveAttribute('aria-controls', 'n-1');
    expect(energy).toHaveAttribute('title', 'See what is in a serve');
    fireEvent.click(energy);
    expect(document.activeElement).toBe(section);
    expect(scroll).toHaveBeenCalledTimes(1);
    (document.activeElement as HTMLElement).blur();
    fireEvent.click(screen.getByTestId('drink-card-alcohol-open'));
    expect(document.activeElement).toBe(section);
    // The card still reads as before: the button is its face, not new words.
    expect(screen.getByTestId('drink-card-energy').textContent).toBe('Energy a serveat least 178.5 kcalUnknown for Angostura.');
  });

  it('rings the card it opens whether the focus came by key or by mouse', () => {
    // r39 walk: after a click the moved focus is not :focus-visible, so the
    // card is ringed on :focus.
    const unread = gAndT();
    render(
      <>
        <WhatIsInAServe data={data} unsaved={false} id="n-4" />
        <WhatIsInAServe data={unread} unsaved={false} id="n-5" />
        <WhatIsInAServe data={data} unsaved={false} />
      </>,
    );
    const [opened, plain] = screen.getAllByTestId('recipe-whatisin');
    expect(opened).toHaveClass('cl-rcp-target');
    expect(screen.getByTestId('recipe-whatisin-unread')).toHaveClass('cl-rcp-target');
    expect(plain).not.toHaveClass('cl-rcp-target');
    const css = readFileSync(`${__dirname}/../cellar-next.css`, 'utf8').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.cl-rcp-target:focus \{ outline: 2px solid var\(--seal\);/);
  });

  it('opens the sentence that says it could not be read, when it could not', () => {
    const unread = gAndT();
    render(
      <>
        <DrinkCards data={unread} sayMoney={say} unsaved={false} nutritionId="n-2" />
        <WhatIsInAServe data={unread} unsaved={false} id="n-2" />
      </>,
    );
    fireEvent.click(screen.getByTestId('drink-card-energy-open'));
    expect(document.activeElement).toBe(screen.getByTestId('recipe-whatisin-unread'));
  });

  it('leaves the money cards, and every card when no card is named, as plain cards', () => {
    const { unmount } = render(<DrinkCards data={data} sayMoney={say} unsaved={false} nutritionId="n-3" />);
    for (const id of ['cost', 'price', 'pour-cost', 'margin', 'ingredients']) expect(screen.queryByTestId(`drink-card-${id}-open`)).toBeNull();
    unmount();
    render(<DrinkCards data={data} sayMoney={say} unsaved={false} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('the house tax basis in the pour cost and the margin', () => {
  const complete = { perServe: 2.47, perServeExact: 2.471429, priced: 2, of: 2, complete: true, partial: 0 };
  const include = (ratePct: number | null): ListTax => ({ basis: 'prices_include_tax', ratePct });

  it('a house whose list prices include 20 % tax reads its cost over the price without tax', () => {
    // 12 on the list is 10 without 20 % tax: 2.471429 / 10, not 2.471429 / 12.
    expect(pourCostShare(complete, 12, include(20))).toEqual({ pct: 24.7 });
    expect(pourCostShare(complete, 12)).toEqual({ pct: 20.6 });
    expect(marginPerServe(complete, 12, include(20))).toEqual({ margin: 7.53 });
    expect(marginPerServe(complete, 12)).toEqual({ margin: 9.53 });
  });

  it('a 10 % rate takes out less than a 20 % one', () => {
    expect(pourCostShare(complete, 12, include(10))).toEqual({ pct: 22.7 });
    expect(marginPerServe(complete, 12, include(10))).toEqual({ margin: 8.44 });
  });

  it('a house whose prices exclude tax, or charges no VAT, keeps the price as listed', () => {
    for (const basis of ['prices_exclude_tax', 'not_vat_charging', 'unset'] as const) {
      expect(pourCostShare(complete, 12, { basis })).toEqual({ pct: 20.6 });
      expect(marginPerServe(complete, 12, { basis })).toEqual({ margin: 9.53 });
    }
  });

  it('a tax-inclusive house with no rate recorded gets no figure, and says why', () => {
    expect(pourCostShare(complete, 12, include(null))).toEqual({
      missing: ['your list prices include tax and no tax rate for them is recorded'],
    });
    expect(marginPerServe(complete, 12, include(null))).toHaveProperty('missing');
    render(<DrinkCards data={gAndT()} sayMoney={say} unsaved={false} tax={include(null)} />);
    const card = screen.getByTestId('drink-card-pour-cost');
    expect(card).toHaveAttribute('data-known', 'false');
    expect(card.textContent).toBe('Pour costNot knownYour list prices include tax and no tax rate for them is recorded.');
    expect(screen.getByTestId('drink-card-margin')).toHaveAttribute('data-known', 'false');
  });

  it('the cards say which price they are of, for each basis', () => {
    const cases: [ListTax, string, string, string][] = [
      [include(20), '24.7%', '$7.53', 'Of the price without tax: 20% taken out of your list price.'],
      [{ basis: 'prices_exclude_tax' }, '20.6%', '$9.53', 'Of the price as your list has it, which holds no tax.'],
      [{ basis: 'not_vat_charging' }, '20.6%', '$9.53', 'Of the price as your list has it; your house charges no VAT.'],
      [{ basis: 'unread', failed: true }, '20.6%', '$9.53', 'Of the price as your list has it; whether that price includes tax could not be read.'],
      [{ basis: 'unread', failed: false }, '20.6%', '$9.53', 'Of the price as your list has it; whether that price includes tax is being read.'],
    ];
    for (const [tax, pct, margin, said] of cases) {
      const { unmount } = render(<DrinkCards data={gAndT()} sayMoney={say} unsaved={false} tax={tax} />);
      expect(screen.getByTestId('drink-card-pour-cost').textContent).toBe(`Pour cost${pct}${said}`);
      expect(screen.getByTestId('drink-card-margin').textContent).toBe(`Margin a serve${margin}Your price less the cost a serve. ${said}`);
      unmount();
    }
  });

  it('a dish reads its food cost over the price without tax too', () => {
    render(<DrinkCards data={gAndT({ kind: 'dish' })} sayMoney={say} unsaved={false} tax={include(20)} />);
    expect(screen.getByTestId('drink-card-pour-cost').textContent).toBe(
      'Food cost24.7%Of the price without tax: 20% taken out of your list price.',
    );
  });

  it('a margin below zero on the price without tax says so, though the list price would have covered it', () => {
    const dear = { ...complete, perServe: 10.5, perServeExact: 10.5 };
    expect(marginPerServe(dear, 12)).toEqual({ margin: 1.5 });
    expect(marginPerServe(dear, 12, include(20))).toEqual({ margin: -0.5 });
    render(<DrinkCards data={gAndT({ cost: dear })} sayMoney={say} unsaved={false} tax={include(20)} />);
    expect(screen.getByTestId('drink-card-margin').textContent).toBe(
      'Margin a serve−$0.50It costs more to make than your price without tax brings in. Of the price without tax: 20% taken out of your list price.',
    );
  });
});

describe('listTaxFromReadout', () => {
  it('reads the house answer; a failed or unreadable read is said, never "unset"', () => {
    expect(listTaxFromReadout({ basis: 'unset', readable: true }, false)).toEqual({ basis: 'unset' });
    expect(listTaxFromReadout({ basis: 'prices_exclude_tax', readable: true }, false)).toEqual({ basis: 'prices_exclude_tax' });
    expect(listTaxFromReadout({ basis: 'not_vat_charging', readable: true }, false)).toEqual({ basis: 'not_vat_charging' });
    expect(listTaxFromReadout({ basis: 'prices_include_tax', readable: true }, false)).toEqual({ basis: 'prices_include_tax', ratePct: null });
    expect(listTaxFromReadout(undefined, false)).toEqual({ basis: 'unread', failed: false });
    expect(listTaxFromReadout(undefined, true)).toEqual({ basis: 'unread', failed: true });
    expect(listTaxFromReadout({ basis: 'unset', readable: false }, false)).toEqual({ basis: 'unread', failed: true });
  });
});

describe('the pure-alcohol card gives standard drinks and strength (r110 drinks-g1)', () => {
  const neat = (alcohol: ReturnType<typeof fig>) =>
    gAndT(
      {
        current: {
          ...gAndT().current!,
          lines: [line({ label: 'Gin', qtyBase: 300 }), line({ label: 'Campari', qtyBase: 300 }), line({ label: 'Vermouth', qtyBase: 300 })],
        },
      },
      readable(alcohol),
    );

  it('holds the line from first paint, empty while the country is read, then fills it', () => {
    const { rerender } = render(<DrinkCards data={neat(fig(24.3))} sayMoney={null} unsaved={false} />);
    const held = screen.getByTestId('drink-card-std');
    expect(held.textContent).toBe('');
    expect(held.className).toBe('cl-rcp-card-std');
    expect(screen.getByTestId('drink-card-strength').textContent).toMatch(/^27\s?% before ice and water$/);
    rerender(<DrinkCards data={neat(fig(24.3))} sayMoney={null} unsaved={false} house={{ country: 'US', currency: 'USD' }} />);
    expect(screen.getByTestId('drink-card-std')).toBe(held);
    expect(held.textContent).toBe('1.4 US standard drinks (14 g each)');
    const css = readFileSync(`${__dirname}/../cellar-next.css`, 'utf8').replace(/\s+/g, ' ');
    expect(css).toContain('.cl-rcp-card-std { display: block; font-size: 11.5px; line-height: 1.4; min-height: 2.8em; min-height: 2lh;');
  });

  it('staff (no money) get it too, and a partial figure gives no number', () => {
    render(<DrinkCards data={neat(fig(12, ['Campari'], true))} sayMoney={null} unsaved={false} house={{ country: 'US', currency: 'USD' }} />);
    expect(screen.getByTestId('drink-card-std').textContent).toBe('Standard drinks not worked out: Campari states no strength.');
    expect(screen.queryByTestId('drink-card-strength')).toBeNull();
  });
});

describe('DrinkCards: a KPI card opens its nutrition card (r106)', () => {
  const mountBoth = () =>
    render(
      <>
        <DrinkCards data={gAndT({}, readable(fig(20, ['Angostura'], true)))} sayMoney={say} unsaved={false} nutritionId="recipe-whatisin" />
        <WhatIsInAServe data={gAndT({}, readable(fig(20, ['Angostura'], true)))} unsaved={false} id="recipe-whatisin" />
      </>,
    );

  it('the energy and alcohol cards are real buttons, and cost, price and ingredients are not', () => {
    mountBoth();
    expect(screen.getByRole('button', { name: /Energy a serve/ })).toHaveAttribute('aria-controls', 'recipe-whatisin');
    expect(screen.getByRole('button', { name: /Pure alcohol a serve/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Cost a serve|Price|Ingredients/ })).toBeNull();
  });

  it('a click takes the reader to the nutrition card with no animation, focuses it, and allergens are what it shows', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    mountBoth();
    fireEvent.click(screen.getByRole('button', { name: /Energy a serve/ }));
    const card = screen.getByTestId('recipe-whatisin');
    // 'auto' would follow html { scroll-smooth } in globals.css and glide, reduced motion or not.
    expect(scroll).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' });
    expect(document.activeElement).toBe(card);
    expect(card.textContent).toMatch(/What is in a serveNo allergen can be/); // allergens are the card's first line, not folded away
    expect(card.querySelector('details')).toBeNull();
  });

  it('a card stays 44 px to tap, and no motion is added for it to reduce', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/pages/cellar/next/cellar-next.css'), 'utf8');
    const block = css.slice(css.indexOf('.cl-rcp-card-btn {'), css.indexOf('}', css.indexOf('.cl-rcp-card-btn {')));
    expect(block).toMatch(/min-height: 44px/);
    expect(block).not.toMatch(/transition|animation/);

  });
});
