// r114 invoices-7: one PDF of several papers, cut into its papers. Owners and managers only.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { apiClient } from '../../../services/api/client';
import { SPLIT_WAIT_PER_PART_MS, SplitPaperAction, defaultCuts, paperNumberOf, rangesFromCuts } from './SplitSheet';

const auth = vi.hoisted(() => ({ role: 'owner' as string }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: 'rest-A', activeRole: auth.role, user: null }),
}));

/** Five pages: INV-101 on 1-2, page 3 prints no number, INV-102 on 4-5. */
const gate = vi.hoisted(() => ({ hold: null as Promise<void> | null }));
const TEXTS = ['Invoice No: INV-101 page 1', 'Invoice No: INV-101 page 2', 'Terms and conditions', 'Invoice No: INV-102', 'INVOICE INV-102 cont.'];
const fakePdf = {
  numPages: TEXTS.length,
  getPage: async (n: number) => ({
    getTextContent: async () => {
      if (n === TEXTS.length && gate.hold) await gate.hold;
      return { items: [{ str: TEXTS[n - 1] }] };
    },
    getViewport: () => ({ width: 96, height: 124 }),
    render: () => ({ promise: Promise.resolve() }),
  }),
};
vi.mock('../../../components/documents/OriginalBoxedPage', () => ({
  loadPdfjs: async () => ({ getDocument: () => ({ promise: Promise.resolve(fakePdf) }) }),
}));

const PDF = { imageUrl: 'https://files.test/bundle.pdf', content_type: 'application/pdf', filename: 'bundle.pdf' };
let reduced = false;
let post: MockInstance;
let animate: ReturnType<typeof vi.fn>;

beforeEach(() => {
  auth.role = 'owner';
  gate.hold = null;
  reduced = false;
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: reduced && q.includes('reduce'),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  animate = vi.fn();
  (HTMLElement.prototype as unknown as { animate: unknown }).animate = animate;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  post = vi.spyOn(apiClient, 'post');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate;
});

async function openSheet(onDone = vi.fn()) {
  render(<SplitPaperAction docId="d1" original={PDF} onDone={onDone} />);
  fireEvent.click(screen.getByRole('button', { name: 'Split into papers' }));
  await screen.findByRole('button', { name: 'Cut after page 4' });
  // The default cut lands once every page's text is read.
  await waitFor(() => expect(screen.getByRole('button', { name: 'Cut after page 3' }).getAttribute('aria-pressed')).toBe('true'));
  return onDone;
}

describe('the cuts make the ranges', () => {
  it('a cut k sits between page k and k + 1; repeats and out-of-range cuts are ignored', () => {
    expect(rangesFromCuts(5, [2])).toEqual([{ from: 1, to: 2 }, { from: 3, to: 5 }]);
    expect(rangesFromCuts(5, [4, 1, 4, 0, 5, 9])).toEqual([{ from: 1, to: 1 }, { from: 2, to: 4 }, { from: 5, to: 5 }]);
    expect(rangesFromCuts(3, [])).toEqual([{ from: 1, to: 3 }]);
  });

  it('the default cuts sit where the printed invoice number changes; a page with none stays with the one before', () => {
    expect(TEXTS.map(paperNumberOf)).toEqual(['INV-101', 'INV-101', null, 'INV-102', 'INV-102']);
    expect(defaultCuts(['INV-101', 'INV-101', null, 'INV-102', 'INV-102'])).toEqual([3]);
    expect(defaultCuts([null, 'A-1', 'A-1', 'B-2', null, 'C-3'])).toEqual([3, 5]);
    expect(defaultCuts([null, null])).toEqual([]);
  });
});

