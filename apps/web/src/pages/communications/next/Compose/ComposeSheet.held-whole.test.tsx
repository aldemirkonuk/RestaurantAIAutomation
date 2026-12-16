/**
 * r115 mail-gap g4: a letter put aside keeps its files, the people copied and its reminder.
 * The composer is closed for real and opened again on what it held, through this tab's storage, as
 * a reload reads it. A file the house no longer keeps is named and not sent; a copy the thread no
 * longer offers is named and not sent; a hold from before this still opens.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockData = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const mockPost = vi.hoisted(() => vi.fn());

vi.mock('./useComposeData', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useComposeData')>()),
  useComposeData: () => mockData.current,
  useLetterSenderStanding: () => ({ restaurantId: 'r1', canRelease: true, noMailbox: false, basis: 'owner', checking: false, checkedAt: 0, recheck: () => {} }),
}));
vi.mock('../../../../services/api/client', () => ({ apiClient: { post: mockPost, get: vi.fn(async () => ({ data: { members: [] } })) } }));

import { ComposeSheet, type ComposeSheetProps, type HeldLetter } from './ComposeSheet';
import { HELD_FILE_KEPT_MS, heldLetterLine, readReplyHolds, resumedAnswer, writeReplyHold } from '../held-words';
import type { MailAnswer } from '../mail-format';
import type { MailForward } from './ForwardBits';

const HOUR = 3_600_000;
const BOOK = [{ providerId: 'p1', providerName: 'Fikri Tarım Gıda', contactName: null, email: 'fikri@fikritarim.com', source: 'provider' }];
const data = () => ({
  restaurantId: 'r1',
  sender: {
    kind: 'house_mailbox', address: 'owner@house.test', sendable: true, ceremony: 'undo', undoMs: 120000, words: '', missing: [], categories: [], dispatcher: null,
    sendOrAsk: { readable: true, maySend: true, mode: 'send', basis: 'owner', grant: null, sentence: null },
  },
  senderFailed: false, senderError: null, book: BOOK, bookFailed: false, bookError: null, byProvider: new Map(),
  templates: [], templatesFailed: false, templatesError: null, insights: [], insightsFailed: false, insightsError: null,
  queued: [], queuedFailed: false, refetchQueued: vi.fn(),
});

const ALI = 'ali@x.example';
const DENIZ = 'deniz@x.example';
const ANSWER: MailAnswer = { providerId: 'p1', answers: 'm6', subject: 'Re: Friday order', alsoTo: [ALI, DENIZ] };

type Prefill = NonNullable<ComposeSheetProps['prefill']>;
const replyTo = (a: MailAnswer): Prefill => ({ providerId: a.providerId ?? undefined, answers: a.answers, subject: a.subject, alsoTo: a.alsoTo });

function open(prefill: Prefill | null) {
  const onHold = vi.fn<(h: HeldLetter) => void>();
  render(
    <MemoryRouter>
      <ComposeSheet open onClose={vi.fn()} onHold={onHold} prefill={prefill} />
    </MemoryRouter>,
  );
  return onHold;
}
const close = () => fireEvent.click(screen.getByText('Close', { selector: 'button' }));

/** Closed, kept in this tab, read back as after a reload, and opened over the thread as it is now. */
function resume(held: HeldLetter, now: MailAnswer | null = ANSWER) {
  writeReplyHold('u1', 'r1', 'gm:t1', { words: held, answer: ANSWER, personKey: 'vendor:p1', at: Date.now() });
  const back = readReplyHolds<HeldLetter, MailAnswer>('u1', 'r1')['gm:t1'];
  const answer = resumedAnswer(back.answer, now);
  const w = back.words;
  cleanup();
  return open({
    providerId: w.to?.providerId ?? answer.providerId ?? undefined, to: w.to?.email ?? null, subject: w.subject, body: w.body,
    insights: w.insights, templateId: w.templateId, answers: w.answers, forward: w.forward,
    files: w.files, copied: w.copied, remind: w.remind, alsoTo: answer.alsoTo,
  });
}

async function attach(...names: string[]) {
  fireEvent.change(screen.getByTestId('letter-files-input'), { target: { files: names.map((n) => new File(['x'], n, { type: 'application/pdf' })) } });
  await waitFor(() => expect(screen.getByTestId('letter-files-list')).toHaveTextContent(names[0]));
}
async function sent() {
  fireEvent.click(screen.getByTestId('letter-send'));
  await waitFor(() => expect(mockPost.mock.calls.some(([u]) => u === '/communications/letters')).toBe(true));
  return mockPost.mock.calls.find(([u]) => u === '/communications/letters')?.[1] as Record<string, unknown>;
}

