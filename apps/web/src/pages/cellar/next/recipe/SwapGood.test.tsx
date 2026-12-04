import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LooseDrink, LooseLines as Answer } from '../../../../services/api/recipes';
import SwapGood, { SwapSheet, costWords, familyOf } from './SwapGood';

const RID = '11111111-1111-4111-8111-111111111111';
const h = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn() }));

vi.mock('../../../../services/api/client', async (orig) => ({
  ...(await orig<typeof import('../../../../services/api/client')>()),
  apiClient: { get: h.get, put: h.put, post: h.post, patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: RID, activeRole: 'owner', user: { role: 'owner' } }) }));
const SHELF = [
  { id: 'i-gin', name: 'House gin', kind: 'spirit', uom: 'bottle', bottleSizeMl: 700 },
  { id: 'i-gin2', name: 'Better gin', kind: 'spirit', uom: 'bottle', bottleSizeMl: 700 },
  { id: 'i-lime', name: 'Limes', kind: 'fruit', uom: 'each', bottleSizeMl: null },
];
vi.mock('./ShelfPicker', () => ({
  default: ({ onPick }: { onPick: (i: unknown) => void }) => (
    <div>
      {SHELF.map((i) => (
        <button key={i.id} type="button" onClick={() => onPick(i)}>
          pick {i.name}
        </button>
      ))}
    </div>
  ),
}));

const drink = (cocktailId: string, name: string, baseUnit: string, extra: LooseDrink['lines'] = []): LooseDrink => ({
  cocktailId,
  name,
  versionId: `v-${cocktailId}`,
  yieldServes: 1,
  method: null,
  glass: 'Coupe',
  garnish: null,
  lines: [
    ...extra,
    baseUnit === 'each_milli'
      ? { role: 'stocked', componentId: null, inventoryId: 'i-gin', label: 'Gin', qty: 1, unit: 'each', usablePct: null }
      : { role: 'stocked', componentId: null, inventoryId: 'i-gin', label: 'Gin', qty: 50, unit: 'ml', usablePct: 95 },
  ],
});

let uses: Answer;
function answer(drinks: Array<[LooseDrink, string]>, dishCount = 2): Answer {
  return {
    lineCount: drinks.length,
    drinkCount: drinks.length,
    dishCount,
    groups: [{ key: 'gin', label: 'Gin', drinkCount: drinks.length, proposed: null, sameName: 0, lines: drinks.map(([d, u]) => ({ cocktailId: d.cocktailId, index: d.lines.length - 1, baseUnit: u })) }],
    drinks: drinks.map(([d]) => d),
  };
}
const lime = { role: 'stocked' as const, componentId: null, inventoryId: 'i-lime-juice', label: 'Lime juice', qty: 25, unit: 'ml', usablePct: null };
const threeDrinks = () =>
  answer([
    [drink('c-gim', 'Gimlet', 'each_milli', [lime]), 'each_milli'],
    [drink('c-neg', 'Negroni', 'ml10'), 'ml10'],
    [drink('c-col', 'Collins', 'ml10', [lime]), 'ml10'],
  ]);

/** GET /dishes/:id as the gateway sends it: a tart with 30 ml of gin (usable 90%) and a made line. */
const dishLine = (over: object) => ({ id: 'x', position: 1, componentId: null, itemName: null, itemKind: null, qtyBase: 0, status: 'ok', ...over });
const tartLines = () => [
  dishLine({ role: 'stocked', inventoryId: 'i-flour', label: 'Flour', qtyEntered: 200, unitCode: 'g', usablePct: null, baseUnit: 'mg' }),
  dishLine({ role: 'stocked', inventoryId: 'i-gin', label: 'Gin', qtyEntered: 30, unitCode: 'ml', usablePct: 90, baseUnit: 'ml10' }),
];
let dishes: Array<{ dishId: string; name: string }>;
let dishRecipe: Record<string, unknown>;
const dishAnswer = (id: string, name: string, lines: unknown[]) => ({
  dish: { id, name, section: null, price: null, description: null },
  current: { versionId: `v-${id}`, version: 3, yieldServes: 8, method: 'Bake.', glass: null, garnish: 'Mint', createdAt: '', lines },
  cost: null,
  versionCount: 3,
  legacyLines: [],
});