describe('the split sheet', () => {
  it('sends the ranges the cuts make, and says each part in words', async () => {
    post.mockResolvedValue({
      data: {
        ok: true,
        parentId: 'd1',
        parentSuperseded: true,
        parts: [
          { from: 1, to: 1, documentId: 'c1', alreadyOnFile: false, error: null },
          { from: 2, to: 3, documentId: 'c2', alreadyOnFile: true, error: null },
          { from: 4, to: 5, documentId: 'c3', alreadyOnFile: false, error: null },
        ],
      },
    });
    const onDone = await openSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Cut after page 1' }));
    expect(screen.getByTestId('split-ranges').textContent).toBe('3 papers: Page 1; Pages 2 to 3; Pages 4 to 5.');
    fireEvent.click(screen.getByRole('button', { name: 'Split into 3 papers' }));
    await screen.findByText('Split into 3 papers. This one is replaced by them.');
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]).toEqual([
      '/procurement/documents/d1/split',
      { ranges: [{ from: 1, to: 1 }, { from: 2, to: 3 }, { from: 4, to: 5 }] },
      { timeout: 3 * SPLIT_WAIT_PER_PART_MS },
    ]);
    const said = screen.getByTestId('split-said');
    expect(Array.from(said.querySelectorAll('li')).map((li) => li.textContent)).toEqual([
      'Page 1: filed as its own paper.',
      'Pages 2 to 3: already on file as a paper.',
      'Pages 4 to 5: filed as its own paper.',
    ]);
    expect(said.getAttribute('aria-live')).toBe('polite');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  });

  it('a refusal is said verbatim, with any part the server reports', async () => {
    const message = 'The papers were filed, and this one was checked or paid while it was being split, so it was left as it was.';
    post.mockRejectedValue(
      Object.assign(new Error('x'), {
        response: { status: 409, data: { message, parts: [{ from: 1, to: 3, documentId: null, alreadyOnFile: false, error: 'the intake filed no paper' }] } },
      }),
    );
    const onDone = await openSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Split into 2 papers' }));
    await screen.findByText(message);
    expect(screen.getByText('Pages 1 to 3: the intake filed no paper')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByTestId('split-sheet')).toBeNull());
    expect(onDone).not.toHaveBeenCalled();
  });

  it('with no answer it says the papers may still be filing, never that nothing happened', async () => {
    post.mockRejectedValue(Object.assign(new Error('timeout'), { code: 'ECONNABORTED', request: {} }));
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Split into 2 papers' }));
    await screen.findByText(/No answer came back\. The papers may still be filing/);
  });

  it('a cut set while the pages are still being read is kept, not replaced by the default cuts', async () => {
    let release = () => {};
    gate.hold = new Promise<void>((r) => {
      release = r;
    });
    render(<SplitPaperAction docId="d1" original={PDF} onDone={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Split into papers' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cut after page 1' }));
    await act(async () => {
      release();
      await gate.hold;
    });
    await waitFor(() => expect(screen.getByTestId('split-ranges').textContent).toBe('2 papers: Page 1; Pages 2 to 5.'));
    expect(screen.getByRole('button', { name: 'Cut after page 3' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('with no cut it stays one paper and cannot be sent', async () => {
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Cut after page 3' }));
    expect(screen.getByTestId('split-ranges').textContent).toBe('No cut yet: this stays one paper.');
    expect(screen.getByRole('button', { name: 'Split' })).toHaveProperty('disabled', true);
  });

  it.each(['staff', 'bartender', ''])('a %s role is offered no split', (role) => {
    auth.role = role;
    render(<SplitPaperAction docId="d1" original={PDF} onDone={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Split into papers' })).toBeNull();
  });

  it('a photo, or a paper with no stored file, is offered no split', () => {
    const { rerender } = render(<SplitPaperAction docId="d1" original={{ imageUrl: 'https://files.test/a.jpg', content_type: 'image/jpeg', filename: 'a.jpg' }} onDone={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Split into papers' })).toBeNull();
    rerender(<SplitPaperAction docId="d1" original={{ imageUrl: null, content_type: 'application/pdf' }} onDone={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Split into papers' })).toBeNull();
  });
});

describe('motion (ADR 0112, rc-split-sheet)', () => {
  it('is the shared Sheet: a modal dialog that enters once and leaves on Close', async () => {
    await openSheet();
    const dialog = screen.getByRole('dialog');
    expect(dialog.contains(screen.getByTestId('split-sheet'))).toBe(true);
    expect(dialog.getAttribute('aria-label')).toMatch(/^Split into papers\./);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.instances[0]).not.toBe(screen.getByTestId('split-sheet'));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByTestId('split-sheet')).toBeNull());
  });

  it('while a split is being sent, Close and Esc leave the sheet open', async () => {
    let answer: (v: unknown) => void = () => {};
    post.mockReturnValue(new Promise((r) => (answer = r)));
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Split into 2 papers' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.getByTestId('split-sheet')).toBeTruthy();
    await act(async () => answer({ data: { parts: [] } }));
  });

  it('under reduced motion nothing animates, not even a fade', async () => {
    reduced = true;
    await openSheet();
    expect(animate).not.toHaveBeenCalled();
    const sheet = screen.getByTestId('split-sheet');
    for (const el of [sheet, ...Array.from(sheet.querySelectorAll<HTMLElement>('*'))]) {
      expect(el.style.transition).toBe('');
      expect(el.style.animation).toBe('');
    }
  });
});