const heldWith = (over: Partial<HeldLetter>): HeldLetter => ({
  to: { providerId: 'p1', providerName: 'Fikri Tarım Gıda', email: 'fikri@fikritarim.com' },
  subject: 'Re: Friday order', body: 'The invoice is attached.', insights: [], templateId: '', answers: 'm6', ...over,
});
const file = (id: string, name: string, ageHours: number) => ({ id, name, size: 10, uploadedAt: Date.now() - ageHours * HOUR });

beforeEach(() => {
  window.sessionStorage.clear();
  mockData.current = data();
  mockPost.mockReset();
  mockPost.mockImplementation(async (url: string, body: { files?: { name: string }[] }) => {
    if (url.endsWith('/forward-files')) return { data: { files: [{ id: 'fw1', name: 'theirs.pdf', contentType: 'application/pdf', size: 10, sha256: 's' }], removed: [] } };
    if (url.endsWith('/files')) return { data: (body.files ?? []).map((f) => ({ id: `id-${f.name}`, name: f.name, contentType: 'application/pdf', size: 1, sha256: 's' })) };
    if (url.endsWith('seal-challenge')) return { data: { challenge: 'c-1' } };
    return { data: { id: 'l-1', dispatchAt: new Date(Date.now() + 120000).toISOString(), says: 'Queued.', undoMs: 120000, notices: [], insightsRecorded: 0 } };
  });
});

describe('a letter put aside is held whole', () => {
  it('a reply with only a file attached is held, with the file and never its bytes', async () => {
    const onHold = open(replyTo(ANSWER));
    await attach('invoice.pdf');
    const before = Date.now();
    close();
    expect(onHold).toHaveBeenCalledTimes(1);
    const held = onHold.mock.calls[0][0];
    expect(held.files).toEqual([{ id: 'id-invoice.pdf', name: 'invoice.pdf', size: 1, uploadedAt: expect.any(Number) }]);
    expect(held.files?.[0].uploadedAt).toBeLessThanOrEqual(before);
    expect(heldLetterLine(held)).toBe('Re: Friday order · 1 file attached');
  });

  it('a reply closed with nothing written and no file holds nothing', () => {
    const onHold = open(replyTo(ANSWER));
    close();
    expect(onHold).not.toHaveBeenCalled();
  });

  it('close, reload and Resume send the same files, the same copies and the same reminder', async () => {
    const onHold = open(replyTo(ANSWER));
    fireEvent.change(screen.getByLabelText('The letter'), { target: { value: 'The invoice is attached.' } });
    await attach('invoice.pdf');
    fireEvent.click(screen.getByRole('switch', { name: /Also write to/ }));
    fireEvent.click(screen.getByLabelText(`Do not write to ${DENIZ}`));
    fireEvent.change(screen.getByTestId('letter-remind'), { target: { value: 'monday_0900' } });
    close();
    resume(onHold.mock.calls[0][0]);
    expect(screen.getByTestId('letter-files-list')).toHaveTextContent('invoice.pdf');
    expect(await sent()).toMatchObject({ answers: 'm6', fileIds: ['id-invoice.pdf'], alsoTo: [ALI], remindIfSilent: 'monday_0900' });
    expect(screen.queryByTestId('held-file-gone')).toBeNull();
    expect(screen.queryByTestId('held-copy-gone')).toBeNull();
  });

  it('a resumed letter closed again is held whole again, before the book was read too', () => {
    mockData.current = { ...data(), book: null };
    const onHold = resume(heldWith({ to: null, body: '', files: [file('f1', 'invoice.pdf', 1)], copied: [ALI], remind: 'in_a_week_0900' }));
    close();
    expect(onHold.mock.calls[0][0]).toMatchObject({ files: [{ id: 'f1' }], copied: [ALI], remind: 'in_a_week_0900', answers: 'm6' });
  });
});

