/**
 * A delivery without an order (ported to /inventory 2026-10-31): a save whose
 * outcome is unknown (5xx, or no answer) may be sent again, because it goes
 * under the same batch and row keys and the gateway books a key once. The next
 * receipt goes under a new batch. A refused save (4xx) keeps the plain retry
 * text.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const persist = vi.hoisted(() => vi.fn());
const batches = vi.hoisted(() => ({ n: 0 }));
vi.mock('../../lib/menuScannerPersistence', () => ({
  persistBatchToInventory: persist,
  newBatchId: () => `batch-${++batches.n}`,
}));
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { restaurantId: 'r1' }, activeRestaurantId: 'r1' }),
}));
vi.mock('../../hooks/queries', () => ({ useWines: () => ({ data: [], isFetching: false }) }));
vi.mock('../../hooks/queries/useProviderQueries', () => ({ useProviders: () => ({ data: [] }) }));
vi.mock('../../hooks/useStorageLocations', () => ({ useStorageLocations: () => ({ locations: [] }) }));

import { ManualReceiptWorkspace } from './ManualReceiptWorkspace';

function axiosLike(over: Record<string, unknown>) {
  return Object.assign(new Error('Request failed'), { isAxiosError: true, ...over });
}

function addLine() {
  fireEvent.click(screen.getByRole('button', { name: 'Wine not in the library' }));
  fireEvent.change(screen.getByPlaceholderText('Wine name *'), { target: { value: 'Barolo' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
}

function draw() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(qc, 'invalidateQueries');
  render(
    <QueryClientProvider client={qc}>
      <ManualReceiptWorkspace isOpen onClose={() => {}} />
    </QueryClientProvider>,
  );
  addLine();
  return { invalidate, save: () => screen.getByRole('button', { name: /^Record 1 bottle$/ }) as HTMLButtonElement };
}

beforeEach(() => {
  persist.mockReset();
});

describe('ManualReceiptWorkspace save failures', () => {
  for (const [label, err] of [
    ['a 5xx', axiosLike({ response: { status: 502, data: { message: 'Bad gateway' } } })],
    ['no answer', axiosLike({ request: {} })],
  ] as const) {
    it(`after ${label} says the outcome is unknown, re-reads the book, and saves again under the same keys`, async () => {
      persist.mockRejectedValueOnce(err);
      const { invalidate, save } = draw();
      await act(async () => {
        fireEvent.click(save());
      });
      expect(screen.getByText(/couldn't tell whether this receipt was recorded\..*not counted twice/)).toBeTruthy();
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['inventory'] });
      persist.mockResolvedValueOnce({ added: [{ index: 0 }], stockAdded: [], reactivated: [], provisional: [], failed: [] });
      await act(async () => {
        fireEvent.click(save());
      });
      expect(persist).toHaveBeenCalledTimes(2);
      const sent = persist.mock.calls.map(([, options]) => options.batch);
      expect(sent[0].rowKeys).toHaveLength(1);
      expect(sent[1]).toEqual(sent[0]);

      // Recorded, so the workspace closed: the next receipt is another batch.
      persist.mockResolvedValueOnce({ added: [{ index: 0 }], stockAdded: [], reactivated: [], provisional: [], failed: [] });
      addLine();
      await act(async () => {
        fireEvent.click(save());
      });
      expect(persist.mock.calls[2][1].batch.id).not.toBe(sent[0].id);
    });
  }

  it('after a refusal (4xx) keeps the plain text and lets the person fix it and save again', async () => {
    persist.mockRejectedValueOnce(axiosLike({ response: { status: 422, data: { message: 'Quantity is required.' } } }));
    const { invalidate, save } = draw();
    await act(async () => {
      fireEvent.click(save());
    });
    expect(screen.getByText('Quantity is required.')).toBeTruthy();
    expect(screen.queryByText(/couldn't tell whether/)).toBeNull();
    expect(invalidate).not.toHaveBeenCalled();
    expect(save().disabled).toBe(false);
  });
});