let inFlight = 0;
let most = 0;
let afterCost: object;

beforeEach(() => {
  uses = threeDrinks();
  dishes = [];
  dishRecipe = { 'd-tart': dishAnswer('d-tart', 'Gin tart', tartLines()) };
  inFlight = 0;
  most = 0;
  afterCost = { perServe: 2.91, perServeExact: 2.91, priced: 1, of: 1, complete: true, partial: 0, lines: [] };
  h.get.mockReset().mockImplementation(async (url: string) => {
    if (url === '/settings/currency') return { data: { restaurantId: RID, code: 'TRY', country: 'TR', readable: true, reason: null, statedAt: null } };
    if (url === `/recipes/${RID}/drinks/loose-lines?linkedTo=i-gin`) return { data: uses };
    if (url === `/recipes/${RID}/items/i-gin/dishes`) return { data: { dishes } };
    const d = url.match(/\/dishes\/([^/]+)$/);
    if (d && dishRecipe[d[1]]) return { data: dishRecipe[d[1]] };
    throw new Error(`unexpected GET ${url}`);
  });
  h.post.mockReset().mockImplementation(async (_url: string, body: { lines: Array<{ inventoryId: string | null }> }) => {
    inFlight++;
    most = Math.max(most, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight--;
    const swapped = body.lines.some((l) => l.inventoryId === 'i-gin2' || l.inventoryId === 'i-lime');
    return { data: swapped ? afterCost : { perServe: 2.55, perServeExact: 2.55, priced: 1, of: 1, complete: true, partial: 0, lines: [] } };
  });
  h.put.mockReset().mockResolvedValue({ data: { versionId: 'new', version: 2, lines: [] } });
});

function mount(manages = true) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <SwapGood manages={manages} />
    </QueryClientProvider>,
  );
}

/** Confirm waits for every cost preview (r112), so a click waits for it to be enabled. */
async function confirmWhenRead() {
  await waitFor(() => expect(screen.getByTestId('swap-confirm')).not.toBeDisabled());
  await act(async () => fireEvent.click(screen.getByTestId('swap-confirm')));
}

async function choose(toName: string) {
  mount();
  fireEvent.click(screen.getByTestId('swap-open'));
  fireEvent.click(screen.getByText('pick House gin'));
  await screen.findByTestId('swap-uses');
  fireEvent.click(screen.getByText(`pick ${toName}`));
  await screen.findByTestId('swap-plan');
}

