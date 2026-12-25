import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { PressAct } from './PressAct';
import { useKeptNotice } from './useKeptNotice';

function Page({ read }: { read: () => Promise<string> }) {
  const q = useQuery({ queryKey: ['x'], queryFn: read, retry: false });
  const unread = useKeptNotice(q.isError ? 'could not be read' : null, () => q.refetch({ throwOnError: true }));
  return (
    <>
      {unread.notice && (
        <div role="alert">
          {unread.notice}
          <PressAct onAct={unread.again}>Try again</PressAct>
        </div>
      )}
      <p>{q.data}</p>
    </>
  );
}

it('keeps the notice and its busy button up while a page that never answered is read again, and goes on an answer', async () => {
  const read = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('no'));
  let settle!: { yes: (v: string) => void; no: (e: Error) => void };
  read.mockImplementation(() => new Promise((yes, no) => { settle = { yes, no }; }));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page read={read} />
    </QueryClientProvider>,
  );
  const button = await screen.findByRole('button', { name: 'Try again' });

  fireEvent.click(button);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  await new Promise((r) => setTimeout(r, 20));
  expect(button).toBeInTheDocument();
  expect(button).toHaveAttribute('data-state', 'busy');

  settle.no(new Error('still no'));
  await waitFor(() => expect(button).toHaveAttribute('data-state', 'failed'));
  await new Promise((r) => setTimeout(r, 20));
  expect(button).toBeInTheDocument();

  fireEvent.click(button);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  settle.yes('the week');
  expect(await screen.findByText('the week')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});
