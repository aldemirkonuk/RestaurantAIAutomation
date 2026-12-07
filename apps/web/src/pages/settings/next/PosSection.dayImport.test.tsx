/**
 * Settings › POS › "Import a day's sales" (r113 invoices-r113-6, DD-r112-45).
 *
 * The gateway route `POST /pos-hub/import/:rid/day` (#2913) is in main. This
 * row is its web door: owner or manager only, a .csv file, the body `{csv}`,
 * and a status line that swaps text with no motion (ADR 0112).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SettingsNextData } from './useSettingsNextData';

const http = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('../../../services/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../services/api/client')>()),
  apiClient: { post: http.post, get: vi.fn(), patch: vi.fn() },
}));

import { PosSection, dayImportLine } from './PosSection';

function mount(over: Partial<Record<string, unknown>> = {}) {
  const data = {
    restaurantId: 'r1',
    canManage: true,
    pos: { status: 'loading', data: null, error: null, reload: vi.fn(), set: vi.fn() },
    prefs: { status: 'loading', data: null, error: null, reload: vi.fn(), set: vi.fn() },
    savePrefs: vi.fn(),
    writer: { busy: null, failed: null, run: vi.fn(), clear: vi.fn() },
    ...over,
  } as unknown as SettingsNextData;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PosSection data={data} />
    </QueryClientProvider>,
  );
}

const CSV = 'date,item,qty,net\n2026-12-01,House red,3,24.00\n';
const pick = () => {
  const input = screen.getByLabelText("Import a day's sales") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File([CSV], 'day.csv', { type: 'text/csv' })] } });
  return input;
};
const status = () => screen.getByTestId('day-import-status');

// Braced: a function returned from beforeEach is run as its cleanup, and mockReset returns the spy.
beforeEach(() => {
  http.post.mockReset();
});

describe("who sees Import a day's sales", () => {
  it('an owner or a manager sees the row, with a .csv file input', () => {
    mount();
    const input = screen.getByLabelText("Import a day's sales") as HTMLInputElement;
    expect(input.type).toBe('file');
    expect(input.accept).toContain('.csv');
    expect(status().getAttribute('aria-live')).toBe('polite');
  });

  it('staff do not see it', () => {
    mount({ canManage: false });
    expect(screen.queryByLabelText("Import a day's sales")).toBeNull();
    expect(screen.queryByText("Import a day's sales")).toBeNull();
  });

  it('nothing is offered with no house open', () => {
    mount({ restaurantId: null });
    expect(screen.queryByLabelText("Import a day's sales")).toBeNull();
  });
});

describe('what is sent and what is said', () => {
  it('posts {csv} (the file text, nothing else) to the house day route', async () => {
    http.post.mockResolvedValue({ data: { said: '1 line, 1 drawn, 0 not matched to a shelf item', zeroRows: 0 } });
    mount();
    pick();
    await waitFor(() => expect(http.post).toHaveBeenCalledTimes(1));
    expect(http.post).toHaveBeenCalledWith('/pos-hub/import/r1/day', { csv: CSV });
    expect(Object.keys(http.post.mock.calls[0][1])).toEqual(['csv']);
  });

  it('success shows the server words verbatim, with no rows-of-0 clause when there are none', async () => {
    http.post.mockResolvedValue({ data: { said: '4 lines, 3 drawn, 1 not matched to a shelf item', zeroRows: 0 } });
    mount();
    pick();
    await waitFor(() => expect(status().textContent).toBe('4 lines, 3 drawn, 1 not matched to a shelf item'));
  });

  it('success names the rows of 0 left out, once', async () => {
    http.post.mockResolvedValue({ data: { said: '2 lines, 2 drawn, 0 not matched to a shelf item', zeroRows: 3 } });
    mount();
    pick();
    await waitFor(() =>
      expect(status().textContent).toBe('2 lines, 2 drawn, 0 not matched to a shelf item · 3 rows with a count of 0 left out'),
    );
  });

  it('a 409 shows the refusal message verbatim', async () => {
    const msg = '2026-12-01 already has checks from the till, and one day never carries both the till’s checks and an imported day.';
    http.post.mockImplementation(async () => {
      throw Object.assign(new Error('Request failed with status code 409'), {
        isAxiosError: true,
        response: { status: 409, data: { message: msg } },
      });
    });
    mount();
    pick();
    await waitFor(() => expect(status().textContent).toBe(msg));
  });

  it('the input is held while the file is being read, and freed after', async () => {
    let answer: (v: unknown) => void = () => {};
    http.post.mockReturnValue(new Promise((r) => { answer = r; }));
    mount();
    const input = pick();
    await waitFor(() => expect(status().textContent).toBe('Reading the file…'));
    expect(input.disabled).toBe(true);
    answer({ data: { said: '1 line, 1 drawn, 0 not matched to a shelf item', zeroRows: 0 } });
    await waitFor(() => expect(input.disabled).toBe(false));
  });
});

describe('the rows-of-0 clause', () => {
  it('is singular for one row', () => {
    expect(dayImportLine({ said: 'x', zeroRows: 1 })).toBe('x · 1 row with a count of 0 left out');
  });
});
