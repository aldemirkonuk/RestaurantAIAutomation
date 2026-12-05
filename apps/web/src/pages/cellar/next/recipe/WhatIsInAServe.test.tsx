import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { CocktailRecipe, UnstatedGood, WhatIsIn } from '../../../../services/api/recipes';
import { allergenSentence } from './ListAllergens';
import WhatIsInAServe from './WhatIsInAServe';
import { ALLERGEN_KEYS } from './allergenRule';

const fig = (value: number | null, missing: string[] = [], atLeast = false) => ({ value, atLeast, missing });
const readable = (over: Partial<Extract<WhatIsIn, { readable: true }>> = {}): WhatIsIn => ({
  readable: true,
  figures: {
    energyKcal: fig(66.6, ['Campari'], true),
    fatG: fig(null, ['Campari', 'Gin']),
    saturatesG: fig(null, ['Campari', 'Gin']),
    carbohydrateG: fig(0, ['Campari'], true),
    sugarsG: fig(null, ['Campari', 'Gin']),
    proteinG: fig(null, ['Campari', 'Gin']),
    saltG: fig(null, ['Campari', 'Gin']),
  },
  notCounted: [{ label: 'Campari', why: 'it is not linked to anything on the shelf' }],
  allergens: { milk: 'contains', eggs: 'not_stated', gluten: 'free' },
  ...over,
});
const recipe = (whatIsIn: WhatIsIn | null | undefined): CocktailRecipe =>
  ({
    cocktail: { id: 'c', name: 'Negroni', price: null, glass: null, garnish: null, method: null, description: null },
    current: { versionId: 'v1', version: 1, yieldServes: 1, method: null, glass: null, garnish: null, createdAt: '', lines: [] },
    cost: null,
    whatIsIn,
    versionCount: 1,
    legacyLines: [],
  }) as CocktailRecipe;

