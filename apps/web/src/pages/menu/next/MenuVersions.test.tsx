/**
 * Menus kept (ADR 0193, menu versions; the founder, 2026-09-21, answer 7):
 * every read is kept, the current menu and the last one used are named, a new
 * read carries an optional cadence tag and date, and only an owner or manager
 * is offered the choice of the current menu.
 */
import { openLines } from './openLines.testkit';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  MenuVersions,
  makeCurrentSentence,
  readMenuDate,
  sourceWords,
  versionLabel,
  versionLabels,
} from './MenuVersions';
import { formatMoney } from '../../../lib/currency';

vi.mock('../../../hooks/queries/useHouseCurrencyCode', () => ({ useHouseCurrencyCode: () => 'TRY' }));
/** A price as a lira house writes it: the page routes every price through formatMoney. */
const m = (n: number) => formatMoney(n, 'TRY');

import {
  getMenuPlan,
  getMenuSourceUrl,
  importMenu,
  listMenuVersions,
  makeMenuCurrent,
  readWarningSentence,
  removeFailedRead,
  restoreFailedRead,
  type MenuPlan,
  type MenuVersion,
} from '../../../services/api/menus';

vi.mock('../../../lib/menuPhotos', async () => {
  const actual = await vi.importActual<typeof import('../../../lib/menuPhotos')>('../../../lib/menuPhotos');
  return {
    ...actual,
    // jsdom draws no canvas: the redraw itself is the browser's.
    photoToJpegBase64: vi.fn(async (f: File) => `jpeg:${f.name}`),
    photosToPages: vi.fn(async (fs: File[]) => fs.map((f) => `jpeg:${f.name}`)),
  };
});

vi.mock('../../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/menus')>(
    '../../../services/api/menus',
  );
  return {
    ...actual,
    listMenuVersions: vi.fn(),
    makeMenuCurrent: vi.fn(),
    importMenu: vi.fn(),
    getMenuSourceUrl: vi.fn(),
    getMenuPlan: vi.fn(),
    removeFailedRead: vi.fn(),
    restoreFailedRead: vi.fn(),
  };
});

/** A plan with nothing to hold: the choice goes straight through (ADR 0193 round 3, L13). */
function plan(menuId: string, over: Partial<MenuPlan> = {}): MenuPlan {
  return {
    menuId,
    current: false,
    generatedAt: '2026-09-21T12:00:00Z',
    fingerprint: `fp-${menuId}`,
    lines: [],
    counts: { change: 0, unchanged: 0, held_by_lock: 0, blank_kept: 0, blank_never_priced: 0, not_linked: 0, new_wine: 0 },
    dormantLocks: [],
    namesReadable: true,
    namesReason: null,
    ...over,
  };
}
const mockPlan = vi.mocked(getMenuPlan);

const mockList = vi.mocked(listMenuVersions);
const mockMake = vi.mocked(makeMenuCurrent);
const mockImport = vi.mocked(importMenu);
const mockRemove = vi.mocked(removeFailedRead);
const mockRestore = vi.mocked(restoreFailedRead);

/** A moment on this device's clock, as an ISO string: the page shows local days, so fixtures are local too. */
function local(y: number, m: number, d: number, h: number, mi: number, sec = 0, ms = 0): string {
  return new Date(y, m - 1, d, h, mi, sec, ms).toISOString();
}

function version(over: Partial<MenuVersion> = {}): MenuVersion {
  return {
    menuId: 'm1',
    name: 'Wine List',
    status: 'draft',
    current: false,
    cadence: null,
    menuDate: null,
    menuDatePrecision: null,
    sourceMethod: 'scan',
    source: { kept: true, mime: 'application/pdf', bytes: 1000, failure: null },
    linesExtracted: 42,
    extractedAt: local(2026, 9, 20, 10, 0),
    extractedBy: { userId: 'u1', name: 'Ada' },
    madeCurrentAt: null,
    madeCurrentBy: null,
    retiredAt: null,
    retiredBy: null,
    createdAt: '2026-09-20T10:00:00Z',
    ...over,
  };
}

function mount(canManage: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MenuVersions canManage={canManage} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockList.mockReset();
  mockMake.mockReset();
  mockImport.mockReset();
  mockRemove.mockReset();
  mockRestore.mockReset();
  mockPlan.mockReset();
  mockPlan.mockImplementation(async (id: string) => plan(id));
});

const css = readFileSync(resolve(__dirname, '../../../components/mudavym/drop-zone.css'), 'utf8');

