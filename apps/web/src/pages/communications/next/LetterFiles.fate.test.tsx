/**
 * r115 mail-gap g5: a file on a letter that arrived says where it went, and opens the paper in
 * Receipts. The words are the stored outcome's; an unknown or missing one says nothing.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../services/api/client', () => ({ apiClient: { get: vi.fn() } }));

import { LetterFiles } from './LetterFiles';
import type { MailFileFate } from './mail-format';

const show = (fate: Partial<MailFileFate> | null | undefined) =>
  render(
    <MemoryRouter>
      <LetterFiles
        files={[{
          id: 'f1', filename: 'invoice.pdf', mimeType: 'application/pdf', sizeBytes: 10, removedAt: null,
          fate: fate ? { state: 'pending', documentId: null, documentRead: true, reason: null, ...fate } : fate,
        }]}
      />
    </MemoryRouter>,
  );

describe('where a file went', () => {
  it.each<[string, Partial<MailFileFate>]>([
    ['Waiting to be read', { state: 'pending' }],
    ['Not a paper, so it is not in Receipts', { state: 'not_a_document' }],
    ['Not filed: The file could not be read.', { state: 'failed', reason: 'The file could not be read.' }],
    ['Not filed', { state: 'failed', reason: ' ' }],
    ['Older than Receipts reads', { state: 'backlog' }],
    ['Filed before, and the paper is not in Receipts now', { state: 'ingested' }],
    ['Filed before, and the paper is not in Receipts now', { state: 'duplicate' }],
    ['Filed in Receipts. The paper could not be read just now', { state: 'ingested', documentRead: false }],
  ])('says "%s", with nothing to open', (words, fate) => {
    show(fate);
    expect(screen.getByTestId('letter-file-fate').textContent).toBe(words);
    expect(screen.queryByTestId('letter-file-paper')).toBeNull();
  });

  it.each([
    ['ingested', 'In Receipts'],
    ['duplicate', 'Already in Receipts'],
  ])('%s: the paper opens in Receipts, on a 44 px target below 768 px', (state, words) => {
    show({ state, documentId: 'doc 1' });
    expect(screen.getByTestId('letter-file-fate')).toHaveTextContent(`${words}Open the paper`);
    const act = screen.getByRole('link', { name: 'Open the paper of invoice.pdf in Receipts' });
    expect(act).toHaveAttribute('href', '/receipts?doc=doc%201');
    expect(act.className.split(/\s+/)).toContain('max-md:min-h-[44px]');
  });

  it.each([
    ['an unknown state', { state: 'held' }],
    ['a file the house sent', null],
    ['an older gateway', undefined],
  ])('%s says nothing, and the file still opens', (_, fate) => {
    show(fate);
    expect(screen.queryByTestId('letter-file-fate')).toBeNull();
    expect(screen.getByTestId('letter-file-open')).toBeInTheDocument();
  });
});
