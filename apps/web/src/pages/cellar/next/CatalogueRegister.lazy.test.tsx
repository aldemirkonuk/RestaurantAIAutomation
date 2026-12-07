/**
 * r113 drinks-g7: the cocktail register is its own file. /wines, /beer and /whiskey never ask for it; /cocktails draws it
 * through a held room and says so when its file cannot load (ADR 0020).
 */
import { Suspense } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CatalogueRegister, { COCKTAILS_LOAD_FAILED } from './CatalogueRegister';

const loaded = vi.hoisted(() => ({ n: 0, fail: false }));

vi.mock('./CocktailRegister', () => {
  loaded.n += 1;
  if (loaded.fail) throw new Error('chunk gone');
  return { default: () => <div data-testid="cocktail-register-stub" /> };
});
vi.mock('./useCellarNextData', () => ({
  useRegister: () => ({ data: null, loading: false }),
  useRowRecord: () => ({ data: null, loading: false }),
}));

const data = { registers: null, registersLoading: false } as never;
const at = (id: string) =>
  render(
    <MemoryRouter>
      <Suspense fallback={null}>
        <CatalogueRegister id={id as never} data={data} />
      </Suspense>
    </MemoryRouter>,
  );

beforeEach(() => {
  loaded.n = 0;
  loaded.fail = false;
});

describe('the cocktail file loads only for cocktails', () => {
  it.each(['wines', 'beer', 'whiskey'])('%s never requests it', async (id) => {
    at(id);
    await new Promise((r) => setTimeout(r, 20));
    expect(loaded.n).toBe(0);
    expect(screen.queryByTestId('catalogue-cocktails')).toBeNull();
  });

  it('cocktails hold their room, then draw the register', async () => {
    at('cocktails');
    expect(screen.getByTestId('cocktails-opening')).toHaveTextContent('Opening the cocktail list');
    await waitFor(() => expect(screen.getByTestId('cocktail-register-stub')).toBeInTheDocument());
    expect(screen.queryByTestId('cocktails-opening')).toBeNull();
    expect(loaded.n).toBe(1);
  });
});