describe('swap a good in every drink (r108 drinks-g10)', () => {
  it('says how many lines use the good, and which dishes do', async () => {
    mount();
    fireEvent.click(screen.getByTestId('swap-open'));
    fireEvent.click(screen.getByText('pick House gin'));
    expect(await screen.findByTestId('swap-uses')).toHaveTextContent('3 lines in 3 drinks pour from it.');
    expect(await screen.findByTestId('swap-dishes')).toHaveTextContent("No dish's current recipe uses House gin.");
    expect(screen.getByText('Each drink and dish keeps its earlier version.')).toBeInTheDocument();
  });

  it('the good being swapped out cannot be its own replacement', async () => {
    mount();
    fireEvent.click(screen.getByTestId('swap-open'));
    fireEvent.click(screen.getByText('pick House gin'));
    await screen.findByTestId('swap-uses');
    fireEvent.click(screen.getByText('pick House gin'));
    expect(screen.getByText('That is the good being swapped out; choose another.')).toBeInTheDocument();
    expect(screen.queryByTestId('swap-plan')).toBeNull();
  });

  it('a drink measured another way than the new good is counted is listed as not swapped, and is never sent', async () => {
    await choose('Limes');
    const plan = screen.getByTestId('swap-plan');
    expect(plan).toHaveTextContent('Negroni: not swapped: counted in pieces');
    expect(plan).toHaveTextContent('Collins: not swapped: counted in pieces');
    expect(screen.getByTestId('swap-confirm')).toHaveTextContent('Swap in 1 drink');
    await confirmWhenRead();
    await waitFor(() => expect(h.put).toHaveBeenCalledTimes(1));
    expect(h.put.mock.calls[0][0]).toBe(`/recipes/${RID}/cocktails/c-gim`);
    // The refused drinks are never priced or sent.
    expect(h.post.mock.calls.every(([u]) => u === `/recipes/${RID}/cocktails/c-gim/cost-preview`)).toBe(true);
  });

  it('each drink shows its cost a serve before and after, from the cost preview', async () => {
    await choose('Better gin');
    const plan = screen.getByTestId('swap-plan');
    expect(plan).toHaveTextContent('Gimlet: not swapped: counted by volume');
    await waitFor(() => expect(plan).toHaveTextContent('Negroni: cost a serve ₺2,55 -> ₺2,91'));
    expect(plan).toHaveTextContent('Collins: cost a serve ₺2,55 -> ₺2,91');
  });

  it('an incomplete cost says how many lines are priced, never a partial sum or 0', async () => {
    afterCost = { perServe: null, perServeExact: null, priced: 1, of: 2, complete: false, partial: 0, lines: [] };
    await choose('Better gin');
    const plan = screen.getByTestId('swap-plan');
    await waitFor(() => expect(plan).toHaveTextContent('Negroni: cost a serve ₺2,55 -> 1 of 2 priced'));
    expect(plan.textContent).not.toMatch(/₺0/);
    expect(costWords({ perServe: 1.2, perServeExact: 1.2, priced: 1, of: 2, complete: false, partial: 0, lines: [] }, (n) => `£${n}`)).toBe('1 of 2 priced');
  });

  it('previews four requests at a time', async () => {
    const many: Array<[LooseDrink, string]> = Array.from({ length: 7 }, (_, i) => [drink(`c-${i}`, `Drink ${i}`, 'ml10'), 'ml10']);
    uses = answer(many);
    await choose('Better gin');
    await waitFor(() => expect(screen.getByTestId('swap-plan')).toHaveTextContent('Drink 6: cost a serve'));
    expect(h.post).toHaveBeenCalledTimes(14);
    expect(most).toBe(4);
  });

  it('confirm sends one PUT per drink: the version read, with only the good’s lines changed, qty and unit kept, the usable share kept by default', async () => {
    await choose('Better gin');
    await confirmWhenRead();
    await waitFor(() => expect(h.put).toHaveBeenCalledTimes(2));
    const col = uses.drinks.find((d) => d.cocktailId === 'c-col')!;
    const [url, body] = h.put.mock.calls.find(([u]) => u.endsWith('/c-col'))!;
    expect(url).toBe(`/recipes/${RID}/cocktails/c-col`);
    expect(JSON.stringify(body)).toBe(
      JSON.stringify({
        expectedVersionId: 'v-c-col',
        yieldServes: 1,
        method: null,
        glass: 'Coupe',
        garnish: null,
        lines: [col.lines[0], { ...col.lines[1], inventoryId: 'i-gin2', label: 'Better gin', usablePct: 95 }],
      }),
    );
    expect(body.lines[1]).toMatchObject({ qty: 50, unit: 'ml', usablePct: 95 });
    // The old typed name is not carried onto a line that now pours the new good; lines not swapped keep theirs.
    expect(body.lines[1].label).toBe('Better gin');
    expect(body.lines[0].label).toBe('Lime juice');
  });

  it('says the usable share a swapped line carries over, so keeping it is a seen choice: asked once, Keep by default, sends 95 and says so (r111 S3)', async () => {
    await choose('Better gin');
    const ask = screen.getByTestId('swap-share');
    // One question for the whole swap, not one per drink: two drinks carry Gin 95%.
    expect(screen.getAllByTestId('swap-share')).toHaveLength(1);
    expect(ask).toHaveTextContent('Gin 95% usable: Keep it for the new good Clear it');
    expect(within(ask).getByRole('radio', { name: /Keep it for the new good/ })).toBeChecked();
    expect(within(ask).getByRole('radio', { name: /Clear it/ })).not.toBeChecked();
    // Both previews of a drink carry the share while Keep is chosen.
    await waitFor(() => expect(h.post.mock.calls.filter(([u]) => u.includes('/c-neg')).length).toBe(2));
    expect(h.post.mock.calls.filter(([u]) => u.includes('/c-neg')).map(([, b]) => b.lines[0].usablePct)).toEqual([95, 95]);
    await act(async () => fireEvent.click(screen.getByTestId('swap-confirm')));
    await waitFor(() => expect(h.put).toHaveBeenCalledTimes(2));
    for (const [, b] of h.put.mock.calls) expect(b.lines[b.lines.length - 1]).toMatchObject({ inventoryId: 'i-gin2', usablePct: 95 });
    expect(await screen.findByTestId('swap-share-said')).toHaveTextContent('Usable share kept for Better gin: Gin 95%.');
  });

  it('Clear sends null on the swapped lines only, prices the new good whole, and says so', async () => {
    await choose('Better gin');
    fireEvent.click(within(screen.getByTestId('swap-share')).getByRole('radio', { name: /Clear it/ }));
    await waitFor(() => expect(h.post.mock.calls.filter(([u]) => u.includes('/c-neg')).map(([, b]) => b.lines[0].usablePct)).toContain(null));
    await act(async () => fireEvent.click(screen.getByTestId('swap-confirm')));
    await waitFor(() => expect(h.put).toHaveBeenCalledTimes(2));
    const [, body] = h.put.mock.calls.find(([u]) => u.endsWith('/c-col'))!;
    expect(body.lines[1]).toMatchObject({ inventoryId: 'i-gin2', usablePct: null });
    expect(body.lines[0]).toEqual(lime);
    expect(await screen.findByTestId('swap-share-said')).toHaveTextContent(
      'Usable share cleared on the swapped lines (Gin 95%); Better gin is counted whole until one is set.',
    );
  });

  it('no share, no question: a swap whose lines are all usable asks nothing and says nothing of a share', async () => {
    const whole = drink('c-neg', 'Negroni', 'ml10');
    whole.lines[0] = { ...whole.lines[0], usablePct: null };
    const full = drink('c-col', 'Collins', 'ml10');
    full.lines[0] = { ...full.lines[0], usablePct: 100 };
    uses = answer([
      [whole, 'ml10'],
      [full, 'ml10'],
    ]);
    await choose('Better gin');
    expect(screen.queryByTestId('swap-share')).toBeNull();
    await act(async () => fireEvent.click(screen.getByTestId('swap-confirm')));
    await waitFor(() => expect(h.put).toHaveBeenCalledTimes(2));
    expect(h.put.mock.calls.find(([u]) => u.endsWith('/c-col'))![1].lines[0].usablePct).toBe(100);
    await screen.findByTestId('swap-outcomes');
    expect(screen.queryByTestId('swap-share-said')).toBeNull();
  });

  it('the share question is 44 px on touch and does not move', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(`${__dirname}/../cellar-next.css`, 'utf8').replace(/\s+/g, ' ');
    expect(css).toContain('@media (max-width: 719px), (pointer: coarse) { .cl-swap-share label { min-height: 44px; } }');
    const rules = css.slice(css.indexOf('.cl-swap-share {'));
    expect(rules.slice(0, rules.indexOf('@media'))).not.toMatch(/transition|animation/);
  });

  it('a drink with a made line says plainly that its cost could not be previewed, and still swaps', async () => {
    const made = { role: 'made' as const, componentId: 'comp-1', inventoryId: null, label: 'Orgeat', qty: 15, unit: 'ml', usablePct: null };
    uses = answer([[drink('c-mad', 'Mai Tai', 'ml10', [made]), 'ml10']]);
    await choose('Better gin');
    await waitFor(() => expect(screen.getByTestId('swap-plan')).toHaveTextContent('Mai Tai: its cost could not be previewed: a line is made in the house'));
    expect(h.post).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByTestId('swap-confirm')));
    await waitFor(() => expect(h.put).toHaveBeenCalledTimes(1));
    expect(h.put.mock.calls[0][1].lines[0]).toEqual(made);
  });

  it('Confirm stays off until the reads land, so a second click never sends a stale version (r108 fix)', async () => {
    await choose('Better gin');
    let release: (v: unknown) => void = () => {};
    const held = new Promise((r) => (release = r));
    const was = h.get.getMockImplementation()!;
    h.get.mockImplementation(async (url: string) => {
      if (url.includes('loose-lines')) await held;
      return was(url);
    });
    await act(async () => fireEvent.click(screen.getByTestId('swap-confirm')));
    await waitFor(() => expect(h.put).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('swap-confirm')).toBeDisabled();
    fireEvent.click(screen.getByTestId('swap-confirm'));
    expect(h.put).toHaveBeenCalledTimes(2);
    await act(async () => release(null));
    await waitFor(() => expect(screen.getByTestId('swap-confirm')).not.toBeDisabled());
  });

  it('when the re-read fails Confirm stays off and the sheet says so, instead of swapping from stale versions (r100 P2)', async () => {
    await choose('Better gin');
    const was = h.get.getMockImplementation()!;
    h.get.mockImplementation(async (url: string) => {
      if (url.includes('loose-lines')) throw Object.assign(new Error('503'), { response: { status: 503, data: {} } });
      return was(url);
    });
    await act(async () => fireEvent.click(screen.getByTestId('swap-confirm')));
    await waitFor(() => expect(h.put).toHaveBeenCalledTimes(2));
    await screen.findByTestId('swap-reread-failed');
    expect(screen.getByTestId('swap-reread-failed')).toHaveTextContent('The drinks could not be read again; close and reopen before the next swap.');
    expect(screen.getByTestId('swap-confirm')).toBeDisabled();
    fireEvent.click(screen.getByTestId('swap-confirm'));
    expect(h.put).toHaveBeenCalledTimes(2);
  });

  it('says each drink’s outcome: one saved, one someone saved first', async () => {
    h.put
      .mockReset()
      .mockResolvedValueOnce({ data: { versionId: 'n', version: 2, lines: [] } })
      .mockRejectedValueOnce({ response: { status: 409, data: { message: 'stale' } } });
    await choose('Better gin');
    await confirmWhenRead();
    const out = await screen.findByTestId('swap-outcomes');
    expect(out).toHaveTextContent('Negroni: saved, House gin swapped for Better gin.');
    expect(out).toHaveTextContent('Someone saved Collins first; open it to swap this good.');
  });

  // r111 walk: the share sentence was written before the saves and shown whatever they did.
  it('a swap whose every save is refused claims no share change: swap-share-said is absent', async () => {
    h.put.mockReset().mockRejectedValue({ response: { status: 409, data: { message: 'stale' } } });
    await choose('Better gin');
    expect(screen.getByTestId('swap-share')).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByTestId('swap-confirm')));
    const out = await screen.findByTestId('swap-outcomes');
    expect(out).toHaveTextContent('Someone saved Negroni first');
    expect(out).toHaveTextContent('Someone saved Collins first');
    expect(screen.queryByTestId('swap-share-said')).toBeNull();
  });

  it('when only some drinks saved, the share sentence names those drinks and not the refused one', async () => {
    h.put
      .mockReset()
      .mockResolvedValueOnce({ data: { versionId: 'n', version: 2, lines: [] } })
      .mockRejectedValueOnce({ response: { status: 409, data: { message: 'stale' } } });
    await choose('Better gin');
    await act(async () => fireEvent.click(screen.getByTestId('swap-confirm')));
    const said = await screen.findByTestId('swap-share-said');
    expect(said).toHaveTextContent('Usable share kept for Better gin on Negroni: Gin 95%.');
    expect(said).not.toHaveTextContent('Collins');
  });

  it('Clear says the same of the saved drinks only', async () => {
    h.put
      .mockReset()
      .mockResolvedValueOnce({ data: { versionId: 'n', version: 2, lines: [] } })
      .mockRejectedValueOnce({ response: { status: 409, data: { message: 'stale' } } });
    await choose('Better gin');
    fireEvent.click(within(screen.getByTestId('swap-share')).getByRole('radio', { name: /Clear it/ }));
    await act(async () => fireEvent.click(screen.getByTestId('swap-confirm')));
    expect(await screen.findByTestId('swap-share-said')).toHaveTextContent(
      'Usable share cleared on the swapped lines of Negroni (Gin 95%); Better gin is counted whole until one is set.',
    );
  });

  it('staff are offered nothing', () => {
    mount(false);
    expect(screen.queryByTestId('swap-open')).toBeNull();
  });

  it('reads how a good is counted from its unit', () => {
    expect(['ml', 'l', 'bottle', 'keg'].map(familyOf)).toEqual(['ml10', 'ml10', 'ml10', 'ml10']);
    expect(['mg', 'g', 'kg'].map(familyOf)).toEqual(['mg', 'mg', 'mg']);
    expect(['each', 'case', null].map(familyOf)).toEqual(['each_milli', 'each_milli', 'each_milli']);
  });
});

