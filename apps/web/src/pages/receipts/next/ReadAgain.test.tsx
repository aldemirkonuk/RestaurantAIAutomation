/** Read again: only on an unread paper, once per press, and each answer in the gateway's words. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ProcurementDocument } from '../../../services/api/documents';
import { ReadAgain, isUnreadPaper, nothingWasRead } from './ReadAgain';

const post = vi.hoisted(() => vi.fn());
vi.mock('../../../services/api/client', () => ({ apiClient: { post } }));
const invalidated = vi.fn();

function mount(unread = true) {
  const qc = new QueryClient();
  qc.invalidateQueries = invalidated;
  return render(
    <QueryClientProvider client={qc}>
      <ReadAgain documentId="d1" unread={unread} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  post.mockReset();
  invalidated.mockReset();
});

describe('isUnreadPaper', () => {
  const p = { doc_type: 'unknown', status: 'needs_review', extraction_confidence: 0 } as ProcurementDocument;
  it('is the gateway’s own test', () => {
    expect(isUnreadPaper(p)).toBe(true);
    expect(isUnreadPaper({ ...p, status: 'received' })).toBe(true);
    expect(isUnreadPaper({ ...p, extraction_confidence: null })).toBe(false);
    expect(isUnreadPaper({ ...p, extraction_confidence: 0.2 })).toBe(false);
    expect(isUnreadPaper({ ...p, doc_type: 'invoice' })).toBe(false);
    expect(isUnreadPaper({ ...p, status: 'verified' })).toBe(false);
  });
});

describe('nothingWasRead', () => {
  const empty = { doc_type: 'invoice', status: 'needs_review', doc_number: null, doc_date: null, total: null } as ProcurementDocument;
  it('needs no line and no figure at all', () => {
    expect(nothingWasRead(empty, 0, true)).toBe(true);
    expect(nothingWasRead(empty, 1, true)).toBe(false);
    expect(nothingWasRead({ ...empty, total: 40 }, 0, true)).toBe(false);
    expect(nothingWasRead({ ...empty, doc_number: 'SYN-1' }, 0, true)).toBe(false);
    expect(nothingWasRead({ ...empty, doc_type: 'statement' }, 0, true)).toBe(false);
  });
  it('is not claimed while the lines are unknown, or while a total may be withheld', () => {
    expect(nothingWasRead(empty, undefined, true)).toBe(false);
    expect(nothingWasRead(empty, 0, false)).toBe(false);
  });
});

describe('ReadAgain', () => {
  it('draws nothing on a paper that was read', () => {
    mount(false);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is busy while the reader works, sends one request, then says it is read', async () => {
    let answer!: (v: unknown) => void;
    post.mockReturnValue(new Promise((r) => (answer = r)));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    const busy = screen.getByRole('button', { name: 'Reading…' });
    // Still focusable, so a keyboard person keeps their place; it takes no second press.
    expect(busy).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(busy);
    expect(post).toHaveBeenCalledTimes(1);
    answer({ data: { documentId: 'd1', duplicate: false } });
    expect(await screen.findByText(/It is read now\./)).toHaveAttribute('role', 'status');
    expect(screen.queryByRole('button')).toBeNull();
    expect(invalidated).toHaveBeenCalledWith({ queryKey: ['receipts-next'] });
  });

  it('says why the reader refused, and can be pressed again', async () => {
    const words = 'The reader is switched off right now. The paper is kept; it can be read again later.';
    post.mockRejectedValue({ response: { status: 503, data: { message: words } } });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(screen.queryByText(/read now/)).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Read again' })).toBeEnabled());
  });

  it('names the other paper when the same invoice is already on file', async () => {
    post.mockResolvedValue({ data: { documentId: 'd1', duplicate: false, duplicateOf: { documentId: 'd0', docNumber: 'SYN1', reason: 'SYNTHETIC already on file as SYN1.' } } });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    expect(await screen.findByText(/already on file as SYN1/)).toHaveAttribute('role', 'status');
  });
});
