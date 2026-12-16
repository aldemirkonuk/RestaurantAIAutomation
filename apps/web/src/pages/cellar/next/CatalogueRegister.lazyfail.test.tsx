/** r113 drinks-g7: a cocktail file that cannot load says so in its own place (ADR 0020); it is not a blank. */
import { Suspense } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CatalogueRegister, { COCKTAILS_LOAD_FAILED } from './CatalogueRegister';

vi.mock('./CocktailRegister', () => {
  throw new Error('chunk gone');
});
vi.mock('./useCellarNextData', () => ({
  useRegister: () => ({ data: null, loading: false }),
  useRowRecord: () => ({ data: null, loading: false }),
}));

describe('the cocktail file cannot load', () => {
  it('says so, in its own place', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <MemoryRouter>
        <Suspense fallback={null}>
          <CatalogueRegister id="cocktails" data={{ registers: null, registersLoading: false } as never} />
        </Suspense>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(COCKTAILS_LOAD_FAILED));
    expect(screen.queryByTestId('cocktail-register-stub')).toBeNull();
  });
});