describe('WhatIsInAServe', () => {

  it('keeps two decimals under one gram, so 0.06 g of salt never reads 0.1 g', () => {
    const base = readable();
    if (!base.readable) throw new Error('fixture');
    const data = readable({
      figures: {
        ...base.figures,
        saltG: fig(0.06, ['Angostura'], true),
        sugarsG: fig(17, ['Angostura'], true),
        fatG: fig(0.94, [], false),
        energyKcal: fig(178.45, [], false),
      },
    });
    render(<WhatIsInAServe data={recipe(data)} unsaved={false} />);
    expect(screen.getByTestId('recipe-whatisin-saltG').textContent).toBe('Salt: at least 0.06 g, unknown for Angostura');
    expect(screen.getByTestId('recipe-whatisin-fatG').textContent).toBe('Fat: 0.94 g');
    expect(screen.getByTestId('recipe-whatisin-sugarsG').textContent).toBe('of which sugars: at least 17 g, unknown for Angostura');
    // kcal is not grams: one decimal as before.
    expect(screen.getByTestId('recipe-whatisin-energyKcal').textContent).toBe('Energy: 178.5 kcal');
  });
  it('says the summed figure, at least, and names the unlinked line as unknown, never 0', () => {
    render(<WhatIsInAServe data={recipe(readable())} unsaved={false} />);
    expect(screen.getByTestId('recipe-whatisin-energyKcal').textContent).toBe('Energy: at least 66.6 kcal, unknown for Campari');
    expect(screen.getByTestId('recipe-whatisin-saltG').textContent).toBe('Salt: unknown for Campari, Gin');
    expect(screen.getByTestId('recipe-whatisin-notcounted').textContent).toContain('Campari (it is not linked to anything on the shelf)');
    expect(screen.getByTestId('recipe-whatisin-allergens').textContent).toBe('Contains milk.');
  });

  it('puts allergens first, then the figures, then pure alcohol with its grams', () => {
    const base = readable();
    if (!base.readable) throw new Error('fixture');
    render(<WhatIsInAServe data={recipe(readable({ figures: { ...base.figures, alcoholMl: fig(20, ['Tonic'], true) } }))} unsaved={false} />);
    const card = screen.getByTestId('recipe-whatisin');
    const allergens = screen.getByTestId('recipe-whatisin-allergens');
    const energy = screen.getByTestId('recipe-whatisin-energyKcal');
    expect(allergens.compareDocumentPosition(energy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // 20 ml x 0.789 g/ml = 15.78 g.
    expect(screen.getByTestId('recipe-whatisin-alcoholMl').textContent).toBe('Pure alcohol: at least 20 ml (15.8 g), unknown for Tonic');
    expect(card).toHaveAttribute('aria-label', 'What is in a serve');
  });

  it('says alcohol nobody states as unknown for those lines, never 0 ml', () => {
    const base = readable();
    if (!base.readable) throw new Error('fixture');
    render(<WhatIsInAServe data={recipe(readable({ figures: { ...base.figures, alcoholMl: fig(null, ['Gin', 'Tonic']) } }))} unsaved={false} />);
    expect(screen.getByTestId('recipe-whatisin-alcoholMl').textContent).toBe('Pure alcohol: unknown for Gin, Tonic');
  });

  it('says a failed read in the gateway sentence, not as an empty card', () => {
    render(<WhatIsInAServe data={recipe({ readable: false, sentence: 'What is in a serve could not be read just now.' })} unsaved={false} />);
    expect(screen.getByTestId('recipe-whatisin-unread').textContent).toBe('Allergens could not be read. What is in a serve could not be read just now.');
    expect(screen.queryByTestId('recipe-whatisin')).toBeNull();
  });

  it('says not read when an older gateway sends nothing; tells an editor the sum is of the saved recipe', () => {
    const { unmount } = render(<WhatIsInAServe data={recipe(undefined)} unsaved={false} />);
    expect(screen.getByTestId('recipe-whatisin-unread').textContent).toContain('was not read here');
    unmount();
    render(<WhatIsInAServe data={recipe(readable())} unsaved />);
    expect(screen.getByTestId('recipe-whatisin').textContent).toContain('Save to count your changes.');
  });
  it('names the lines that state no allergens, so the card never reads as allergen-free', () => {
    const { unmount } = render(<WhatIsInAServe data={recipe(readable({ allergens: {}, allergensUnstatedBy: ['Campari', 'Orange twist'] }))} unsaved={false} />);
    expect(screen.getByTestId('recipe-whatisin-allergens-unstated').textContent).toBe(
      'No allergen can be ruled out: Campari, Orange twist do not say what they contain.',
    );
    unmount();
    // Free only with all 14 stated free (r110 drinks-3); WhatIsInAServe.allergen.test pins the rest.
    const all14 = Object.fromEntries(ALLERGEN_KEYS.map((k) => [k, 'free' as const]));
    render(<WhatIsInAServe data={recipe(readable({ allergens: all14, allergensUnstatedBy: [] }))} unsaved={false} />);
    expect(screen.getByTestId('recipe-whatisin-allergens-free')).toBeInTheDocument();
    expect(screen.queryByTestId('recipe-whatisin-allergens-unstated')).toBeNull();
  });

  it('says a made line is counted through House orgeat, and why its figures are not when there is no yield (r110 g2)', () => {
    const { unmount } = render(
      <WhatIsInAServe
        data={recipe(
          readable({
            allergens: { tree_nuts: 'contains' },
            through: [{ label: 'House orgeat', componentName: 'House orgeat' }],
            notCounted: [{ label: 'House orgeat', why: 'House orgeat has no yield set, so its figures are not counted; its allergens are' }],
          }),
        )}
        unsaved={false}
      />,
    );
    expect(screen.getByTestId('recipe-whatisin-through').textContent).toBe('Counted through House orgeat, as the house makes it.');
    expect(screen.getByTestId('recipe-whatisin-allergens').textContent).toContain('Contains tree nuts');
    expect(screen.getByTestId('recipe-whatisin-notcounted').textContent).toBe(
      'Not counted: House orgeat (House orgeat has no yield set, so its figures are not counted; its allergens are).',
    );
    unmount();
    render(
      <WhatIsInAServe
        data={recipe(readable({ through: [{ label: 'House syrup', componentName: 'Simple syrup' }, { label: 'House orgeat', componentName: 'House orgeat' }] }))}
        unsaved={false}
      />,
    );
    expect(screen.getByTestId('recipe-whatisin-through').textContent).toBe(
      'Counted through Simple syrup (for House syrup); House orgeat, as the house makes them.',
    );
  });

  it('says nothing of a component when no line is made, or the gateway is older', () => {
    const { unmount } = render(<WhatIsInAServe data={recipe(readable({ through: [] }))} unsaved={false} />);
    expect(screen.queryByTestId('recipe-whatisin-through')).toBeNull();
    unmount();
    render(<WhatIsInAServe data={recipe(readable())} unsaved={false} />);
    expect(screen.queryByTestId('recipe-whatisin-through')).toBeNull();
  });
});

describe('the good inside a batch that says nothing (r111 g5)', () => {
  const gin: UnstatedGood = { name: 'House London Dry Gin', via: 'House infused gin', inventoryId: 'gin-1' };
  const martini = (goods: UnstatedGood[], words = ['House London Dry Gin (in House infused gin)']) =>
    recipe(readable({ allergens: { milk: 'not_stated' }, allergensUnstatedBy: words, allergensUnstatedGoods: goods }));
  const said = () => screen.getByTestId('recipe-whatisin-allergens-unstated').textContent;

  it('names the gin via the batch, and an owner or manager opens it in Inventory to fill it', () => {
    render(
      <MemoryRouter>
        <WhatIsInAServe data={martini([gin])} unsaved={false} mayEdit />
      </MemoryRouter>,
    );
    expect(said()).toBe('No allergen can be ruled out: House London Dry Gin (in House infused gin) does not say what it contains.');
    expect(screen.getByRole('link', { name: 'House London Dry Gin' })).toHaveAttribute('href', '/inventory?open=gin-1');
  });

  it('staff read the same words with no link', () => {
    render(
      <MemoryRouter>
        <WhatIsInAServe data={martini([gin])} unsaved={false} />
      </MemoryRouter>,
    );
    expect(said()).toBe('No allergen can be ruled out: House London Dry Gin (in House infused gin) does not say what it contains.');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('an untracked good has nothing to open; a batch names two, then and N more', () => {
    const stock = ['Carrot', 'Onion', 'Celery', 'Leek'].map((name) => ({ name, via: 'House lamb stock' }));
    render(<WhatIsInAServe data={martini([{ name: 'Lemon juice' }, ...stock])} unsaved={false} mayEdit />);
    expect(said()).toBe('No allergen can be ruled out: Lemon juice, Carrot, Onion and 2 more (in House lamb stock) do not say what they contain.');
    expect(screen.queryByTestId('recipe-whatisin-unstated-good')).toBeNull();
  });

  it('a batch that could not be read still says so, and is never a link', () => {
    render(
      <MemoryRouter>
        <WhatIsInAServe data={martini([gin, { name: 'Their syrup', unread: true, inventoryId: 'x' }])} unsaved={false} mayEdit />
      </MemoryRouter>,
    );
    expect(said()).toBe(
      'No allergen can be ruled out: House London Dry Gin (in House infused gin) does not say what it contains; Their syrup could not be read.',
    );
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('two goods of one batch are two goods: they do not say', () => {
    const stock = ['Carrot', 'Onion'].map((name) => ({ name, via: 'House lamb stock' }));
    render(<WhatIsInAServe data={martini(stock)} unsaved={false} />);
    expect(said()).toBe('No allergen can be ruled out: Carrot, Onion (in House lamb stock) do not say what they contain.');
  });

  it('an older gateway sends only words, and they are said as before', () => {
    render(<WhatIsInAServe data={recipe(readable({ allergens: {}, allergensUnstatedBy: ['Campari', 'Campari'] }))} unsaved={false} />);
    expect(said()).toBe('No allergen can be ruled out: Campari does not say what it contains.');
  });

  it('the /dishes list column and the sheet name the same good for the same dish', () => {
    const stockCeleriac: UnstatedGood = { name: 'Celeriac', via: 'Lamb jus', inventoryId: 'c-1' };
    const words = ['Celeriac (in Lamb jus)'];
    render(<WhatIsInAServe data={martini([stockCeleriac], words)} unsaved={false} />);
    const cell = allergenSentence({ readable: true, status: { milk: 'not_stated' }, unstatedBy: words, unstatedGoods: [stockCeleriac] });
    expect(cell).toBe('Not known: Celeriac (in Lamb jus) says nothing');
    expect(said()).toContain('Celeriac (in Lamb jus) does not say');
  });
});