describe('what cannot come back is named, and not sent', () => {
  it('a file uploaded more than a day ago', async () => {
    resume(heldWith({ files: [file('old', 'old.pdf', 25), file('new', 'new.pdf', 23)] }));
    expect(screen.getByTestId('held-file-gone')).toHaveTextContent('old.pdf is no longer kept. Attach it again.');
    expect(screen.getByTestId('letter-files-list')).not.toHaveTextContent('old.pdf');
    expect((await sent()).fileIds).toEqual(['new']);
    expect(HELD_FILE_KEPT_MS).toBe(24 * HOUR);
  });

  it('the line goes once the file is attached again', async () => {
    resume(heldWith({ files: [file('old', 'old.pdf', 25)] }));
    await attach('old.pdf');
    expect(screen.queryByTestId('held-file-gone')).toBeNull();
  });

  it('a copy the thread no longer offers; a person it offers since is not added', async () => {
    resume(heldWith({ copied: [ALI, DENIZ] }), { ...ANSWER, alsoTo: ['DENIZ@x.example', 'new@x.example'] });
    expect(screen.getByTestId('held-copy-gone')).toHaveTextContent(`${ALI} is not offered as a copy on this thread now, so it is not copied.`);
    expect((await sent()).alsoTo).toEqual(['DENIZ@x.example']);
  });

  it('no reading of the thread copies nobody, whatever the hold says', async () => {
    resume(heldWith({ copied: [ALI] }), null);
    expect(screen.getByTestId('held-copy-gone')).toBeTruthy();
    expect(await sent()).not.toHaveProperty('alsoTo', expect.anything());
  });

  it('over a newer letter, only people on both letters are offered', () => {
    const now: MailAnswer = { ...ANSWER, answers: 'm9', alsoTo: [DENIZ, 'new@x.example'] };
    expect(resumedAnswer(ANSWER, now)).toMatchObject({ answers: 'm6', alsoTo: [DENIZ] });
    expect(resumedAnswer(ANSWER, { ...now, answers: 'm6' }).alsoTo).toEqual([DENIZ, 'new@x.example']);
  });
});

describe('a hold is read with care', () => {
  it('one from before files were kept opens with its words', async () => {
    resume(heldWith({}));
    const letter = await sent();
    expect(letter).toMatchObject({ body: 'The invoice is attached.' });
    for (const k of ['fileIds', 'alsoTo', 'remindIfSilent']) expect(letter[k]).toBeUndefined();
  });

  it('a misshapen file, copy or reminder is left out, and the letter still opens', async () => {
    resume(heldWith({ files: [{ id: 'f1' }, null, file('ok', 'ok.pdf', 1)], copied: [7], remind: 'tonight' } as unknown as Partial<HeldLetter>));
    // Not "undefined is no longer kept": an entry with no name is nothing to say.
    expect(screen.queryByTestId('held-file-gone')).toBeNull();
    const letter = await sent();
    expect(letter.fileIds).toEqual(['ok']);
    expect(letter.alsoTo).toBeUndefined();
    expect(letter.remindIfSilent).toBeUndefined();
  });
});

describe('a forward', () => {
  const FORWARD: MailForward = { letterId: 'm1', subject: 'Order', at: null, kind: 'vendor', writer: 'Ali' };

  it('left as it opened holds nothing: the files it brought are not the person’s', async () => {
    const onHold = open({ forward: FORWARD });
    await waitFor(() => expect(screen.getByTestId('letter-files-list')).toHaveTextContent('theirs.pdf'));
    close();
    expect(onHold).not.toHaveBeenCalled();
  });

  it('resumed with a file taken off does not fetch it back', async () => {
    const onHold = open({ forward: FORWARD });
    await waitFor(() => expect(screen.getByTestId('letter-files-list')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Remove theirs.pdf'));
    close();
    const held = onHold.mock.calls[0][0];
    expect(held.files).toEqual([]);
    mockPost.mockClear();
    resume(held);
    expect(mockPost).not.toHaveBeenCalled();
    expect(screen.queryByTestId('letter-files-list')).toBeNull();
  });

  it('closed before its files were read says nothing of them, so Resume asks again', async () => {
    mockPost.mockImplementation(() => new Promise(() => {}));
    const onHold = open({ forward: FORWARD });
    fireEvent.change(screen.getByLabelText('The letter'), { target: { value: 'See below.' } });
    close();
    const held = onHold.mock.calls[0][0];
    expect(held).not.toHaveProperty('files');
    mockPost.mockClear();
    resume(held);
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/communications/letters/forward-files', { letterId: 'm1' }));
  });
});
