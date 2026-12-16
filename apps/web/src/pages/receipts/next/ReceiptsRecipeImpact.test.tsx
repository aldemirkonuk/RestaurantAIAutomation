/**
 * Which drinks' cost sealing a paper moves (r114 invoices-r114-4, the web half
 * of r113-3a). The server's words only; a 403 renders nothing; no motion.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { RecipeImpact } from '../../../services/api/documents';

const api = vi.hoisted(() => ({ impact: vi.fn(), rid: 'rest-A' }));
vi.mock('./useReceiptsNextData', () => ({ useActiveRestaurantId: () => api.rid }));
vi.mock('../../../services/api/documents', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../../services/api/documents')>();
  return { ...mod, documentsApi: { ...mod.documentsApi, recipeImpact: api.impact } };
});

import { RECIPE_IMPACT_RESERVE, RecipeImpactNote } from './ReceiptsRecipeImpact';

const SCOPE = 'Drinks whose current recipe names a good on this paper. A drink that uses the good only through a house-made mix is not listed here.';
const drink = (over: Partial<RecipeImpact['drinks'][number]>) => ({
  cocktailId: 'c1', name: 'Negroni', goods: ['g1'], before: 2.1, after: 2.4, change: 0.3,
  sentence: 'Negroni: a serve goes from 2.10 to 2.40 (+0.30).', ...over,
});
const answer = (over: Partial<RecipeImpact> = {}): RecipeImpact => ({
  drinks: [], held: [], sentence: "No drink's current recipe uses a good on this paper.", scope: SCOPE, ...over,
});

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = () => (
    <QueryClientProvider client={client}>
      <RecipeImpactNote docId="doc-1" />
    </QueryClientProvider>
  );
  const r = render(ui());
  return { ...r, again: () => r.rerender(ui()) };
}

beforeEach(() => {
  api.impact.mockReset();
  api.rid = 'rest-A';
});

describe('what a paper says it moves', () => {
  it('[REVERT-FAILS] a body without the lists draws nothing for them and keeps the page up', async () => {
    api.impact.mockResolvedValue({ items: [] } as unknown as RecipeImpact);
    mount();
    await waitFor(() => expect(api.impact).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('recipe-impact').querySelectorAll('li').length).toBe(0));
    expect(screen.getByTestId('recipe-impact')).toBeInTheDocument();
  });

  it('asks for this paper and shows a moved drink in the server words, after the server sentence', async () => {
    api.impact.mockResolvedValue(
      answer({ drinks: [drink({})], sentence: 'Sealing this paper moves the cost a serve of 1 of the 1 drink that use its goods.' }),
    );
    mount();
    await screen.findByText('Negroni: a serve goes from 2.10 to 2.40 (+0.30).');
    expect(api.impact).toHaveBeenCalledWith('doc-1');
    const box = screen.getByTestId('recipe-impact');
    const ps = [...box.querySelectorAll('p, li')].map((n) => n.textContent);
    expect(ps).toEqual([
      'Sealing this paper moves the cost a serve of 1 of the 1 drink that use its goods.',
      'Negroni: a serve goes from 2.10 to 2.40 (+0.30).',
      SCOPE,
    ]);
  });

  it('an unmoved drink is shown as the server says it, with no figure of the page own', async () => {
    api.impact.mockResolvedValue(
      answer({
        drinks: [drink({ after: 2.1, change: 0, sentence: 'Negroni: a serve costs 2.10 before and after; this paper does not move it.' })],
        sentence: 'Sealing this paper moves the cost a serve of 0 of the 1 drink that use its goods.',
      }),
    );
    mount();
    await screen.findByText('Negroni: a serve costs 2.10 before and after; this paper does not move it.');
    expect(screen.getByTestId('recipe-impact').textContent).not.toMatch(/0\.00|\+0\.30/);
  });

  it('a held good: the drink sentence, then the held why, then scope', async () => {
    const why = 'House gin: its price on this paper is not final, so verifying leaves its cost where it is.';
    api.impact.mockResolvedValue(
      answer({
        drinks: [drink({ after: null, change: null, sentence: 'Negroni: this paper leaves the cost of a good in it where it is, so the move is not said.' })],
        held: [{ inventoryId: 'g1', why }],
        sentence: 'Sealing this paper moves the cost a serve of 0 of the 1 drink that use its goods.',
      }),
    );
    mount();
    await screen.findByText(why);
    const ps = [...screen.getByTestId('recipe-impact').querySelectorAll('p, li')].map((n) => n.textContent);
    expect(ps.slice(1)).toEqual([
      'Negroni: this paper leaves the cost of a good in it where it is, so the move is not said.',
      why,
      SCOPE,
    ]);
  });

  it('empty: the server sentence and the scope, no list', async () => {
    api.impact.mockResolvedValue(answer());
    mount();
    await screen.findByText("No drink's current recipe uses a good on this paper.");
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByText(SCOPE)).toBeTruthy();
  });
});

describe('whose house', () => {
  it('a house switch reads again: the key names the house, so another house never serves this one', async () => {
    api.impact.mockResolvedValue(answer());
    const { again } = mount();
    await waitFor(() => expect(api.impact).toHaveBeenCalledTimes(1));
    api.rid = 'rest-B';
    again();
    await waitFor(() => expect(api.impact).toHaveBeenCalledTimes(2));
  });
});

describe('when it cannot be said', () => {
  const fail = (status: number, message?: string) =>
    Object.assign(new Error(message ?? `Request failed with status code ${status}`), {
      isAxiosError: true,
      response: { status, data: message ? { message } : {} },
    });

  it('a 403 renders nothing at all', async () => {
    api.impact.mockRejectedValue(fail(403, 'Owners and managers only.'));
    const { container } = mount();
    await waitFor(() => expect(api.impact).toHaveBeenCalled());
    await waitFor(() => expect(container.innerHTML).toBe(''));
  });

  it('any other failure says the server words', async () => {
    const msg = "The paper's goods could not be read (timeout), so which drinks this paper moves is not said.";
    api.impact.mockRejectedValue(fail(500, msg));
    mount();
    const s = await screen.findByRole('status');
    expect(s.textContent).toBe(msg);
  });
});

describe('the reserve (MOTION: no shift without a job)', () => {
  it('holds the common answer: a sentence, two drinks and a scope line are 4 lines, about 84 px, not 36', () => {
    // 3 lines at 11.5 px + 1 at 10.5 px, line-height 1.5, plus two 4 px gaps.
    const need = Math.round(3 * 11.5 * 1.5 + 10.5 * 1.5 + 8);
    expect(need).toBeLessThanOrEqual(RECIPE_IMPACT_RESERVE);
    expect(RECIPE_IMPACT_RESERVE).toBe(84);
  });
});

describe('motion (ADR 0112)', () => {
  it('holds its height while it reads and moves nothing, under reduced motion too', async () => {
    const mm = vi.spyOn(window, 'matchMedia').mockImplementation(
      (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
    );
    const animate = vi.fn();
    (Element.prototype as unknown as { animate: unknown }).animate = animate;
    let done: (v: RecipeImpact) => void = () => {};
    api.impact.mockReturnValue(new Promise((r) => { done = r; }));
    mount();
    const box = screen.getByTestId('recipe-impact');
    expect(box.style.minHeight).toBe(`${RECIPE_IMPACT_RESERVE}px`);
    expect(box.getAttribute('aria-busy')).toBe('true');
    done(answer({ drinks: [drink({})] }));
    await screen.findByText('Negroni: a serve goes from 2.10 to 2.40 (+0.30).');
    expect(box.getAttribute('aria-busy')).toBeNull();
    expect(animate).not.toHaveBeenCalled();
    for (const el of [box, ...box.querySelectorAll('*')] as HTMLElement[]) {
      expect(el.style.transition).toBe('');
      expect(el.style.animation).toBe('');
    }
    mm.mockRestore();
  });
});