// r110 drinks-4: the hold's first window (the save itself in flight) and the room the held button keeps.
describe('Confirm holds while a swap is saving, and keeps its words (r110 drinks-4)', () => {
  it('Confirm is off from the first click until the save answers, before any read is asked for', async () => {
    await choose('Better gin');
    const confirm = () => screen.getByTestId('swap-confirm') as HTMLButtonElement;
    const words = confirm().textContent;
    let release: (v: unknown) => void = () => {};
    const held = new Promise((r) => (release = r));
    h.put.mockReset().mockImplementation(async () => {
      await held;
      return { data: { versionId: 'new', version: 2, lines: [] } };
    });
    const gets = h.get.mock.calls.length;
    await act(async () => fireEvent.click(confirm()));
    await waitFor(() => expect(h.put).toHaveBeenCalled());
    expect(h.get.mock.calls.length).toBe(gets);
    expect(confirm()).toBeDisabled();
    expect(confirm().textContent).toBe(words);
    const puts = h.put.mock.calls.length;
    fireEvent.click(confirm());
    expect(h.put.mock.calls.length).toBe(puts);
    await act(async () => release(null));
    await waitFor(() => expect(confirm()).not.toBeDisabled());
  });
});

describe('replace a good in dishes too, from the drawer (r110 inventory g4)', () => {
  const GIN = { id: 'i-gin', name: 'House gin', kind: 'spirit', uom: 'bottle', bottleSizeMl: 700 };
  let qc: QueryClient;
  function open() {
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <SwapSheet initialFrom={GIN} onClose={vi.fn()} />
      </QueryClientProvider>,
    );
  }
  async function to(name: string) {
    open();
    await screen.findByTestId('swap-dishes');
    fireEvent.click(screen.getByText(`pick ${name}`));
    return screen.findByTestId('swap-plan');
  }
  beforeEach(() => {
    uses = answer([]);
    dishes = [{ dishId: 'd-tart', name: 'Gin tart' }];
  });

  it('opens with the drawer’s good chosen and names the dishes that use it', async () => {
    open();
    expect(screen.getByTestId('swap-from')).toHaveTextContent('Swap out House gin');
    expect(await screen.findByTestId('swap-dishes')).toHaveTextContent('1 dish uses it.');
  });

  it('previews a dish through the dish cost-preview route, and saves it with one PUT: the version read, only the good changed', async () => {
    const plan = await to('Better gin');
    await waitFor(() => expect(plan).toHaveTextContent('Gin tart: cost a serve ₺2,55 -> ₺2,91'));
    // The drinks side's usable-share choice (r112) replaced the per-line "keeps usable" words; a dish line asks it too.
    expect(screen.getByTestId('swap-share')).toHaveTextContent('Gin 90% usable: Keep it for the new good Clear it');
    expect(h.post.mock.calls.map(([u]) => u)).toEqual([`/recipes/${RID}/dishes/d-tart/cost-preview`, `/recipes/${RID}/dishes/d-tart/cost-preview`]);
    expect(screen.getByTestId('swap-confirm')).toHaveTextContent('Swap in 1 dish');
    const spy = vi.spyOn(qc, 'invalidateQueries');
    await confirmWhenRead();
    await waitFor(() => expect(h.put).toHaveBeenCalledTimes(1));
    const [url, body] = h.put.mock.calls[0];
    expect(url).toBe(`/recipes/${RID}/dishes/d-tart`);
    expect(JSON.stringify(body)).toBe(
      JSON.stringify({
        expectedVersionId: 'v-d-tart',
        yieldServes: 8,
        method: 'Bake.',
        glass: null,
        garnish: 'Mint',
        lines: [
          { role: 'stocked', inventoryId: 'i-flour', label: 'Flour', qty: 200, unit: 'g', componentId: null, usablePct: null },
          { role: 'stocked', inventoryId: 'i-gin2', label: 'Gin', qty: 30, unit: 'ml', componentId: null, usablePct: 90 },
        ],
      }),
    );
    expect(await screen.findByTestId('swap-outcomes')).toHaveTextContent('Gin tart: saved, House gin swapped for Better gin.');
    const keys = spy.mock.calls.map(([f]) => JSON.stringify((f as { queryKey: unknown }).queryKey));
    expect(keys).toEqual(expect.arrayContaining([JSON.stringify(['inventory', 'item', RID]), JSON.stringify(['recipes', RID, 'dishes'])]));
  });

  it('a saved swap marks the list’s use counts stale, so "Not in any recipe" is asked again (r111)', async () => {
    await to('Better gin');
    await waitFor(() => expect(screen.getByTestId('swap-confirm')).toHaveTextContent('Swap in 1 dish'));
    const spy = vi.spyOn(qc, 'invalidateQueries');
    await confirmWhenRead();
    await waitFor(() => expect(h.put).toHaveBeenCalledTimes(1));
    await screen.findByTestId('swap-outcomes');
    const keys = spy.mock.calls.map(([f]) => JSON.stringify((f as { queryKey?: unknown }).queryKey));
    expect(keys).toContain(JSON.stringify(['inventory', 'use-counts', RID]));
  });

  it('a dish line measured another way than the new good is refused, and never sent', async () => {
    const plan = await to('Limes');
    expect(plan).toHaveTextContent('Gin tart: not swapped: counted in pieces');
    expect(screen.getByTestId('swap-confirm')).toBeDisabled();
    expect(h.post).not.toHaveBeenCalled();
  });

  it('someone saving the dish first is said, and the dish is left as it is', async () => {
    h.put.mockReset().mockRejectedValueOnce({ response: { status: 409, data: { message: 'stale' } } });
    await to('Better gin');
    await confirmWhenRead();
    expect(await screen.findByTestId('swap-outcomes')).toHaveTextContent('Someone saved Gin tart first; open it to swap this good.');
  });

  it('a dish with a made line says its cost could not be previewed; one whose recipe could not be read is named and never sent', async () => {
    dishes = [{ dishId: 'd-tart', name: 'Gin tart' }, { dishId: 'd-gone', name: 'Gin jelly' }];
    dishRecipe = { 'd-tart': dishAnswer('d-tart', 'Gin tart', [...tartLines(), dishLine({ role: 'made', inventoryId: null, componentId: 'd-syrup', label: 'Syrup', qtyEntered: 20, unitCode: 'ml', usablePct: null, baseUnit: 'ml10' })]) };
    const plan = await to('Better gin');
    expect(screen.getByTestId('swap-dishes')).toHaveTextContent('1 dish uses it. Gin jelly: the recipe could not be read, so it is not changed.');
    await waitFor(() => expect(plan).toHaveTextContent('Gin tart: its cost could not be previewed'));
    await confirmWhenRead();
    await waitFor(() => expect(h.put).toHaveBeenCalledTimes(1));
    expect(h.put.mock.calls[0][1].lines[2]).toEqual({ role: 'made', inventoryId: null, label: 'Syrup', qty: 20, unit: 'ml', componentId: 'd-syrup', usablePct: null });
  });

  it('a plan line whose cost cannot be previewed is named before Confirm, Confirm still saves it, and the outcome says its cost is not read (r112)', async () => {
    dishRecipe = { 'd-tart': dishAnswer('d-tart', 'Gin tart', [...tartLines(), dishLine({ role: 'made', inventoryId: null, componentId: 'd-syrup', label: 'Syrup', qtyEntered: 20, unitCode: 'ml', usablePct: null, baseUnit: 'ml10' })]) };
    const plan = await to('Better gin');
    await waitFor(() => expect(plan).toHaveTextContent('Gin tart: its cost could not be previewed'));
    expect(screen.getByTestId('swap-unpreviewed')).toHaveTextContent('Gin tart: its cost after the swap could not be previewed. Confirm still saves it');
    expect(screen.getByTestId('swap-confirm')).not.toBeDisabled();
    await confirmWhenRead();
    await waitFor(() => expect(h.put).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId('swap-outcomes')).toHaveTextContent('Gin tart: saved, House gin swapped for Better gin. Its cost after the swap is not read.');
  });

  it('Confirm waits until every cost preview has answered, so a save never skips the unread note (r112)', async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    const post = h.post.getMockImplementation()!;
    h.post.mockImplementation(async (url: string, body: never) => (await held, post(url, body)));
    const plan = await to('Better gin');
    expect(plan).toHaveTextContent('reading its cost');
    expect(screen.getByTestId('swap-confirm')).toBeDisabled();
    fireEvent.click(screen.getByTestId('swap-confirm'));
    expect(h.put).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(plan).toHaveTextContent('Gin tart: cost a serve'));
    expect(screen.getByTestId('swap-confirm')).not.toBeDisabled();
  });

  it('a priced plan line carries no warning and no unread words', async () => {
    const plan = await to('Better gin');
    await waitFor(() => expect(plan).toHaveTextContent('Gin tart: cost a serve'));
    expect(screen.queryByTestId('swap-unpreviewed')).toBeNull();
    await confirmWhenRead();
    const out = await screen.findByTestId('swap-outcomes');
    expect(out).not.toHaveTextContent('not read');
  });

  it('the dishes are still offered when the drinks could not be read', async () => {
    h.get.mockImplementation(async (url: string) => {
      if (url === '/settings/currency') return { data: { restaurantId: RID, code: 'TRY', country: 'TR', readable: true, reason: null, statedAt: null } };
      if (url.includes('loose-lines')) throw new Error('down');
      if (url.endsWith('/dishes')) return { data: { dishes } };
      return { data: dishRecipe['d-tart'] };
    });
    const plan = await to('Better gin');
    expect(screen.getByRole('alert')).toHaveTextContent('Which drinks use House gin could not be read just now.');
    expect(plan).toHaveTextContent('Gin tart:');
  });

  it('a failed read of which dishes use it is said, never "none"', async () => {
    h.get.mockImplementation(async (url: string) => {
      if (url === '/settings/currency') return { data: { restaurantId: RID, code: 'TRY', country: 'TR', readable: true, reason: null, statedAt: null } };
      if (url.includes('loose-lines')) return { data: uses };
      throw new Error('down');
    });
    open();
    expect(await screen.findByTestId('swap-dishes')).toHaveTextContent('Which dishes use House gin could not be read just now; none is changed here.');
  });
});