describe('the words the panel uses', () => {
  it('names a menu by its own date, its month, or when it was read, with its cadence', () => {
    expect(versionLabel(version({ menuDate: '2026-10', menuDatePrecision: 'month', cadence: 'monthly' }))).toBe(
      'the 2026-10 menu (monthly)',
    );
    expect(versionLabel(version({ menuDate: '2026-10-15', menuDatePrecision: 'day' }))).toBe('the menu for 2026-10-15');
    expect(versionLabel(version())).toBe('the menu read 2026-09-20 10:00');
    expect(versionLabel(version({ extractedAt: null }))).toBe('a menu read before menus were kept');
  });

  it('names a menu by the day it was read on this clock, not the UTC day, and tells two reads that day apart', () => {
    expect(versionLabel(version({ extractedAt: local(2026, 11, 11, 22, 5) }))).toBe('the menu read 2026-11-11 22:05');
    expect(versionLabel(version({ extractedAt: local(2026, 11, 11, 23, 40) }))).toBe('the menu read 2026-11-11 23:40');
  });

  it('no two kept menus share a name: the minute, then the second, then "(1 of 2)" in the order they were read (menu walk 2026-11-11)', () => {
    const a = version({ menuId: 'a', extractedAt: local(2026, 11, 11, 22, 5, 12) });
    const b = version({ menuId: 'b', extractedAt: local(2026, 11, 11, 22, 5, 41) });
    const c = version({ menuId: 'c', extractedAt: local(2026, 11, 11, 23, 40) });
    const d1 = version({ menuId: 'd1', extractedAt: local(2026, 11, 11, 22, 5, 41, 900) });
    const legacy1 = version({ menuId: 'l1', extractedAt: null, createdAt: '2026-09-01T08:00:00Z' });
    const legacy2 = version({ menuId: 'l2', extractedAt: null, createdAt: '2026-09-02T08:00:00Z' });
    const dated1 = version({ menuId: 'x1', menuDate: '2026-10-15', menuDatePrecision: 'day', extractedAt: local(2026, 10, 14, 9, 0) });
    const dated2 = version({ menuId: 'x2', menuDate: '2026-10-15', menuDatePrecision: 'day', extractedAt: local(2026, 10, 15, 9, 0) });

    // One alone keeps its plain name.
    expect(versionLabels([a, c]).get('c')).toBe('the menu read 2026-11-11 23:40');
    expect(versionLabels([a, c]).get('a')).toBe('the menu read 2026-11-11 22:05');
    // The same minute: the second tells them apart.
    const sameMinute = versionLabels([a, b, c]);
    expect([sameMinute.get('a'), sameMinute.get('b'), sameMinute.get('c')]).toEqual([
      'the menu read 2026-11-11 22:05:12',
      'the menu read 2026-11-11 22:05:41',
      'the menu read 2026-11-11 23:40',
    ]);
    // The same second: counted in the order read, whatever the list order.
    const sameSecond = versionLabels([d1, a, b]);
    expect([sameSecond.get('b'), sameSecond.get('d1'), sameSecond.get('a')]).toEqual([
      'the menu read 2026-11-11 22:05:41 (1 of 2)',
      'the menu read 2026-11-11 22:05:41 (2 of 2)',
      'the menu read 2026-11-11 22:05:12',
    ]);
    // A dated menu read twice says when each was read; menus from before reads were dated say when they were kept.
    const more = versionLabels([dated1, dated2, legacy1, legacy2]);
    expect(more.get('x1')).toBe('the menu for 2026-10-15, read 2026-10-14 09:00:00');
    expect(more.get('x2')).toBe('the menu for 2026-10-15, read 2026-10-15 09:00:00');
    expect(more.get('l1')).toMatch(/^a menu read before menus were kept \(kept 2026-09-0\d \d\d:00:00\)$/);
    expect(more.get('l1')).not.toBe(more.get('l2'));
    // Every name in a list is its own.
    const all = versionLabels([a, b, c, d1, legacy1, legacy2, dated1, dated2]);
    expect(new Set(all.values()).size).toBe(8);
  });

  it('the panel and its Make current buttons use those names', async () => {
    const a = version({ menuId: 'a', extractedAt: local(2026, 11, 11, 22, 5, 12) });
    const b = version({ menuId: 'b', extractedAt: local(2026, 11, 11, 22, 5, 41) });
    mockList.mockResolvedValue({ versions: [a, b], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mount(true);
    expect(await screen.findByRole('button', { name: 'Make the menu read 2026-11-11 22:05:12 current' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Make the menu read 2026-11-11 22:05:41 current' })).toBeInTheDocument();
  });

  it('says why a file was not kept once, even on a row stored with the older lead-in', () => {
    expect(
      sourceWords(version({ source: { kept: false, mime: null, bytes: null, failure: 'the source file was not kept: the file store did not take it' } })),
    ).toBe('file not kept: the file store did not take it');
  });

  it('says what happened to the source, including why it was not kept', () => {
    expect(sourceWords(version())).toBe('PDF kept');
    expect(sourceWords(version({ source: { kept: false, mime: null, bytes: null, failure: 'bucket unavailable' } }))).toBe(
      'file not kept: bucket unavailable',
    );
    expect(sourceWords(version({ sourceMethod: 'manual', source: { kept: false, mime: null, bytes: null, failure: null } }))).toBe(
      'typed in, no file',
    );
  });

  it('a date is a day or a month, and nothing else', () => {
    expect(readMenuDate('')).toEqual({ ok: true, value: undefined, error: null });
    expect(readMenuDate('2026-10').value).toBe('2026-10');
    expect(readMenuDate('2026-10-15').value).toBe('2026-10-15');
    expect(readMenuDate('October').ok).toBe(false);
    expect(readMenuDate('2026-13').ok).toBe(false);
  });

  it('says what making a menu current did, including the flagged and failed lines', () => {
    expect(
      makeCurrentSentence({
        outcome: 'made_current',
        menuId: 'm1',
        previousMenuIds: ['m0'],
        lines: 3,
        priceSync: { changed: 1, stale: 1, not_linked: 1 },
        flagged: 1,
        failed: [{ menuItemId: 'l9', name: 'Barolo', error: 'timeout' }],
      }),
    ).toBe(
      'This is now the current menu: 3 lines, 1 line priced from this menu, 1 line kept a price someone set after this menu was chosen, 1 line not matched to anything on the house\'s list, so no price, 1 line with a blank price, noted on the line so a manager can set it on Inventory. 1 could not be priced: Barolo (timeout).',
    );
  });

  it('names the menu when it is given one, so a sentence under the list says which menu it is about', () => {
    expect(
      makeCurrentSentence(
        { outcome: 'made_current', menuId: 'm1', previousMenuIds: [], lines: 2, priceSync: { changed: 2 }, flagged: 0, failed: [] },
        'the menu read 2026-11-12 01:25:06',
      ),
    ).toBe('The menu read 2026-11-12 01:25:06 is now the current menu: 2 lines, 2 lines priced from this menu.');
  });

  it('says how many kitchen lines stay on the menu and are carried nowhere', () => {
    expect(
      makeCurrentSentence({
        outcome: 'made_current',
        menuId: 'm1',
        previousMenuIds: [],
        lines: 4,
        priceSync: { changed: 3, kitchen_line: 1 },
        flagged: 0,
        failed: [],
      }),
    ).toBe('This is now the current menu: 4 lines, 3 lines priced from this menu, 1 kitchen line, on the menu and carried nowhere.');
  });

  it('ADR 0193 round 3 (L15): a held kind is counted AND named, a returned lock is named, and an outcome the page does not know is still printed', () => {
    const s = makeCurrentSentence({
      outcome: 'made_current',
      menuId: 'm1',
      previousMenuIds: ['m0'],
      lines: 4,
      priceSync: { changed: 2, locked: 1, something_new: 1 },
      flagged: 0,
      failed: [],
      held: [
        { menuItemId: 'l1', name: 'Barolo', kind: 'bottle', lockId: 'k1', lockedPrice: 95, lockedBy: 'u1', lockedAt: local(2026, 9, 1, 12, 0) },
        { menuItemId: 'l2', name: 'Soave', kind: 'glass', lockId: 'k2', lockedPrice: 9, lockedBy: 'u1', lockedAt: local(2026, 9, 1, 12, 0) },
      ],
      returned: [{ menuItemId: 'l1', name: 'Barolo' }],
    }, undefined, undefined, 'TRY');
    expect(s).toBe(
      `This is now the current menu: 4 lines, 2 lines priced from this menu, 1 line at its locked price, 1 something new. Held by a lock, not changed: Barolo (bottle, locked at ${m(95)}); Soave (glass, locked at ${m(9)}). Back on the menu with its lock still holding: Barolo.`,
    );
  });
});

describe('the sentence for each part of a file that was not read (ADR 0213 #17)', () => {
  it('names the pages when they are known, one sentence per warning', () => {
    expect(readWarningSentence({ kind: 'chunk_failed', pages: { first: 13, last: 14 } })).toBe(
      'Pages 13–14 could not be read; send them again.',
    );
    expect(readWarningSentence({ kind: 'chunk_failed', pages: { first: 7, last: 7 } })).toBe(
      'Page 7 could not be read; send it again.',
    );
    expect(readWarningSentence({ kind: 'truncated', pages: { first: 19, last: 20 } })).toBe(
      'Pages 19–20 were cut off partway, so some lines may be missing; send them again as a smaller file.',
    );
    expect(readWarningSentence({ kind: 'page_cap', pages: { first: 121, last: 150 } })).toBe(
      'Pages 121–150 were not read, because only the first 120 pages of a file are read; send them as a file of their own.',
    );
    expect(readWarningSentence({ kind: 'unreadable_reply', pages: { first: 1, last: 10 } })).toBe(
      'Pages 1–10 came back in a form that could not be read; send them again.',
    );
  });

  it('says so plainly when no page range is known, and for a kind it does not know', () => {
    expect(readWarningSentence({ kind: 'truncated', pages: null })).toBe(
      'The reading was cut off partway, so some lines may be missing; send the menu again in smaller files.',
    );
    expect(readWarningSentence({ kind: 'unreadable_reply', pages: null })).toBe(
      'The reading came back in a form that could not be read; send the file again.',
    );
    expect(readWarningSentence({ kind: 'something_new', pages: null })).toBe(
      'Part of this file may not have been read; send it again.',
    );
  });
});

describe('MenuVersions', () => {
  it('a failed read can be taken off the list by an owner or a manager, and is gone when the list is read again (r105 menu-6)', async () => {
    const failed = version({ menuId: 'm-bad', readState: 'failed', readFailure: 'No line could be read from this file.' });
    mockList.mockResolvedValueOnce({ versions: [failed], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mockList.mockResolvedValue({ versions: [], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mockRemove.mockResolvedValue({ menuId: 'm-bad', removed: true });
    mount(true);
    fireEvent.click(await screen.findByTestId('menu-version-remove'));
    await waitFor(() => expect(mockRemove).toHaveBeenCalledWith('m-bad'));
    await waitFor(() => expect(screen.queryByTestId('menu-version-row')).not.toBeInTheDocument());
    // The row is gone with no motion; a polite status says where it went, and goes after 4 s (r106 menu-4).
    expect(await screen.findByTestId('menu-removed-said')).toHaveTextContent('Taken off the list.');
    expect(screen.getByTestId('menu-removed-said')).toHaveAttribute('role', 'status');
  });

  it('the taken-off sentence offers a way back, which puts the failed read back on the list (r107 menu-4)', async () => {
    const failed = version({ menuId: 'm-bad', readState: 'failed', readFailure: 'No line could be read from this file.' });
    mockList.mockResolvedValueOnce({ versions: [failed], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mockList.mockResolvedValueOnce({ versions: [], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mockList.mockResolvedValue({ versions: [failed], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mockRemove.mockResolvedValue({ menuId: 'm-bad', removed: true });
    mockRestore.mockResolvedValue({ menuId: 'm-bad', restored: true });
    mount(true);
    fireEvent.click(await screen.findByTestId('menu-version-remove'));
    // The list is read again and the row leaves; the sentence stands where it was (it remounts in the empty list).
    await waitFor(() => expect(screen.queryByTestId('menu-version-row')).not.toBeInTheDocument());
    fireEvent.click(await screen.findByTestId('menu-removed-restore'));
    await waitFor(() => expect(mockRestore).toHaveBeenCalledWith('m-bad'));
    expect(await screen.findByTestId('menu-restored-said')).toHaveTextContent('Back on the list.');
    expect(screen.queryByTestId('menu-removed-said')).not.toBeInTheDocument();
    expect(await screen.findByTestId('menu-version-row')).toBeInTheDocument();
  });

  it('says the gateway\'s words when the read cannot be put back, and the button to try again stays', async () => {
    const failed = version({ menuId: 'm-bad', readState: 'failed', readFailure: 'No line could be read from this file.' });
    mockList.mockResolvedValueOnce({ versions: [failed], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mockList.mockResolvedValue({ versions: [], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mockRemove.mockResolvedValue({ menuId: 'm-bad', removed: true });
    mockRestore.mockRejectedValueOnce({ response: { status: 503, data: { message: 'The read could not be put back just now. Try again.' } } });
    mockRestore.mockResolvedValue({ menuId: 'm-bad', restored: true });
    mount(true);
    fireEvent.click(await screen.findByTestId('menu-version-remove'));
    // The list is read again and the row leaves; the sentence stands where it was (it remounts in the empty list).
    await waitFor(() => expect(screen.queryByTestId('menu-version-row')).not.toBeInTheDocument());
    fireEvent.click(await screen.findByTestId('menu-removed-restore'));
    const alert = await screen.findByTestId('menu-restore-failed');
    expect(alert).toHaveTextContent(/could not be put back just now/);
    expect(alert).toHaveAttribute('role', 'alert');
    // The read is nowhere else on the page: the way back is still there, and works on the next try.
    fireEvent.click(screen.getByTestId('menu-removed-restore'));
    expect(await screen.findByTestId('menu-restored-said')).toHaveTextContent('Back on the list.');
    expect(screen.queryByTestId('menu-restore-failed')).not.toBeInTheDocument();
  });

  it('a put-back that failed is not taken away by the four-second timer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const failed = version({ menuId: 'm-bad', readState: 'failed', readFailure: 'x' });
      mockList.mockResolvedValueOnce({ versions: [failed], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
      mockList.mockResolvedValue({ versions: [], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
      mockRemove.mockResolvedValue({ menuId: 'm-bad', removed: true });
      mockRestore.mockRejectedValue(new Error('network'));
      mount(true);
      fireEvent.click(await screen.findByTestId('menu-version-remove'));
      await waitFor(() => expect(screen.queryByTestId('menu-version-row')).not.toBeInTheDocument());
      fireEvent.click(await screen.findByTestId('menu-removed-restore'));
      await screen.findByTestId('menu-restore-failed');
      await act(async () => {
        vi.advanceTimersByTime(10_000);
      });
      expect(screen.getByTestId('menu-restore-failed')).toBeInTheDocument();
      expect(screen.getByTestId('menu-removed-restore')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  // r108 menu-2 (DD-r108-59): the way back outlives the 4 s sentence and a reload.
  it('keeps a "Taken off the list (n)" fold with Put back, which puts the read back on the list', async () => {
    const off = version({ menuId: 'm-off', status: 'archived', readState: 'failed', retiredAt: local(2026, 11, 20, 9, 0), retiredBy: { userId: 'u1', name: 'Ada' } });
    mockList.mockResolvedValueOnce({ versions: [], takenOff: [off], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mockList.mockResolvedValue({ versions: [version({ menuId: 'm-off', readState: 'failed' })], takenOff: [], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mockRestore.mockResolvedValue({ menuId: 'm-off', restored: true });
    mount(true);
    const fold = await screen.findByTestId('menu-taken-off');
    expect(within(fold).getByText('Taken off the list (1)')).toBeInTheDocument();
    expect(within(fold).getByTestId('menu-taken-off-row')).toHaveTextContent(/taken off 2026-11-20 by Ada/);
    fireEvent.click(within(fold).getByTestId('menu-taken-off-restore'));
    await waitFor(() => expect(mockRestore).toHaveBeenCalledWith('m-off'));
    expect(await screen.findByTestId('menu-taken-off-said')).toHaveTextContent(/^Back on the list: /);
    expect(await screen.findByTestId('menu-version-row')).toBeInTheDocument();
    expect(screen.queryByTestId('menu-taken-off')).not.toBeInTheDocument();
  });

  it('the fold has no timer: it is still there long after the 4 s sentence', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const off = version({ menuId: 'm-off', status: 'archived', readState: 'failed', retiredAt: local(2026, 11, 20, 9, 0) });
      mockList.mockResolvedValue({ versions: [], takenOff: [off], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
      mount(true);
      await screen.findByTestId('menu-taken-off');
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      expect(screen.getByTestId('menu-taken-off-restore')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('says the gateway\'s words when the fold cannot put a read back, and the row stays', async () => {
    const off = version({ menuId: 'm-off', status: 'archived', readState: 'failed', retiredAt: local(2026, 11, 20, 9, 0) });
    mockList.mockResolvedValue({ versions: [], takenOff: [off], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mockRestore.mockRejectedValue({ response: { status: 409, data: { message: 'This read is no longer off the list, so nothing was put back. Nothing was changed.' } } });
    mount(true);
    fireEvent.click(await screen.findByTestId('menu-taken-off-restore'));
    expect(await screen.findByTestId('menu-taken-off-said')).toHaveTextContent(/no longer off the list/);
    expect(screen.getByTestId('menu-taken-off-row')).toBeInTheDocument();
  });

  it('shows staff no fold, and an older gateway that sends no list shows none', async () => {
    const off = version({ menuId: 'm-off', status: 'archived', readState: 'failed' });
    mockList.mockResolvedValue({ versions: [version()], takenOff: [off], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    const a = mount(false);
    await screen.findByTestId('menu-version-row');
    expect(screen.queryByTestId('menu-taken-off')).not.toBeInTheDocument();
    a.unmount();
    mockList.mockResolvedValue({ versions: [version()], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mount(true);
    await screen.findByTestId('menu-version-row');
    expect(screen.queryByTestId('menu-taken-off')).not.toBeInTheDocument();
  });

  it('offers staff no way back: it is an owner\'s or a manager\'s', async () => {
    const failed = version({ menuId: 'm-bad', readState: 'failed', readFailure: 'x' });
    mockList.mockResolvedValueOnce({ versions: [failed], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mockList.mockResolvedValue({ versions: [], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mockRemove.mockResolvedValue({ menuId: 'm-bad', removed: true });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = (canManage: boolean) => (
      <QueryClientProvider client={client}>
        <MenuVersions canManage={canManage} />
      </QueryClientProvider>
    );
    // A manager takes the read off, which stands the sentence and its button up; the same page then reads as staff.
    const view = render(tree(true));
    fireEvent.click(await screen.findByTestId('menu-version-remove'));
    await waitFor(() => expect(screen.queryByTestId('menu-version-row')).not.toBeInTheDocument());
    expect(await screen.findByTestId('menu-removed-restore')).toBeInTheDocument();
    view.rerender(tree(false));
    expect(screen.getByTestId('menu-removed-said')).toBeInTheDocument();
    expect(screen.queryByTestId('menu-removed-restore')).not.toBeInTheDocument();
  });

  it('the taken-off sentence is gone after four seconds, by a timer and not an animation', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const failed = version({ menuId: 'm-bad', readState: 'failed', readFailure: 'No line could be read from this file.' });
      mockList.mockResolvedValueOnce({ versions: [failed], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
      mockList.mockResolvedValue({ versions: [], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
      mockRemove.mockResolvedValue({ menuId: 'm-bad', removed: true });
      mount(true);
      fireEvent.click(await screen.findByTestId('menu-version-remove'));
      const said = await screen.findByTestId('menu-removed-said');
      // jsdom has no getAnimations, so "not an animation" is asserted on the source and the CSS below.
      expect(said).toHaveAttribute('class', 'cl-said');
      await act(async () => {
        vi.advanceTimersByTime(4100);
      });
      expect(screen.queryByTestId('menu-removed-said')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('the taken-off sentence is a plain status line: no animation or transition on .cl-said, in the markup or any stylesheet the menu page loads (ADR 0112)', () => {
    const src = readFileSync(resolve(__dirname, 'MenuVersions.tsx'), 'utf8');
    expect(src).toMatch(/className="cl-said" style=\{\{ marginTop: 10 \}\} data-testid="menu-removed-said"/);
    // The sheets are the ones the page imports, not a hand-kept list that can drift from it.
    const sheets = new Set<string>();
    for (const page of ['MenuVersions.tsx', 'MenuNext.tsx']) {
      const text = readFileSync(resolve(__dirname, page), 'utf8');
      for (const m of text.matchAll(/^import\s+'(\.[^']+\.css)'/gm)) sheets.add(resolve(__dirname, m[1]));
    }
    expect([...sheets].map((f) => f.split('/').pop()).sort()).toEqual(expect.arrayContaining(['cellar-next.css', 'menu-rows.css', 'menu-settle.css']));
    let seen = 0;
    for (const file of sheets) {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      const rules = [...css.matchAll(/([^{}]*\.cl-said[^{}]*)\{([^}]*)\}/g)];
      seen += rules.length;
      for (const [, selector, body] of rules) expect(`${selector}{${body}}`).not.toMatch(/animation|transition/);
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('a second removal inside the window gets its own four seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const a = version({ menuId: 'm-a', readState: 'failed', readFailure: 'x' });
      const b = version({ menuId: 'm-b', readState: 'failed', readFailure: 'y' });
      const empty = { versions: [], current: null, lastUsed: null, namesReadable: true, namesReason: null };
      mockList.mockResolvedValueOnce({ versions: [a, b], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
      mockList.mockResolvedValueOnce({ versions: [b], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
      mockList.mockResolvedValue(empty as never);
      mockRemove.mockResolvedValue({ menuId: 'x', removed: true });
      mount(true);
      fireEvent.click((await screen.findAllByTestId('menu-version-remove'))[0]);
      await screen.findByTestId('menu-removed-said');
      await act(async () => {
        vi.advanceTimersByTime(3000);
      });
      fireEvent.click(await screen.findByTestId('menu-version-remove'));
      await waitFor(() => expect(mockRemove).toHaveBeenCalledTimes(2));
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      // 5 s after the first, 2 s after the second: still on screen.
      expect(screen.getByTestId('menu-removed-said')).toBeInTheDocument();
      await act(async () => {
        vi.advanceTimersByTime(2200);
      });
      expect(screen.queryByTestId('menu-removed-said')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([404, 409])('a %i on removal reads the list again, so a read gone elsewhere does not stay on screen', async (status) => {
    const failed = version({ menuId: 'm-bad', readState: 'failed', readFailure: 'x' });
    mockList.mockResolvedValueOnce({ versions: [failed], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mockList.mockResolvedValue({ versions: [], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mockRemove.mockRejectedValue({ response: { status, data: { message: 'Not taken off.' } } });
    mount(true);
    fireEvent.click(await screen.findByTestId('menu-version-remove'));
    await waitFor(() => expect(mockRemove).toHaveBeenCalledWith('m-bad'));
    await waitFor(() => expect(mockList.mock.calls.length).toBeGreaterThan(1));
    await waitFor(() => expect(screen.queryByTestId('menu-version-row')).not.toBeInTheDocument());
    // It was not taken off by this click, so no "Taken off the list." is claimed.
    expect(screen.queryByTestId('menu-removed-said')).not.toBeInTheDocument();
  });

  it('staff are not offered it, and a read that did not fail is not either', async () => {
    const failed = version({ menuId: 'm-bad', readState: 'failed', readFailure: 'x' });
    const fine = version({ menuId: 'm-ok' });
    mockList.mockResolvedValue({ versions: [failed, fine], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    const a = mount(false);
    await screen.findAllByTestId('menu-version-row');
    expect(screen.queryByTestId('menu-version-remove')).not.toBeInTheDocument();
    a.unmount();
    mount(true);
    await screen.findAllByTestId('menu-version-row');
    expect(screen.getAllByTestId('menu-version-remove')).toHaveLength(1);
  });

  it('a refusal says the gateway\'s words beside the read, and the read stays', async () => {
    const failed = version({ menuId: 'm-bad', readState: 'failed', readFailure: 'x' });
    mockList.mockResolvedValue({ versions: [failed], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mockRemove.mockRejectedValue({ response: { data: { message: 'Only an owner or a manager can do this.' } } });
    mount(true);
    fireEvent.click(await screen.findByTestId('menu-version-remove'));
    expect(await screen.findByTestId('menu-version-remove-error')).toHaveTextContent('Only an owner or a manager can do this.');
    expect(screen.getByTestId('menu-version-row')).toBeInTheDocument();
  });

  it('a kept menu says which of its pages were not read; one read before warnings were kept says nothing', async () => {
    mockList.mockResolvedValue({
      current: null,
      lastUsed: null,
      versions: [
        version({ menuId: 'm2', readWarnings: [{ kind: 'chunk_failed', pages: { first: 13, last: 14 } }, { kind: 'page_cap', pages: { first: 121, last: 130 } }] }),
        version({ menuId: 'm1', readWarnings: null }),
      ],
    });
    mount(false);
    const rows = await screen.findAllByTestId('menu-version-row');
    const items = rows[0].querySelectorAll('[data-testid="menu-version-warnings"] li');
    expect(Array.from(items).map((li) => li.textContent)).toEqual([
      'Pages 13–14 could not be read; send them again.',
      'Pages 121–130 were not read, because only the first 120 pages of a file are read; send them as a file of their own.',
    ]);
    expect(rows[1].querySelector('[data-testid="menu-version-warnings"]')).toBeNull();
  });

  it('ADR 0358 D2: the kept file opens for an owner or a manager; staff are told it was kept, with no link', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [version({ menuId: 'm2' })] });
    const { unmount } = mount(false);
    const row = (await screen.findAllByTestId('menu-version-row'))[0];
    await openLines(row);
    expect(row).toHaveTextContent('PDF kept');
    expect(screen.queryByRole('button', { name: 'Open PDF' })).not.toBeInTheDocument();
    unmount();
    mount(true);
    await openLines();
    expect(screen.getByRole('button', { name: 'Open PDF' })).toBeInTheDocument();
  });

  it('a read that kept a menu with missing pages says which, under its result', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mockImport.mockResolvedValue({
      menuId: 'm9',
      itemsExtracted: 30,
      submissionsCreated: 0,
      items: [],
      warnings: [{ kind: 'truncated', pages: { first: 19, last: 20 } }],
    });
    mount(false);
    const file = new File(['%PDF'], 'menu.pdf', { type: 'application/pdf' });
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    expect(await screen.findByTestId('menu-read-warnings')).toHaveTextContent(
      'Pages 19–20 were cut off partway, so some lines may be missing; send them again as a smaller file.',
    );
  });

  it('a read refused for finding no line says the gateway\'s sentence and the pages that failed', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mockImport.mockRejectedValue({
      response: {
        status: 422,
        data: {
          message: 'No line could be read from this file, so no menu was kept. Try a clearer photo or the PDF itself.',
          warnings: [{ kind: 'chunk_failed', pages: { first: 1, last: 10 } }],
        },
      },
    });
    mount(true);
    const file = new File(['%PDF'], 'menu.pdf', { type: 'application/pdf' });
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    expect(await screen.findByTestId('menu-read-error')).toHaveTextContent(
      'The menu was not read: No line could be read from this file, so no menu was kept. Try a clearer photo or the PDF itself.',
    );
    expect(screen.getByTestId('menu-read-error').textContent).not.toMatch(/\.\.$/);
    expect(screen.getByTestId('menu-read-error-warnings')).toHaveTextContent('Pages 1–10 could not be read; send them again.');
    expect(screen.queryByTestId('menu-read-result')).not.toBeInTheDocument();
  });

  it('names the current menu and the last one used, and lists every kept menu', async () => {
    mockList.mockResolvedValue({
      current: version({ menuId: 'm2', status: 'active', current: true, madeCurrentAt: local(2026, 9, 1, 12, 0), madeCurrentBy: { userId: 'u2', name: 'Bo' } }),
      lastUsed: version({ menuId: 'm1', status: 'archived', retiredAt: local(2026, 9, 1, 12, 0) }),
      versions: [
        version({ menuId: 'm3' }),
        version({ menuId: 'm2', status: 'active', current: true, madeCurrentAt: local(2026, 9, 1, 12, 0), madeCurrentBy: { userId: 'u2', name: 'Bo' } }),
        version({ menuId: 'm1', status: 'archived', retiredAt: local(2026, 9, 1, 12, 0) }),
      ],
    });
    mount(true);
    expect(await screen.findByTestId('menu-versions-standing')).toHaveTextContent(
      // Three menus read at the same moment are told apart, here as in the list.
      'Current: the menu read 2026-09-20 10:00:00 (2 of 3). Last one used: the menu read 2026-09-20 10:00:00 (1 of 3).',
    );
    const rows = screen.getAllByTestId('menu-version-row');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent('current since 2026-09-01, chosen by Bo');
    expect(rows[2]).toHaveTextContent('last one used, used until 2026-09-01');
    // The others offer "Make current"; the current menu offers a carry only when prices are left (own tests below).
    expect(screen.getAllByRole('button', { name: /^Make .* current$/ })).toHaveLength(2);
    expect(within(rows[1]).queryByRole('button', { name: /carry|current/i })).toBeNull();
  });

  it('a failed read of the kept menus says so -- not "none kept"', async () => {
    mockList.mockRejectedValue(new Error('timeout'));
    mount(true);
    expect(await screen.findByTestId('menu-versions-error')).toHaveTextContent('The menus could not be read just now. Try again.');
    expect(screen.queryByText('No menu has been read yet.')).not.toBeInTheDocument();
  });

  it('an unreachable gateway on the kept menus is said in words, not as "Network Error"', async () => {
    mockList.mockRejectedValue(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
    mount(true);
    const said = await screen.findByTestId('menu-versions-error');
    expect(said).toHaveTextContent('could not be read: Mudavym could not be reached just now.');
    expect(said.textContent).not.toContain('Network Error');
  });

  it('a failed read keeps the database words out of the sentence, under Details, and Retry reads again', async () => {
    mockList.mockRejectedValueOnce({
      response: {
        status: 500,
        data: { message: 'The menus could not be read just now. Try again.', detail: "The house's menus could not be read: column restaurant_menus.read_warnings does not exist" },
      },
    });
    mount(true);
    const box = await screen.findByTestId('menu-versions-error');
    expect(screen.getByRole('alert')).toHaveTextContent(/^The menus could not be read just now\. Try again\.$/);
    expect(screen.getByRole('alert')).not.toHaveTextContent(/column|read_warnings/);
    // The cause is in the page, folded closed, under "Details".
    expect(screen.getByTestId('menu-versions-details-cue')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('menu-versions-error-detail')).toHaveTextContent('restaurant_menus.read_warnings does not exist');
    expect(box.querySelector('[data-open="false"]')).not.toBeNull();
    fireEvent.click(screen.getByTestId('menu-versions-details-cue'));
    expect(screen.getByTestId('menu-versions-details-cue')).toHaveAttribute('aria-expanded', 'true');
    // Retry asks again.
    mockList.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(1));
  });

  it('Retry is a 48 px button and the fold motion stops under reduced motion', () => {
    expect(css).toMatch(/\.cl-btn\.mdv-retry\s*\{[^}]*min-height: 48px/);
    expect(css).not.toMatch(/transition:\s*all/);
    expect(css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'))).toMatch(/\.cl-btn\.mdv-retry,[^{]*\{\s*transition: none/);
  });

  it('a manager makes a kept menu current, and is told what it did', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [version()] });
    mockMake.mockResolvedValue({
      outcome: 'made_current',
      menuId: 'm1',
      previousMenuIds: [],
      lines: 42,
      priceSync: { changed: 40 },
      flagged: 2,
      failed: [],
    });
    mount(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Make the menu read 2026-09-20 10:00 current' }));
    // The plan comes first (L13); nothing is chosen until the person confirms it.
    expect(await screen.findByTestId('menu-plan')).toBeInTheDocument();
    expect(mockMake).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Make it current' }));
    await waitFor(() => expect(mockMake).toHaveBeenCalledWith('m1', 'fp-m1'));
    // Named, and said under the list it is about (menu walk 2026-11-12).
    expect(await screen.findByTestId('menu-list-choice-said')).toHaveTextContent(
      /^The menu read 2026-09-20 10:00 is now the current menu: 42 lines, 40 lines priced from this menu, 2 lines with a blank price, noted on the line/,
    );
  });

  it('a cut-off carry is finished from the current menu\'s own row, and the sentence says what it carried', async () => {
    const current = version({ menuId: 'm2', status: 'active', current: true, madeCurrentAt: '2026-09-01T00:00:00Z' });
    mockList.mockResolvedValue({ current, lastUsed: null, versions: [current] });
    mockPlan.mockImplementation(async (id: string) => plan(id, { current: true, counts: { ...plan(id).counts, change: 2 } }));
    mockMake.mockResolvedValue({
      outcome: 'already_current',
      menuId: 'm2',
      previousMenuIds: [],
      lines: 5,
      priceSync: { changed: 2, stale: 1, unchanged: 2 },
      flagged: 0,
      failed: [{ menuItemId: 'l3', name: 'Barolo', error: 'timeout' }],
    });
    mount(true);
    fireEvent.click(await screen.findByRole('button', { name: /^Finish carrying 2 prices of / }));
    expect(await screen.findByTestId('menu-plan')).toBeInTheDocument();
    expect(mockMake).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Finish carrying 2 prices' }));
    await waitFor(() => expect(mockMake).toHaveBeenCalledWith('m2', 'fp-m2'));
    expect(await screen.findByText(/That menu was already the current one\. 2 lines had not reached the house's prices and were carried now\. 1 line kept its price/)).toBeInTheDocument();
    expect(screen.getByText(/1 could not be priced: Barolo \(timeout\)\./)).toBeInTheDocument();
  });

  it('a re-carry that wrote or failed nothing says "Nothing changed" only when it had no lines', () => {
    const base = { menuId: 'm2', previousMenuIds: [], flagged: 0, failed: [] };
    expect(makeCurrentSentence({ ...base, outcome: 'already_current', lines: 0, priceSync: {} })).toBe(
      'That menu was already the current one. Nothing changed.',
    );
    expect(makeCurrentSentence({ ...base, outcome: 'already_current', lines: 3, priceSync: { unchanged: 3 } })).toBe(
      'That menu was already the current one. No line was carried.',
    );
  });

  it('the current row says "Finish carrying N prices" when N are left, counting changes and new wines, and a click opens the plan', async () => {
    const current = version({ menuId: 'm2', status: 'active', current: true, madeCurrentAt: '2026-09-01T00:00:00Z' });
    mockList.mockResolvedValue({ current, lastUsed: null, versions: [current] });
    mockPlan.mockImplementation(async (id: string) => plan(id, { current: true, counts: { ...plan(id).counts, change: 2, new_wine: 1 } }));
    mount(true);
    const btn = await screen.findByRole('button', { name: /^Finish carrying 3 prices of / });
    expect(btn).toHaveTextContent('Finish carrying 3 prices');
    fireEvent.click(btn);
    expect(await screen.findByTestId('menu-plan')).toBeInTheDocument();
    expect(mockMake).not.toHaveBeenCalled();
  });

  it('the current row offers nothing when no price is left to carry', async () => {
    const current = version({ menuId: 'm2', status: 'active', current: true, madeCurrentAt: '2026-09-01T00:00:00Z' });
    mockList.mockResolvedValue({ current, lastUsed: null, versions: [current] });
    mockPlan.mockImplementation(async (id: string) => plan(id, { current: true }));
    mount(true);
    await waitFor(() => expect(mockPlan).toHaveBeenCalledWith('m2'));
    const row = await screen.findByTestId('menu-version-row');
    expect(within(row).queryByRole('button', { name: /carry|current/i })).toBeNull();
  });

  it('a failed read of what is left says so, and offers no button', async () => {
    const current = version({ menuId: 'm2', status: 'active', current: true, madeCurrentAt: '2026-09-01T00:00:00Z' });
    mockList.mockResolvedValue({ current, lastUsed: null, versions: [current] });
    mockPlan.mockRejectedValue(new Error('network down'));
    mount(true);
    expect(await screen.findByText(/What is left to carry could not be read \(network down\)/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Finish carrying/ })).toBeNull();
  });

  it('staff see every kept menu but are offered no choice of the current one', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [version()] });
    mount(false);
    expect(await screen.findAllByTestId('menu-version-row')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /current$/ })).not.toBeInTheDocument();
  });

  it('reading a menu sends only the labels given, keeps it, and then offers the choice', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mockImport.mockResolvedValue({
      menuId: 'm9',
      current: false,
      itemsExtracted: 12,
      submissionsCreated: 0,
      items: [],
      source: { kept: true, failure: null },
    });
    mockMake.mockResolvedValue({ outcome: 'made_current', menuId: 'm9', previousMenuIds: [], lines: 12, priceSync: { changed: 12 }, flagged: 0, failed: [] });
    mount(true);
    const file = new File(['name,bottle_price\nOpus,60\n'], 'menu.csv', { type: 'text/csv' });
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [file] } });
    fireEvent.change(screen.getByLabelText('How often it changes'), { target: { value: 'monthly' } });
    fireEvent.change(screen.getByLabelText('Menu date'), { target: { value: '2026-10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    await waitFor(() =>
      expect(mockImport).toHaveBeenCalledWith(
        'csv',
        { csvContent: 'name,bottle_price\nOpus,60\n' },
        expect.objectContaining({ cadence: 'monthly', menuDate: '2026-10' }),
      ),
    );
    expect(await screen.findByTestId('menu-read-result')).toHaveTextContent(
      'Read 12 lines and kept this menu. It is not the current menu, and no price has changed.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Make this the current menu' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Make it current' }));
    await waitFor(() => expect(mockMake).toHaveBeenCalledWith('m9', 'fp-m9'));
    expect(await screen.findByTestId('menu-choice-said')).toHaveTextContent('This is now the current menu: 12 lines');
    // Browser walk 2026-11-12: the read no longer says it is not current, nor offers the choice again.
    expect(screen.getByTestId('menu-read-result')).toHaveTextContent('Read 12 lines and kept this menu. It is the current menu.');
    expect(screen.getByTestId('menu-read-result')).not.toHaveTextContent('no price has changed');
    expect(screen.queryByRole('button', { name: 'Make this the current menu' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep it, not current' })).not.toBeInTheDocument();
  });

  it('a read chosen here, then replaced from the list, stops saying it is current (browser walk 2026-11-12)', async () => {
    const other = version({ menuId: 'm2', extractedAt: local(2026, 9, 19, 9, 0) });
    let current: MenuVersion | null = null;
    mockList.mockImplementation(async () => ({ current, lastUsed: null, versions: [other] }));
    mockImport.mockResolvedValue({ menuId: 'm9', current: false, itemsExtracted: 12, submissionsCreated: 0, items: [] });
    mockMake.mockImplementation(async (id: string) => {
      current = version({ menuId: id, current: true });
      return { outcome: 'made_current', menuId: id, previousMenuIds: [], lines: 1, priceSync: { changed: 1 }, flagged: 0, failed: [] };
    });
    mount(true);
    const file = new File(['name,bottle_price\nOpus,60\n'], 'menu.csv', { type: 'text/csv' });
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Make this the current menu' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Make it current' }));
    await waitFor(() => expect(screen.getByTestId('menu-read-result')).toHaveTextContent('It is the current menu.'));
    // Now the other kept menu is chosen from the list.
    fireEvent.click(await screen.findByRole('button', { name: /^Make the menu read .* current$/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Make it current' }));
    await waitFor(() => expect(mockMake).toHaveBeenLastCalledWith('m2', 'fp-m2'));
    await waitFor(() =>
      expect(screen.getByTestId('menu-read-result')).toHaveTextContent('It is no longer the current menu: another was chosen.'),
    );
    expect(screen.queryByTestId('menu-choice-said')).not.toBeInTheDocument();
    // The list's sentence names its menu and stands with the list, not under the
    // read form's line about the other read (menu walk 2026-11-12).
    const listSaid = screen.getByTestId('menu-list-choice-said');
    expect(listSaid).toHaveTextContent(/^The menu read .* is now the current menu: 1 line/);
    expect(screen.queryByText(/^This is now the current menu/)).not.toBeInTheDocument();
    // The house keeps menus, so its list stands above the read form.
    expect(
      listSaid.compareDocumentPosition(screen.getByTestId('menu-read-result')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByTestId('menu-versions-standing').compareDocumentPosition(listSaid) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByTestId('menu-read-result')).not.toContainElement(listSaid);
  });

  it('says under the result which prices a file read left blank, and why', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mockImport.mockResolvedValue({
      menuId: 'm9',
      itemsExtracted: 1,
      submissionsCreated: 0,
      items: [],
      notes: [
        { row: 2, reason: 'two_readings', field: 'bottle_price', raw: '1.250' },
        { row: 3, reason: 'cell_error', field: 'by_glass_price', raw: '#N/A' },
        { row: 4, reason: 'negative', field: 'bottle_price', raw: '-45' },
        { row: 5, reason: 'more_cells_than_header', raw: 'Kalecik,12,50,60' },
        { row: 6, reason: 'unclosed_quote' },
      ],
    });
    mount(false);
    const file = new File(['x'], 'menu.csv', { type: 'text/csv' });
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    const notes = await screen.findByTestId('menu-read-notes');
    expect(notes).toHaveTextContent('Line 2: the bottle price "1.250" reads two ways, so it was left blank.');
    expect(notes).toHaveTextContent('Line 3: the glass price is a spreadsheet error (#N/A), so it was left blank.');
    expect(notes).toHaveTextContent('Line 4: the bottle price "-45" is below zero, so it was left blank.');
    expect(notes).toHaveTextContent('Line 5 has more cells than the header, so its prices were left blank.');
    expect(notes).toHaveTextContent('Line 6 opens a quote that never closes, so that line was read on its own.');
  });

  it('an untagged read sends no cadence and no date -- never a default', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mockImport.mockResolvedValue({ menuId: 'm9', itemsExtracted: 1, submissionsCreated: 0, items: [] });
    mount(false);
    const file = new File(['%PDF'], 'menu.pdf', { type: 'application/pdf' });
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    await waitFor(() => expect(mockImport).toHaveBeenCalled());
    expect(mockImport.mock.calls[0][0]).toBe('scan');
    const { onReading, onUploadProgress, onReadProgress, ...sent } = mockImport.mock.calls[0][2] ?? {};
    expect(typeof onReading).toBe('function');
    expect(typeof onUploadProgress).toBe('function');
    expect(typeof onReadProgress).toBe('function');
    expect(sent).toEqual({});
    expect(await screen.findByText(/An owner or a manager chooses whether it becomes the current menu/)).toBeInTheDocument();
  });

  it('a read shows Sending with a bar that never goes back, then Kept once the server has it (r102 menu-motion-2)', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    let finish: (v: never) => void = () => {};
    let labelsSeen: { onUploadProgress?: (n: number | null) => void; onReading?: (id: string) => void } = {};
    mockImport.mockImplementation((_m, _d, labels) => {
      labelsSeen = labels as typeof labelsSeen;
      return new Promise((resolve) => { finish = resolve as never; });
    });
    const { container } = mount(false);
    const file = new File(['%PDF'], 'menu.pdf', { type: 'application/pdf' });
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    await waitFor(() => expect(mockImport).toHaveBeenCalled());
    act(() => { labelsSeen.onUploadProgress?.(0.6); });
    act(() => { labelsSeen.onUploadProgress?.(0.3); });
    const bar = () => container.querySelector('.mdv-drop__bar i') as HTMLElement;
    expect(bar().style.transform).toBe('scaleX(0.6)');
    expect(container.querySelector('.mdv-drop__dots')).toBeNull();
    act(() => { labelsSeen.onReading?.('m9'); });
    expect(container.querySelector('.mdv-drop__bar')).toBeNull();
    expect(container.querySelector('.mdv-drop__dots')).not.toBeNull();
    finish({ menuId: 'm9', itemsExtracted: 0, submissionsCreated: 0, items: [] } as never);
  });

  it('a CSV whose upload is complete is Reading, not Sending on a full bar, until the reply comes (r103 review)', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    let finish: (v: never) => void = () => {};
    let labelsSeen: { onUploadProgress?: (n: number | null) => void } = {};
    mockImport.mockImplementation((_m, _d, labels) => {
      labelsSeen = labels as typeof labelsSeen;
      return new Promise((resolve) => { finish = resolve as never; });
    });
    const { container } = mount(false);
    const file = new File(['name,bottle_price\nOpus,60\n'], 'menu.csv', { type: 'text/csv' });
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    await waitFor(() => expect(mockImport).toHaveBeenCalled());
    act(() => { labelsSeen.onUploadProgress?.(0.5); });
    expect(container.querySelector('.mdv-drop__reading')).toHaveTextContent(/^Sending/);
    act(() => { labelsSeen.onUploadProgress?.(1); });
    expect(container.querySelector('.mdv-drop__bar')).toBeNull();
    expect(container.querySelector('.mdv-drop__dots')).not.toBeNull();
    expect(container.querySelector('.mdv-drop__reading')).toHaveTextContent(/^Reading/);
    finish({ menuId: 'm9', itemsExtracted: 0, submissionsCreated: 0, items: [] } as never);
  });

  it('a read that WAITS on the spend record says the gateway\'s reason', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mockImport.mockRejectedValue({
      response: {
        status: 503,
        data: { message: "This restaurant's AI spend record could not be read, so the menu read is waiting: nothing was sent to the model and nothing was charged." },
      },
    });
    mount(true);
    const file = new File(['%PDF'], 'menu.pdf', { type: 'application/pdf' });
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    expect(await screen.findByTestId('menu-read-error')).toHaveTextContent(/the menu read is waiting: nothing was sent/);
  });
});

// r102 menu-func-2 / menu-critic-3: the sentence for a cut-off carry finished, and the settle.
describe('makeCurrentSentence -- a finished carry, and the result row settles', () => {
  const base = { menuId: 'm1', previousMenuIds: [], madeCurrentAt: null, priceSync: {}, flagged: 0, failed: [], held: [], returned: [] };

  it('says a menu already current that carried nothing changed nothing, and one that carried lines says so', async () => {
    const { makeCurrentSentence } = await import('./MenuVersions');
    expect(makeCurrentSentence({ ...base, outcome: 'already_current', lines: 0 } as never)).toBe('That menu was already the current one. Nothing changed.');
    expect(makeCurrentSentence({ ...base, outcome: 'already_current', lines: 3, priceSync: { changed: 3 } } as never)).toBe(
      "That menu was already the current one. 3 lines had not reached the house's prices and were carried now.",
    );
  });

  it('never says a line was carried when its price was set by hand after the choice', async () => {
    const { makeCurrentSentence } = await import('./MenuVersions');
    expect(makeCurrentSentence({ ...base, outcome: 'already_current', lines: 2, priceSync: { stale: 2 } } as never)).toBe(
      'That menu was already the current one. No line was carried. 2 lines kept their price, set by hand after this menu was chosen or held by a lock.',
    );
    expect(makeCurrentSentence({ ...base, outcome: 'already_current', lines: 3, priceSync: { changed: 1, stale: 1, locked: 1 } } as never)).toBe(
      "That menu was already the current one. 1 line had not reached the house's prices and was carried now. 2 lines kept their price, set by hand after this menu was chosen or held by a lock.",
    );
  });

  it('a carry that cut off again is never said as settled: failed, held, unpriced and flagged lines are told (r103 review)', async () => {
    const { makeCurrentSentence } = await import('./MenuVersions');
    const failed = [{ name: 'Opus One', error: 'the house could not be reached' }, { name: 'Barolo', error: 'timed out' }];
    const said = makeCurrentSentence({ ...base, outcome: 'already_current', lines: 2, priceSync: { failed: 2 }, failed } as never);
    expect(said).toBe(
      'That menu was already the current one. No line was carried. 2 could not be priced: Opus One (the house could not be reached); Barolo (timed out).',
    );
    // A count with no names is still a count.
    expect(makeCurrentSentence({ ...base, outcome: 'already_current', lines: 2, priceSync: { failed: 2 } } as never)).toContain('2 could not be priced.');
    const held = [{ name: 'Barolo', kind: 'bottle', lockedPrice: 80 }];
    const rest = makeCurrentSentence({ ...base, outcome: 'already_current', lines: 4, priceSync: { changed: 1, no_price: 1, not_linked: 2 }, flagged: 1, held } as never);
    // The held price is said as 80.00 and the outcomes by their counts; the nouns and the money style
    // (a currency note after the amount) are the shared ones (formatMoney, oneNounFor), so only the facts are pinned.
    expect(rest).toMatch(/Held by a lock, not changed: Barolo \(bottle, locked at 80\.00[^)]*\)*\./);
    expect(rest).toMatch(/Also: 1 (line )?with no price.*2 (lines )?not matched.*so no price.*1 flagged for a blank price\./);
    // The sentence that was already right is unchanged.
    expect(makeCurrentSentence({ ...base, outcome: 'already_current', lines: 2, priceSync: { stale: 2 } } as never)).not.toContain('Also');
  });

  it('the sentence a choice from the kept list says settles too, not only the one under a fresh read', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const src = readFileSync(resolve(__dirname, 'MenuVersions.tsx'), 'utf8');
    expect(src).toMatch(/className="cl-said mdv-settle"[^>]*data-testid="menu-list-choice-said"/);
  });

  it('the settle is the house settle, 320 ms, never a new 280 ms, and stops for reduced motion', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const css = readFileSync(resolve(__dirname, 'menu-settle.css'), 'utf8');
    expect(css).toMatch(/\.mdv-settle\s*\{[^}]*animation: mdv-settle var\(--dur-settle\)/);
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/280ms/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\.mdv-settle\s*\{\s*animation: none/);
  });
});

describe('a read in the background, several photos, the same file again (founder 2026-11-07)', () => {
  const photo = (n: string) => new File(['x'], n, { type: 'image/jpeg' });

  it('several photos go up as ONE menu, each redrawn as a JPEG page, in the order chosen', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mockImport.mockResolvedValue({ menuId: 'm7', current: false, pages: 3, itemsExtracted: 30, submissionsCreated: 0, items: [] });
    mount(true);
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [photo('p1.jpg'), photo('p2.jpg'), photo('p3.jpg')] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read these 3 pages as one menu' }));
    await waitFor(() => expect(mockImport).toHaveBeenCalledTimes(1));
    expect(mockImport.mock.calls[0][0]).toBe('scan');
    expect(mockImport.mock.calls[0][1]).toEqual({ images: ['jpeg:p1.jpg', 'jpeg:p2.jpg', 'jpeg:p3.jpg'] });
    expect(await screen.findByTestId('menu-read-result')).toHaveTextContent('Read 30 lines from 3 pages and kept this menu.');
  });

  it('a page turned and moved on the strip goes up in the new order with its turn following it', async () => {
    const menuPhotos = await import('../../../lib/menuPhotos');
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mockImport.mockResolvedValue({ menuId: 'm9', current: false, pages: 3, itemsExtracted: 3, submissionsCreated: 0, items: [] });
    mount(true);
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [photo('p1.jpg'), photo('p2.jpg'), photo('p3.jpg')] } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn page 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move page 2 earlier' }));
    fireEvent.click(screen.getByRole('button', { name: 'Read these 3 pages as one menu' }));
    await waitFor(() => expect(mockImport).toHaveBeenCalledTimes(1));
    const [sent, turns] = vi.mocked(menuPhotos.photosToPages).mock.calls.at(-1) as [File[], Record<number, number>];
    expect(sent.map((f) => f.name)).toEqual(['p2.jpg', 'p1.jpg', 'p3.jpg']);
    expect(turns).toEqual({ 0: 90 });
  });

  it('a turn set while two photos were held still applies to the one left after the other is removed', async () => {
    const menuPhotos = await import('../../../lib/menuPhotos');
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mockImport.mockResolvedValue({ menuId: 'm10', current: false, pages: 1, itemsExtracted: 3, submissionsCreated: 0, items: [] });
    mount(true);
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [photo('p1.jpg'), photo('p2.jpg')] } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn page 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove page 1' }));
    fireEvent.click(screen.getByRole('button', { name: /^Read/ }));
    await waitFor(() => expect(mockImport).toHaveBeenCalledTimes(1));
    const [sent, , turn] = vi.mocked(menuPhotos.photoToJpegBase64).mock.calls.at(-1) as [File, number | undefined, number];
    expect(sent.name).toBe('p2.jpg');
    expect(turn).toBe(90);
  });

  it('a PDF among photos is refused before anything is sent', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mount(true);
    fireEvent.change(await screen.findByLabelText('Menu to read'), {
      target: { files: [photo('p1.jpg'), new File(['%PDF'], 'wine.pdf', { type: 'application/pdf' })] },
    });
    expect(screen.getByTestId('menu-read-shape')).toHaveTextContent('wine.pdf is not a photo');
    expect(screen.getByRole('button', { name: /Read these 2 pages/ })).toBeDisabled();
    expect(mockImport).not.toHaveBeenCalled();
  });

  it('while the server reads, the page says the file is kept and it may be left', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mockImport.mockImplementation(async (_m, _d, labels) => {
      labels?.onReading?.('m8');
      return new Promise(() => {});
    });
    mount(true);
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [photo('p1.jpg')] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    expect(await screen.findByTestId('menu-read-reading')).toHaveTextContent('you can leave this page');
  });

  it('a read the page stopped waiting for is said as going on, not as failed', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mockImport.mockRejectedValue({ response: { status: 202, data: { message: 'Still reading after 20 minutes. The read goes on.' } } });
    mount(true);
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [photo('p1.jpg')] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    expect(await screen.findByTestId('menu-read-still')).toHaveTextContent('The read goes on');
    expect(screen.queryByTestId('menu-read-error')).not.toBeInTheDocument();
  });

  it('the same file again reopens its read; "Read it again" asks for a fresh read; a current one offers no choice', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mockImport
      .mockResolvedValueOnce({ menuId: 'm1', current: true, reopened: { readAt: '2026-11-01T09:00:00Z' }, itemsExtracted: 42, submissionsCreated: 0, items: [] })
      .mockResolvedValueOnce({ menuId: 'm2', current: false, itemsExtracted: 43, submissionsCreated: 0, items: [] });
    mount(true);
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [new File(['%PDF'], 'menu.pdf', { type: 'application/pdf' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    const said = await screen.findByTestId('menu-read-result');
    expect(said).toHaveTextContent('This exact file was already read on');
    expect(said).toHaveTextContent('nothing was read again. It found 42 lines. It is the current menu.');
    expect(screen.queryByRole('button', { name: 'Make this the current menu' })).not.toBeInTheDocument();
    const again = screen.getByRole('button', { name: 'Read it again' });
    await waitFor(() => expect(again).not.toBeDisabled());
    fireEvent.click(again);
    await waitFor(() => expect(mockImport).toHaveBeenCalledTimes(2));
    expect(mockImport.mock.calls[1][2]).toMatchObject({ readAgain: true });
    expect(await screen.findByTestId('menu-read-result')).toHaveTextContent('Read 43 lines and kept this menu.');
  });

  it('a version being read or failed says so, and offers no "Make current"', async () => {
    mockList.mockResolvedValue({
      current: null,
      lastUsed: null,
      versions: [
        version({ menuId: 'r1', readState: 'reading', linesExtracted: 0 }),
        version({ menuId: 'f1', readState: 'failed', readFailure: 'No menu line could be read from this file.', linesExtracted: 0 }),
      ],
    });
    mount(true);
    expect(await screen.findByText('being read now')).toBeInTheDocument();
    expect(screen.getByText('the read failed: No menu line could be read from this file.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Make .* current$/ })).not.toBeInTheDocument();
  });
});

// r103 menu-7 (walk F1): a read's row is held in the list from the click, so it
// does not arrive seconds later and push the page down.
describe('MenuVersions -- the row for a read is held from the click (r103 menu-7)', () => {
  it('shows "being read now" in the list as the read is sent, before the server has answered', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [version({ menuId: 'old', readState: 'done' })] });
    mockImport.mockReturnValue(new Promise(() => {}));
    mount(true);
    await screen.findAllByTestId('menu-version-row');
    expect(screen.queryByText('being read now')).not.toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [new File(['x'], 'p1.jpg', { type: 'image/jpeg' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    expect(await screen.findByText('being read now')).toBeInTheDocument();
    const rows = screen.getAllByTestId('menu-version-row');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('being read now')).toBeInTheDocument();
  });

  it('keeps the held row when the list is read again before the read settles, and drops it once it has (review r103 #5)', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [version({ menuId: 'old', readState: 'done' })] });
    let fail: (e: Error) => void = () => {};
    mockImport.mockReturnValue(new Promise((_res, rej) => { fail = rej; }));
    render(
      <QueryClientProvider client={client}>
        <MenuVersions canManage={true} />
      </QueryClientProvider>,
    );
    await screen.findAllByTestId('menu-version-row');
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [new File(['x'], 'p1.jpg', { type: 'image/jpeg' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    expect(await screen.findByText('being read now')).toBeInTheDocument();
    const before = mockList.mock.calls.length;
    // The poll, or anything else that reads the list again: the server has no row for this read yet.
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['menu', 'versions'] });
      await new Promise((r) => setTimeout(r, 20)); // react-query hands its result to React on a timer
    });
    expect(mockList.mock.calls.length).toBeGreaterThan(before);
    expect(screen.getAllByTestId('menu-version-row')).toHaveLength(2);
    expect(screen.getByText('being read now')).toBeInTheDocument();
    // A read that fails settles it: the row goes once the list has been read again.
    await act(async () => { fail(new Error('The read did not go through.')); });
    await waitFor(() => expect(screen.getAllByTestId('menu-version-row')).toHaveLength(1));
  });

  it('says what it is: the sending of a file, the date the person typed, and no rename of a real row (review r103 #6)', async () => {
    const same = local(2026, 11, 27, 13, 6);
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [version({ menuId: 'old', readState: 'done', extractedAt: same })] });
    mockImport.mockReturnValue(new Promise(() => {}));
    mount(true);
    await screen.findAllByTestId('menu-version-row');
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [new File(['name,bottle_price\nA,1\n'], 'm.csv', { type: 'text/csv' })] } });
    fireEvent.change(screen.getByLabelText('How often it changes'), { target: { value: 'monthly' } });
    fireEvent.change(screen.getByLabelText('Menu date'), { target: { value: '2026-10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    const held = (await screen.findByText('being read now')).closest('li')!;
    expect(held).toHaveTextContent('the 2026-10 menu (monthly)');
    expect(held).toHaveTextContent('sending the file');
    expect(held.textContent).not.toMatch(/read before menus were kept|no file/);
    const real = screen.getAllByTestId('menu-version-row').find((r) => r !== held)!;
    expect(real.textContent).not.toContain('of 2');
  });
});

// Menu r21: the founder's goal says dates in the house's time zone. A house in
// Istanbul read from a device in any other zone is named on Istanbul's clock.
describe('MenuVersions -- dates on the house clock', () => {
  const READ = '2026-11-12T03:05:09Z';

  it("names each kept menu, and when it became current, in the house's zone", async () => {
    mockList.mockResolvedValue({
      current: version({ menuId: 'm1', status: 'active', current: true, extractedAt: READ, madeCurrentAt: '2026-11-12T21:30:00Z' }),
      lastUsed: null,
      versions: [version({ menuId: 'm1', status: 'active', current: true, extractedAt: READ, madeCurrentAt: '2026-11-12T21:30:00Z' })],
      timezone: 'Europe/Istanbul',
      timezoneReason: null,
    });
    mount(true);
    expect(await screen.findByTestId('menu-versions-standing')).toHaveTextContent('Current: the menu read 2026-11-12 06:05.');
    expect(screen.getByText(/current since 2026-11-13/)).toBeInTheDocument();
    expect(screen.queryByTestId('menu-versions-clock')).not.toBeInTheDocument();
  });

  it("says so when the house has no zone and the device's clock is used", async () => {
    mockList.mockResolvedValue({
      current: null,
      lastUsed: null,
      versions: [version()],
      timezone: null,
      timezoneReason: 'the house has no time zone set',
    });
    mount(true);
    expect(await screen.findByTestId('menu-versions-clock')).toHaveTextContent(
      "Dates and times here are on this device's clock: the house has no time zone set. Set the house's time zone in Settings.",
    );
  });

  it('an older gateway that sends no zone adds no sentence', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [version()] });
    mount(true);
    await screen.findByTestId('menu-versions-standing');
    expect(screen.queryByTestId('menu-versions-clock')).not.toBeInTheDocument();
  });
});

// Menu r6: the list looks again while a read goes on, and eases off as it goes
// on (menu-read-poll.ts has the steps); this proves the list uses them.
describe('MenuVersions -- the list eases off while a read goes on', () => {
  it('asks the list to look again by how long the newest read has gone on, and not at all when none is reading', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    mockList.mockResolvedValue({
      current: null,
      lastUsed: null,
      versions: [version({ menuId: 'r1', readState: 'reading', linesExtracted: 0, createdAt: tenMinutesAgo })],
    });
    render(
      <QueryClientProvider client={client}>
        <MenuVersions canManage={true} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('being read now')).toBeInTheDocument();
    const query = client.getQueryCache().findAll({ queryKey: ['menu', 'versions'] })[0];
    const every = (query.options as { refetchInterval: (q: unknown) => number | false }).refetchInterval;
    expect(every(query)).toBe(30000);

    expect(every({ state: { data: { versions: [version({ readState: 'done' })] } } })).toBe(false);
  });
});

describe('the read box: a drop zone, with the optional fields behind "Add details"', () => {
  it('draws the drop zone, and keeps cadence and date closed until asked', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mount(true);
    const toggle = await screen.findByRole('button', { name: 'Add details' });
    expect(screen.getByText('Drop a menu, a photo, or a PDF')).toBeTruthy();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById('menu-read-details')?.getAttribute('data-open')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById('menu-read-details')?.getAttribute('data-open')).toBe('true');
  });

  it('opens the details by itself when the date typed there needs a word', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mount(true);
    await screen.findByRole('button', { name: 'Add details' });
    fireEvent.change(screen.getByLabelText('Menu date'), { target: { value: 'soon' } });
    expect(document.getElementById('menu-read-details')?.getAttribute('data-open')).toBe('true');
  });
});

// r104 walk w-menu: a read sent slower than the 30 s wait said "timeout of 30000ms exceeded".
describe('a request that got no answer in time', () => {
  const timeout = () => Object.assign(new Error('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' });

  it('reasonOf says so in the house\'s words, and nothing about what was kept', async () => {
    const { reasonOf } = await import('./MenuVersions');
    expect(reasonOf(timeout())).toBe('Mudavym did not answer in time.');
  });

  it('the read form adds that the menu may be kept; the kept list\'s own timeout does not point at itself', async () => {
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mockImport.mockRejectedValue(timeout());
    mount(true);
    const file = new File(['%PDF'], 'menu.pdf', { type: 'application/pdf' });
    fireEvent.change(await screen.findByLabelText('Menu to read'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read this menu' }));
    expect(await screen.findByTestId('menu-read-error')).toHaveTextContent(
      'The menu was not read: Mudavym did not answer in time. The menu may have been kept: look in Menus kept before you send it again.',
    );
  });

  it('a kept-list read that times out does not tell the person to look in Menus kept', async () => {
    mockList.mockRejectedValue(timeout());
    mount(true);
    const said = await screen.findByTestId('menu-versions-error');
    expect(said).toHaveTextContent('Mudavym did not answer in time.');
    expect(said.textContent).not.toMatch(/Menus kept/);
    expect(screen.getByTestId('menu-versions-error-detail').textContent).not.toMatch(/Menus kept/);
  });
});

describe('MenuVersions — one row for every width (r106 menu-3)', () => {
  it('each kept menu is a list row that holds its Make current, with nothing to scroll sideways to', async () => {
    mockList.mockResolvedValue({ versions: [version({ menuId: 'm-ok', current: false })], current: null, lastUsed: null, namesReadable: true, namesReason: null } as never);
    mount(true);
    const row = await screen.findByTestId('menu-version-row');
    expect(row.closest('ul')).not.toBeNull();
    expect(row.closest('table')).toBeNull();
    expect(within(row).getByRole('button', { name: /^Make .* current$/ })).toHaveTextContent('Make current');
  });
});

describe('MenuVersions — the source file opens on the click (r106 menu-7, DD-r105-16)', () => {
  const listOne = () =>
    mockList.mockResolvedValue({ versions: [version({ menuId: 'm-src' })], current: null, lastUsed: null } as never);
  // Only window.open is put back: restoreAllMocks would also clear the setup's matchMedia stub (DropZone reads it).
  afterEach(() => {
    vi.mocked(window.open).mockRestore?.();
    vi.mocked(getMenuSourceUrl).mockReset();
  });

  it('opens the tab synchronously on the click, then points it at the link once the link is had', async () => {
    listOne();
    let resolveUrl: (v: { url: string }) => void = () => {};
    vi.mocked(getMenuSourceUrl).mockReturnValue(new Promise((r) => (resolveUrl = r)) as never);
    const tab = { opener: 'x', location: { href: '' }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as never);
    mount(true);
    await openLines();
    fireEvent.click(screen.getByRole('button', { name: 'Open PDF' }));
    // Before the link has come back: the tab is already open, and has no address yet.
    expect(open).toHaveBeenCalledTimes(1);
    expect(tab.location.href).toBe('');
    expect(tab.opener).toBeNull();
    resolveUrl({ url: 'https://files.example/m-src.pdf' });
    await waitFor(() => expect(tab.location.href).toBe('https://files.example/m-src.pdf'));
    expect(tab.close).not.toHaveBeenCalled();
  });

  it('closes the empty tab and says why when the link could not be had', async () => {
    listOne();
    vi.mocked(getMenuSourceUrl).mockRejectedValue({ response: { data: { message: 'The file is not there.' } } });
    const tab = { opener: 'x', location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as never);
    mount(true);
    await openLines();
    fireEvent.click(screen.getByRole('button', { name: 'Open PDF' }));
    await waitFor(() => expect(tab.close).toHaveBeenCalled());
    expect(await screen.findByText(/The file is not there/)).toBeInTheDocument();
  });

  it('says so when the browser blocks the tab, and asks for no link', async () => {
    listOne();
    vi.spyOn(window, 'open').mockReturnValue(null);
    mount(true);
    await openLines();
    fireEvent.click(screen.getByRole('button', { name: 'Open PDF' }));
    expect(await screen.findByText(/blocked the new tab/)).toBeInTheDocument();
    expect(getMenuSourceUrl).not.toHaveBeenCalled();
  });

  it('leaves the setup\'s matchMedia stub alone, so a later test still draws the drop zone', async () => {
    // The drop zone on the gap's base reads window.matchMedia; restoreAllMocks would empty the stub.
    expect(window.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(false);
    mockList.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mount(true);
    expect(await screen.findByLabelText('Menu to read')).toBeInTheDocument();
  });
});

describe('MenuVersions — Put it back and Add details are 44 px targets on a phone (r108 menu-3)', () => {
  it('carries the touch class on both, and the sentence has no timer', () => {
    const src = readFileSync(resolve(__dirname, 'MenuVersions.tsx'), 'utf8');
    expect(src).toMatch(/className="cl-btn cl-focus mdv-touch" data-testid="menu-removed-restore"/);
    expect(src).toMatch(/className="mdv-link mdv-touch"\s+aria-expanded=\{detailsOpen\}/);
    const css = readFileSync(resolve(__dirname, 'menu-rows.css'), 'utf8');
    // The @media block that holds .mdv-touch, wherever later 599px blocks land (r110 menu-3).
    expect(css.slice(css.lastIndexOf('@media (max-width: 599px)', css.indexOf('.mdv-touch {')), css.indexOf('\n}\n', css.indexOf('.mdv-touch {')))).toContain('min-height: 44px');
  });
});

describe('readWarningSentence — an ambiguous price', () => {
  it('says which line kind was refused and how to write it, not the generic sentence', async () => {
    const { readWarningSentence } = await import('../../../services/api/menus');
    const said = readWarningSentence({ kind: 'ambiguous_price', pages: null });
    expect(said).toContain('1,250');
    expect(said).not.toContain('Part of this file may not have been read');
  });
});
