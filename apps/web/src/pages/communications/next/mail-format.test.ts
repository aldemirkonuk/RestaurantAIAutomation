/**
 * mail-format — the Mail tab's words, as pure functions (spec j). The rules
 * they hold: an unknown figure is an em dash, never 0 (ADR 0051); a failed
 * read says it failed (ADR 0020); a draft never looks sent (prc-02); a door
 * with no durable record of its reads is never "reading" (proposal L3).
 */

import { describe, expect, it } from 'vitest';
import {
  answerFor,
  doorWords,
  emptyListWords,
  headerSentence,
  houseMailboxStatus,
  lastStoredWords,
  heldAtDoorWords,
  lastWriterWords,
  lettersLast30,
  sharedMailboxDoor,
  type IntakeRead,
  letterAt,
  letterLook,
  mailStatusLine,
  mailTabLabel,
  nothingArrivedYet,
  readErrorWords,
  setupFailWords,
  senderLine,
  READING_WITHIN_MIN,
  spanWords,
  setupLinkWords,
  ARRIVED_ONLY,
  storedKindsLine,
  todayLine,
  TODAY_ZONE_UNSET,
  unrecordedDoorStatus,
  unsentWords,
  unsentChipText,
  DID_NOT_ARRIVE,
  waitingChipWords,
  waitingOn,
  searchEmptyWords,
  NOTHING_TO_READ_FOR,
  type MailboxReader,
  type MailMessage,
  type MailSummary,
} from './mail-format';

const NOW = Date.parse('2026-11-07T12:00:00Z');
const MIN = 60_000;

const summary = (over: Partial<MailSummary> = {}): MailSummary => ({
  waitingPeople: 0,
  oldestWaitAt: null,
  inToday: 0,
  outToday: 0,
  heldAtDoor: null,
  doors: {
    houseMailbox: { lastStoredAt: null },
    whatsapp: { lastStoredAt: null },
    mudavymMail: { lastStoredAt: null },
  },
  address: { configured: true, address: null },
  ...over,
});

const reader = (over: Partial<MailboxReader> = {}): MailboxReader => ({
  granted: true,
  enabled: true,
  lastReadAt: new Date(NOW - 3 * MIN).toISOString(),
  lastError: null,
  ...over,
});

const msg = (over: Partial<MailMessage> = {}): MailMessage => ({
  id: 'm1',
  direction: 'outbound',
  channel: 'email',
  text: 'Six cases, as every week.',
  aiGenerated: false,
  status: 'SENT',
  sentAt: '2026-11-06T09:00:00Z',
  receivedAt: null,
  createdAt: '2026-11-06T08:59:00Z',
  rawDeletedAt: null,
  door: 'from_house',
  automatic: false,
  ...over,
});

describe('the header sentence', () => {
  it('names how many vendors wait and how long the oldest has', () => {
    const s = summary({ waitingPeople: 3, oldestWaitAt: new Date(NOW - 2 * 86_400_000).toISOString() });
    expect(headerSentence(s, { failed: false, now: NOW, on: 'you' })).toBe(
      '3 vendors are waiting on you. The oldest has been waiting 2 days.',
    );
  });

  it('says one vendor in the singular', () => {
    const s = summary({ waitingPeople: 1, oldestWaitAt: new Date(NOW - 90 * MIN).toISOString() });
    expect(headerSentence(s, { failed: false, now: NOW, on: 'you' })).toBe(
      '1 vendor is waiting on you. They have been waiting 1 hour.',
    );
  });

  it('says plainly when no one waits', () => {
    const arrived = summary({
      doors: {
        houseMailbox: { lastStoredAt: null },
        whatsapp: { lastStoredAt: null },
        mudavymMail: { lastStoredAt: new Date(NOW - 86_400_000).toISOString() },
      },
    });
    expect(headerSentence(arrived, { failed: false, now: NOW, on: 'you' })).toBe('No one is waiting on you.');
  });

  // Spec (g): a failed summary is an em dash and words, never 0.
  it('a failed read is an em dash and words, never a zero', () => {
    const s = headerSentence(null, { failed: true, reason: 'Service unavailable', now: NOW, on: 'you' });
    expect(s).toBe(
      '— Who is waiting on you could not be read (Service unavailable). That does not mean no one is.',
    );
    expect(s).not.toMatch(/\b0\b|No one is waiting/);
  });

  it('an unanswered read is still reading, not none', () => {
    expect(headerSentence(null, { failed: false, now: NOW, on: 'you' })).toBe('— Reading who is waiting on you…');
  });
});

describe('staff are told who waits on the house, not on them (r36 mail gap 14)', () => {
  it('only an owner or a manager is "you"', () => {
    expect(waitingOn(true)).toBe('you');
    expect(waitingOn(false)).toBe('the house');
    expect(waitingChipWords('you')).toBe('Waiting on you');
    expect(waitingChipWords('the house')).toBe('Waiting on the house');
  });

  it('every header sentence says "the house" to staff', () => {
    const on = 'the house' as const;
    const s = summary({ waitingPeople: 3, oldestWaitAt: new Date(NOW - 2 * 86_400_000).toISOString() });
    expect(headerSentence(s, { failed: false, now: NOW, on })).toBe(
      '3 vendors are waiting on the house. The oldest has been waiting 2 days.',
    );
    expect(headerSentence(summary({ waitingPeople: 1, oldestWaitAt: null }), { failed: false, now: NOW, on })).toBe(
      '1 vendor is waiting on the house.',
    );
    const arrived = summary({
      doors: {
        houseMailbox: { lastStoredAt: null },
        whatsapp: { lastStoredAt: null },
        mudavymMail: { lastStoredAt: new Date(NOW - 86_400_000).toISOString() },
      },
    });
    expect(headerSentence(arrived, { failed: false, now: NOW, on })).toBe('No one is waiting on the house.');
    expect(headerSentence(null, { failed: true, reason: 'x', now: NOW, on })).toBe(
      '— Who is waiting on the house could not be read (x). That does not mean no one is.',
    );
    expect(headerSentence(null, { failed: false, now: NOW, on })).toBe('— Reading who is waiting on the house…');
  });

  it('an empty list whose mailbox or address is still being read says so, not "could not be read" (r41 gap 6)', () => {
    const still = emptyListWords(null, null, { waitingOnly: false, on: 'you', reading: { reader: true, summary: true } });
    expect(still).toContain('Whether your mailbox is connected is still being read');
    expect(still).toContain('whether the house has a Mudavym address is still being read');
    expect(still).not.toContain('could not be read');
    const failed = emptyListWords(null, null, { waitingOnly: false, on: 'you', reading: { reader: false, summary: false } });
    expect(failed).toContain('could not be read');
    expect(emptyListWords(null, null, { waitingOnly: false, on: 'you' })).toContain('could not be read');
  });

  it('the empty and search-empty lists say it too', () => {
    expect(emptyListWords(null, null, { waitingOnly: true, on: 'the house' })).toBe('No vendor is waiting on the house.');
    expect(searchEmptyWords('ali', { waitingOnly: true, on: 'the house' })).toMatch(/^No one waiting on the house matches “ali”\./);
  });
});

describe('the today line and the tab label', () => {
  it('counts letters in and out today', () => {
    expect(todayLine(summary({ inToday: 4, outToday: 2 }))).toBe('Today: 4 letters in, 2 out.');
    expect(todayLine(summary({ inToday: 1, outToday: 0 }))).toBe('Today: 1 letter in, 0 out.');
    // D7: a house with no zone (its own, nor its country's only one) has no
    // day to count in; the line says so instead of a UTC day's count.
    expect(todayLine(summary({ inToday: null, outToday: null }))).toBe(TODAY_ZONE_UNSET);
    expect(TODAY_ZONE_UNSET).toMatch(/time zone isn't set/);
  });

  it('an unknown day is an em dash', () => {
    expect(todayLine(null)).toBe('Today: —');
  });

  it("the tab carries the waiting count, an em dash while it is unknown", () => {
    expect(mailTabLabel(summary({ waitingPeople: 3 }))).toBe('Mail · 3');
    expect(
      mailTabLabel(
        summary({
          doors: {
            houseMailbox: { lastStoredAt: '2026-11-01T09:00:00Z' },
            whatsapp: { lastStoredAt: null },
            mudavymMail: { lastStoredAt: null },
          },
        }),
      ),
    ).toBe('Mail · 0');
    expect(mailTabLabel(null)).toBe('Mail · —');
  });

  it('spans read in whole units', () => {
    expect(spanWords(30_000)).toBe('less than a minute');
    expect(spanWords(5 * MIN)).toBe('5 minutes');
    expect(spanWords(25 * 60 * MIN)).toBe('1 day');
  });
});

describe('a connected mailbox with an empty vendor book (r36 mail gap 5)', () => {
  const empty = () => reader({ bookAddresses: 0 });

  it('the door says there is nothing to read for, not that it is reading', () => {
    expect(houseMailboxStatus(empty(), { readFailed: false, now: NOW })).toEqual({
      state: 'nothing_to_read',
      words: NOTHING_TO_READ_FOR,
      tone: 'warn',
    });
    // Before a read is recorded, too: it is not "cannot tell".
    expect(houseMailboxStatus(reader({ bookAddresses: 0, lastReadAt: null }), { readFailed: false, now: NOW }).state).toBe(
      'nothing_to_read',
    );
  });

  it('a failing read still speaks first, and switched off still says switched off', () => {
    expect(houseMailboxStatus(reader({ bookAddresses: 0, lastError: 'invalid_grant' }), { readFailed: false, now: NOW }).state).toBe(
      'failing',
    );
    expect(houseMailboxStatus(reader({ bookAddresses: 0, enabled: false }), { readFailed: false, now: NOW }).state).toBe(
      'switched_off',
    );
  });

  it('an unknown count makes no claim: null and absent read as before', () => {
    expect(houseMailboxStatus(reader({ bookAddresses: null }), { readFailed: false, now: NOW }).state).toBe('reading');
    expect(houseMailboxStatus(reader(), { readFailed: false, now: NOW }).state).toBe('reading');
    expect(houseMailboxStatus(reader({ bookAddresses: 3 }), { readFailed: false, now: NOW }).state).toBe('reading');
  });

  it('the status line says it on its own, and as a note beside other proof', () => {
    const none = summary({ address: { configured: true, address: null } });
    expect(mailStatusLine(empty(), none, { readerFailed: false, summaryFailed: false, now: NOW })).toEqual({
      state: 'nothing_to_read',
      words: 'Not reading yet · your mailbox is connected, but no vendor has an email address to read for',
      tone: 'warn',
    });
    const withAddress = summary({ address: { configured: true, address: 'house@in.mudavym.test' } });
    expect(mailStatusLine(empty(), withAddress, { readerFailed: false, summaryFailed: false, now: NOW }).words).toBe(
      'Address made, no letter yet · your mailbox has nothing to read for until a vendor has an email address',
    );
  });

  it('the empty list does not say Mail is read from a mailbox with nothing to read for', () => {
    const words = emptyListWords(empty(), summary(), { waitingOnly: false, on: 'you' });
    expect(words).not.toContain('Mail is read from your mailbox');
    expect(words).toContain('Your mailbox is connected, but no vendor has an email address for it to read for');
  });
});

describe('the house mailbox door', () => {
  it('is reading when the last read is recent', () => {
    const st = houseMailboxStatus(reader(), { readFailed: false, now: NOW });
    expect(st).toMatchObject({ state: 'reading', words: 'Reading. Last read 3 min ago.', tone: 'seal' });
  });

  it('is behind past the reading window, said as a span (hours, not 180 min)', () => {
    const r = reader({ lastReadAt: new Date(NOW - 40 * MIN).toISOString() });
    expect(houseMailboxStatus(r, { readFailed: false, now: NOW })).toMatchObject({
      state: 'behind',
      words: 'Behind: last read 40 min ago.',
      tone: 'warn',
    });
    const hours = reader({ lastReadAt: new Date(NOW - 180 * MIN).toISOString() });
    expect(houseMailboxStatus(hours, { readFailed: false, now: NOW }).words).toBe('Behind: last read 3 h ago.');
  });

  it('holds "reading" for exactly 15 minutes and no longer', () => {
    // The window is the brief's rule, pinned at both edges so it cannot drift.
    expect(READING_WITHIN_MIN).toBe(15);
    const atEdge = reader({ lastReadAt: new Date(NOW - 15 * MIN).toISOString() });
    expect(houseMailboxStatus(atEdge, { readFailed: false, now: NOW })).toMatchObject({
      state: 'reading',
      tone: 'seal',
    });
    const justPast = reader({ lastReadAt: new Date(NOW - 15 * MIN - 1).toISOString() });
    expect(houseMailboxStatus(justPast, { readFailed: false, now: NOW })).toMatchObject({
      state: 'behind',
      words: 'Behind: last read 15 min ago.',
      tone: 'warn',
    });
    const sixteen = reader({ lastReadAt: new Date(NOW - 16 * MIN).toISOString() });
    expect(houseMailboxStatus(sixteen, { readFailed: false, now: NOW })).toMatchObject({
      state: 'behind',
      words: 'Behind: last read 16 min ago.',
      tone: 'warn',
    });
  });

  it('is not connected when no grant exists', () => {
    expect(houseMailboxStatus(reader({ granted: false }), { readFailed: false, now: NOW }).state).toBe('not_connected');
  });

  it('is switched off when connected but not enabled', () => {
    const r = reader({ enabled: false });
    expect(houseMailboxStatus(r, { readFailed: false, now: NOW }).state).toBe('switched_off');
  });

  it('cannot tell when no read was ever recorded, or the grants or the reader could not be read', () => {
    expect(houseMailboxStatus(reader({ lastReadAt: null }), { readFailed: false, now: NOW }).state).toBe('cannot_tell');
    expect(houseMailboxStatus(reader({ granted: 'unknown', lastError: 'invalid_grant' }), { readFailed: false, now: NOW })).toEqual({
      state: 'cannot_tell',
      tone: 'alarm',
      words: 'Whether your mailbox is connected could not be read.',
    });
    expect(houseMailboxStatus(null, { readFailed: true, now: NOW })).toMatchObject({ state: 'cannot_tell', tone: 'alarm' });
  });

  // QA round 16, finding 3: the raw error is never printed.
  it('a failed last read is said in words, never the raw error', () => {
    for (const raw of [
      'invalid_grant: Token has been expired or revoked.',
      'HTTP 401 from gmail.googleapis.com/users/me/history',
      'HTTP 403 from gmail.googleapis.com/users/me/history',
    ]) {
      const st = houseMailboxStatus(reader({ lastError: raw }), { readFailed: false, now: NOW });
      expect(st).toEqual({
        state: 'failing',
        tone: 'alarm',
        words: 'Google no longer lets Mudavym read your mailbox. Connect it again in Connections.',
      });
    }
    expect(houseMailboxStatus(reader({ lastError: 'HTTP 500 from gmail.googleapis.com' }), { readFailed: false, now: NOW }).words).toBe(
      'The last read of your mailbox failed.',
    );
    expect(readErrorWords(null)).toBe('The last read of your mailbox failed.');
  });

  // Spec (e): a door with no record of its reads says "cannot tell", never "reading".
  it('a door that keeps no record of its reads cannot tell', () => {
    const st = unrecordedDoorStatus();
    expect(st.state).toBe('cannot_tell');
    expect(st.words).toMatch(/^Cannot tell/);
    expect(st.words).not.toMatch(/reading|door/i);
  });

  it('the last letter a door stored is an em dash when it could not be read', () => {
    expect(lastStoredWords(null, false, NOW)).toBe('—');
    expect(lastStoredWords(null, true, NOW)).toBe('None stored yet');
    expect(lastStoredWords(new Date(NOW - 2 * 60 * MIN).toISOString(), true, NOW)).toMatch(/ago$/);
  });
});

describe('a trouble line names the weakest mailbox when the house has more than one (r36 mail gap 3)', () => {
  const st = (r: MailboxReader) => houseMailboxStatus(r, { readFailed: false, now: NOW });
  const two = { mailboxes: 2, mailbox: 'ops@bodega.example' };

  it('a failing read says which of the mailboxes it is', () => {
    expect(st(reader({ lastError: 'invalid_grant', ...two })).words).toBe(
      'Google no longer lets Mudavym read your mailbox. Connect it again in Connections. That is the weakest of your 2 mailboxes: ops@bodega.example.',
    );
    expect(st(reader({ lastError: 'HTTP 500', ...two })).words).toBe(
      'The last read of your mailbox failed. That is the weakest of your 2 mailboxes: ops@bodega.example.',
    );
  });

  it('a late read and a never-read mailbox say it too', () => {
    const late = reader({ lastReadAt: new Date(NOW - 180 * MIN).toISOString(), ...two });
    expect(st(late).words).toBe('Behind: last read 3 h ago. That is the weakest of your 2 mailboxes: ops@bodega.example.');
    expect(st(reader({ lastReadAt: null, ...two })).words).toBe(
      'Cannot tell yet: no read has been recorded. That is the weakest of your 2 mailboxes: ops@bodega.example.',
    );
  });

  it('with no address known it still says how many, and does not invent one', () => {
    expect(st(reader({ lastError: 'HTTP 500', mailboxes: 3, mailbox: null })).words).toBe(
      'The last read of your mailbox failed. That is the weakest of your 3 mailboxes.',
    );
    expect(st(reader({ lastError: 'HTTP 500', mailboxes: 3, mailbox: '  ' })).words).toBe(
      'The last read of your mailbox failed. That is the weakest of your 3 mailboxes.',
    );
  });

  it('one mailbox, or a gateway that does not say, keeps the old words', () => {
    expect(st(reader({ lastError: 'HTTP 500', mailboxes: 1, mailbox: 'ops@bodega.example' })).words).toBe('The last read of your mailbox failed.');
    expect(st(reader({ lastError: 'HTTP 500' })).words).toBe('The last read of your mailbox failed.');
    expect(st(reader({ lastError: 'HTTP 500', mailboxes: null, mailbox: 'ops@bodega.example' })).words).toBe('The last read of your mailbox failed.');
  });

  it('a healthy reading mailbox says nothing about the others', () => {
    expect(st(reader(two)).words).toBe('Reading. Last read 3 min ago.');
  });

  it('the status line carries it, for a failing read and for a late one', () => {
    const line = (r: MailboxReader) =>
      mailStatusLine(r, summary({ address: { configured: true, address: null } }), {
        readerFailed: false,
        summaryFailed: false,
        now: NOW,
      });
    expect(line(reader({ lastError: 'HTTP 500', ...two })).words).toBe(
      'Needs attention · The last read of your mailbox failed. That is the weakest of your 2 mailboxes: ops@bodega.example.',
    );
    const late = line(reader({ lastReadAt: new Date(NOW - 180 * MIN).toISOString(), ...two })).words;
    expect(late).toContain('your mailbox was last read 3 h ago (the weakest of your 2 mailboxes: ops@bodega.example)');
  });
});

describe('a letter in a thread', () => {
  it('an inbound letter says which door it came by', () => {
    expect(letterLook(msg({ direction: 'inbound', door: 'house_mailbox', status: 'DRAFT' }))).toMatchObject({
      chip: null,
      line: 'arrived in your mailbox',
      dashed: false,
    });
    expect(doorWords('mudavym_mail')).toBe("arrived at Mudavym's mailbox or your Mudavym address");
    expect(doorWords('whatsapp')).toBe('WhatsApp');
    expect(doorWords('from_house')).toBe('sent by the house');
  });

  // An inbound row's status defaults to 'DRAFT' in the table; a vendor's own
  // reply is never an unsent draft.
  it("never calls a vendor's own reply a draft", () => {
    const look = letterLook(msg({ direction: 'inbound', status: 'DRAFT', aiGenerated: true, door: 'mudavym_mail' }));
    expect(look.chip).toBeNull();
    expect(look.line).not.toMatch(/draft|not sent/i);
  });

  it('a draft can never look sent (prc-02)', () => {
    for (const status of ['DRAFT', 'PENDING_APPROVAL', 'HOUSE_DRAFT']) {
      const look = letterLook(msg({ status, aiGenerated: true }));
      expect(look).toMatchObject({ chip: 'Draft · not sent', dashed: true });
      expect(look.line).toBe('not sent · written by Mudavym');
    }
  });

  it('APPROVED is approval, never dispatch', () => {
    expect(letterLook(msg({ status: 'APPROVED' })).chip).toBe('Approved · not sent');
  });

  it('only a queued house letter is queued', () => {
    expect(letterLook(msg({ status: 'HOUSE_QUEUED' }))).toMatchObject({ chip: 'Queued · not sent yet', queued: true });
    expect(letterLook(msg({ status: 'SENT' })).queued).toBe(false);
    expect(letterLook(msg({ direction: 'inbound', status: 'HOUSE_QUEUED' })).queued).toBe(false);
  });

  it('a refused letter says it was not sent', () => {
    expect(letterLook(msg({ status: 'RELAY_REFUSED' })).chip).toBe('Not sent');
  });

  it('a null status claims nothing about sending', () => {
    expect(letterLook(msg({ status: null }))).toMatchObject({
      chip: null,
      line: 'from the house; whether it was sent was not recorded',
    });
  });

  it('a sent letter is sent by the house', () => {
    expect(letterLook(msg({ status: 'SENT' }))).toMatchObject({ chip: null, line: 'sent by the house' });
  });

  it('a removed original says so, and the facts stay', () => {
    expect(letterLook(msg({ rawDeletedAt: '2026-10-02T10:00:00Z' })).removed).toBe(
      'Original removed on 2 Oct 2026; the facts stay.',
    );
    expect(letterLook(msg()).removed).toBeNull();
  });

  it('a bounce or an automatic reply is labelled, never read as the vendor answering (M-5)', () => {
    const look = letterLook(msg({ direction: 'inbound', door: 'house_mailbox', automatic: true }));
    expect(look.chip).toBe('Automatic');
    expect(look.line).toBe('arrived in your mailbox · an automatic reply or a bounce, not a letter from the vendor');
    expect(letterLook(msg({ direction: 'inbound', door: 'house_mailbox' })).chip).toBeNull();
  });

  it('dates a letter by the field its direction fills', () => {
    expect(letterAt(msg({ direction: 'inbound', receivedAt: '2026-11-01T00:00:00Z' }))).toBe('2026-11-01T00:00:00Z');
    expect(letterAt(msg({ sentAt: null }))).toBe('2026-11-06T08:59:00Z');
  });
});

describe('the list around the people', () => {
  it('says which kinds of mail are not stored', () => {
    expect(storedKindsLine(['vendor'])).toBe(
      'Vendor mail is listed here by person and thread. A letter from someone Mudavym does not know is under Who is writing, below, only when it carries an attachment or reads as an offer; a plain one is not kept. A letter held because its sender could not be confirmed is there too. Mail from your team and guests is not read yet.',
    );
  });

  it('a house that reads team and guests says it reads what arrived, not the replies it sent (r102 func-1)', () => {
    const line = storedKindsLine(['vendor', 'team', 'guest']);
    expect(line).toContain('Mail that arrived from vendor, team, guest is listed by person and thread.');
    expect(line).toContain(ARRIVED_ONLY);
    expect(ARRIVED_ONLY).toMatch(/replies sent from your own mailbox are not/);
    expect(line).not.toMatch(/reaches Mudavym/);
  });

  it('says a plain letter from someone unknown is not kept (r28 gap 6)', () => {
    const line = storedKindsLine(null);
    expect(line).toMatch(/only when it carries an attachment or reads as an offer; a plain one is not kept\./);
    expect(line).not.toMatch(/A stranger's letter, and/);
  });

  it('staff are shown how mail reaches the house, not told to set it up (r28 gap 15)', () => {
    expect(setupLinkWords(true)).toBe('Set up how mail reaches the house');
    expect(setupLinkWords(false)).toBe('See how mail reaches the house');
  });

  it('an empty list names which doors are connected', () => {
    const words = emptyListWords(reader(), summary({ address: { configured: true, address: 'bodega@in.mudavym.com' } }), {
      waitingOnly: false,
      on: 'you',
    });
    expect(words).toContain('Mail is read from your mailbox and your Mudavym address (bodega@in.mudavym.com).');
    expect(emptyListWords(reader({ granted: false }), summary(), { waitingOnly: false, on: 'you' })).toContain(
      'Nothing is known to be connected for this house yet. Your mailbox is not connected; the house has no Mudavym address.',
    );
    expect(emptyListWords(null, null, { waitingOnly: true, on: 'you' })).toBe('No vendor is waiting on you.');
  });

  it('says who wrote last', () => {
    expect(lastWriterWords('inbound', 'Bodega Álvaro', 3)).toBe('Bodega Álvaro wrote last');
    expect(lastWriterWords('outbound', null, 1)).toBe('The house wrote last');
  });

  it('says a thread of only automatic mail holds nothing to answer', () => {
    expect(lastWriterWords(null, null, 0)).toBe('Only automatic mail — a bounce or an auto-reply, nothing to answer');
  });

  it('says a thread of unsent letters has had nothing sent or received', () => {
    expect(lastWriterWords(null, null, 2)).toBe('Nothing on it has been sent or received yet');
  });
});

describe('the intake record in words', () => {
  const NOW = Date.parse('2026-11-11T12:00:00Z');
  const known = (intake: unknown, sharedMailbox: unknown = null): IntakeRead =>
    ({ kind: 'known', data: { intake, sharedMailbox } }) as IntakeRead;
  const rec = (over: Record<string, unknown>) => ({
    byStatus: {},
    waiting: 0,
    oldestWaitingAt: null,
    unknown: false,
    ...over,
  });

  it('keeps "not recorded yet" while the record is absent', () => {
    expect(heldAtDoorWords({ kind: 'absent' }, NOW)).toBe('— not recorded yet.');
    expect(sharedMailboxDoor({ kind: 'absent' }, NOW).lastRead).toBe('— not recorded yet');
    expect(sharedMailboxDoor({ kind: 'absent' }, NOW).status.state).toBe('cannot_tell');
  });

  it('says a failed or unknown read is not none', () => {
    const w = 'could not be read — that is not the same as none.';
    expect(heldAtDoorWords({ kind: 'failed' }, NOW)).toBe(w);
    expect(heldAtDoorWords(known(rec({ unknown: true })), NOW)).toBe(w);
  });

  it('says none only for a record of zero', () => {
    expect(heldAtDoorWords(known(rec({})), NOW)).toBe('none.');
  });

  it('counts the waiting and the oldest, and names the ones that stopped', () => {
    const oldest = new Date(NOW - 3 * 86_400_000).toISOString();
    expect(heldAtDoorWords(known(rec({ waiting: 2, oldestWaitingAt: oldest, byStatus: { failed: 2 } })), NOW)).toBe(
      '2 waiting for a home, the oldest for 3 days.',
    );
    expect(heldAtDoorWords(known(rec({ waiting: 3, oldestWaitingAt: oldest, byStatus: { gave_up: 1, failed: 2 } })), NOW)).toBe(
      '3 waiting for a home, the oldest for 3 days; 1 stopped after six tries and waits for \u201CRead again\u201D.',
    );
  });

  it('words the shared mailbox from its own record', () => {
    const lastReadAt = new Date(NOW - 4 * 60_000).toISOString();
    const ok = sharedMailboxDoor(known(null, { lastReadAt, lastStoredAt: null, errored: false }), NOW);
    expect(ok.status).toEqual({ state: 'reading', words: "Mudavym's mailbox is read every few minutes.", tone: 'ink' });
    expect(ok.lastRead).toBe('4 min ago');
    const bad = sharedMailboxDoor(known(null, { lastReadAt, lastStoredAt: null, errored: true }), NOW);
    expect(bad.status.state).toBe('failing');
    expect(bad.status.tone).toBe('alarm');
    expect(bad.status.words).toBe("Mudavym's mailbox: its last read failed. Letters wait at the door and are read again.");
    expect(sharedMailboxDoor(known(null, { lastReadAt: null, lastStoredAt: null, errored: false }), NOW).lastRead).toBe('—');
  });

  it('cannot tell when the mailbox record is unknown, failed, or null', () => {
    for (const r of [known(null, { unknown: true }), { kind: 'failed' } as IntakeRead]) {
      const d = sharedMailboxDoor(r, NOW);
      expect(d.status.state).toBe('cannot_tell');
      expect(d.status.words).toBe("Cannot tell: the mailbox's record could not be read.");
      expect(d.lastRead).toBe('—');
    }
    expect(sharedMailboxDoor(known(null, null), NOW).lastRead).toBe('— not recorded yet');
  });
});

describe("a person's letter that has not left (HARM 1)", () => {
  it('says each unsent state in words, never "sent" alone and never the stored status', () => {
    expect(unsentWords(null)).toBeNull();
    const said = {
      HOUSE_QUEUED: 'A letter from the house is queued · not sent yet',
      SENDING: 'A letter from the house is being sent · not confirmed yet',
      AUTO_SENDING: 'A letter from the house is being sent · not confirmed yet',
      SCHEDULED: 'A letter from the house is set to go later · not sent yet',
      AUTO_SEND_SCHEDULED: 'A letter from the house is set to go later · not sent yet',
      HOUSE_FAILED: 'A letter from the house did not leave · not sent',
      SEND_REFUSED: 'A letter from the house did not leave · not sent',
      RELAY_REFUSED: 'A letter from the house did not leave · not sent',
      HOUSE_CANCELLED: 'A letter from the house was pulled back · not sent',
      CANCELLED: 'A letter from the house has not been sent',
    } as const;
    for (const [status, words] of Object.entries(said)) {
      expect(unsentWords(status)).toBe(words);
      expect(unsentWords(status)).not.toMatch(/[A-Z]{2,}_/);
    }
  });

  it('says a letter that did not arrive left, under its "Did not arrive" chip, never "not sent" (B5 walk)', () => {
    expect(unsentChipText(DID_NOT_ARRIVE)).toBe('Did not arrive');
    expect(unsentWords(DID_NOT_ARRIVE)).toBe('A letter from the house left but did not arrive');
    expect(unsentWords(DID_NOT_ARRIVE)).not.toMatch(/not (been )?sent/);
  });

  it('never contradicts its chip: no line for a letter that went, no "not sent" for an unconfirmed one', () => {
    for (const status of ['SENT', 'AUTO_SENT', 'DELIVERED', 'COMPLETED', 'CLOSED']) {
      expect(unsentChipText(status)).toBeNull();
      expect(unsentWords(status)).toBeNull();
    }
    expect(unsentChipText('SEND_UNCONFIRMED')).toBe('Sent? Not confirmed');
    expect(unsentWords('SEND_UNCONFIRMED')).toBe('A letter from the house may have left · sending was not confirmed');
  });
});

// The founder's ask (2026-11-07): "Connected · last letter 4 min ago" or "Not connected".
describe('the mail status line', () => {
  const line = (r: MailboxReader | null, sm: MailSummary | null, o: Partial<{ readerFailed: boolean; summaryFailed: boolean }> = {}) =>
    mailStatusLine(r, sm, { readerFailed: false, summaryFailed: false, now: NOW, ...o });

  it('a summary that lacks its doors is unread, never "no letter yet" and never "not connected"', () => {
    const at = (address: string | null) => summary({ doors: undefined, address: { configured: true, address } });
    const reads: MailboxReader = { granted: true, enabled: true, lastReadAt: new Date(NOW - MIN).toISOString(), lastError: null, bookAddresses: 4 };
    expect(line(reads, at(null)).words).toBe('Reading your mailbox · when the last letter came could not be read');
    expect(line({ ...reads, granted: false }, at('house@mail.mudavym.test')).words).toMatch(/^Address made, when the last letter came could not be read/);
    expect(line({ ...reads, granted: false }, { ...at(null), address: undefined } as unknown as MailSummary).words).not.toBe('Not connected');
  });

  it('connected, with when the newest letter came through either way in', () => {
    const sm = summary({
      doors: {
        houseMailbox: { lastStoredAt: new Date(NOW - 40 * MIN).toISOString() },
        whatsapp: { lastStoredAt: new Date(NOW - 1 * MIN).toISOString() },
        mudavymMail: { lastStoredAt: new Date(NOW - 4 * MIN).toISOString() },
      },
      address: { configured: true, address: 'bodega@in.mudavym.com' },
    });
    expect(line(reader(), sm)).toEqual({ state: 'connected', words: 'Connected · last letter 4 min ago', tone: 'ink' });
  });

  // QA round 26, #977: an address row, or a mailbox read, is not mail arriving.
  describe('connected only on evidence', () => {
    const ADDR = { configured: true, address: 'bodega@in.mudavym.com' };
    const inMailbox = (min: number) => ({
      houseMailbox: { lastStoredAt: new Date(NOW - min * MIN).toISOString() },
      whatsapp: { lastStoredAt: null },
      mudavymMail: { lastStoredAt: null },
    });

    it('an address with nothing ever arrived is "Address made, no letter yet", never connected', () => {
      expect(line(reader({ granted: false }), summary({ address: ADDR }))).toEqual({
        state: 'unproven',
        words: 'Address made, no letter yet',
        tone: 'warn',
      });
    });

    it('a failed mailbox read with an address is not connected, and keeps the old letter\'s time', () => {
      const out = line(null, summary({ address: ADDR, doors: inMailbox(5) }), { readerFailed: true });
      expect(out.state).toBe('unproven');
      expect(out.words).toBe(
        'Address made, no letter yet · the last letter came to your mailbox 5 min ago · whether your mailbox is read could not be checked',
      );
      expect(line(reader({ granted: 'unknown' }), summary({ address: ADDR, doors: inMailbox(5) })).state).toBe('unproven');
    });

    it('reading switched off with an address is not connected', () => {
      const out = line(reader({ enabled: false }), summary({ address: ADDR, doors: inMailbox(5) }));
      expect(out.state).toBe('unproven');
      expect(out.words).toContain('reading your mailbox is switched off');
      expect(out.words).not.toMatch(/^Connected/);
    });

    it('a mailbox read with no letter says reading, not connected', () => {
      expect(line(reader(), summary())).toEqual({ state: 'reading', words: 'Reading your mailbox · no letter yet', tone: 'ink' });
      expect(line(reader(), summary({ address: ADDR }))).toMatchObject({ state: 'reading' });
    });

    it('the arrived test letter is the evidence for the address', () => {
      const test = { state: 'known' as const, arrivedAt: new Date(NOW - 2 * MIN).toISOString() };
      expect(mailStatusLine(reader({ granted: false }), summary({ address: ADDR }), { readerFailed: false, summaryFailed: false, now: NOW, test })).toEqual({
        state: 'connected',
        words: 'Connected · the test letter arrived 2 min ago',
        tone: 'ink',
      });
      // A failed mailbox read is still said beside it.
      expect(mailStatusLine(null, summary({ address: ADDR }), { readerFailed: true, summaryFailed: false, now: NOW, test })).toEqual({
        state: 'connected',
        words: 'Connected · the test letter arrived 2 min ago · whether your mailbox is read could not be checked',
        tone: 'warn',
      });
    });

    it('a letter stored at the address is evidence too; the newest wins', () => {
      const sm = summary({
        address: ADDR,
        doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: new Date(NOW - MIN).toISOString() } },
      });
      const test = { state: 'known' as const, arrivedAt: new Date(NOW - 30 * MIN).toISOString() };
      expect(mailStatusLine(reader({ granted: false }), sm, { readerFailed: false, summaryFailed: false, now: NOW, test }).words).toBe(
        'Connected · last letter 1 min ago',
      );
    });

    it('a test letter not yet read keeps the line checking; a failed one says "stored"', () => {
      const sm = summary({ address: ADDR });
      const base = { readerFailed: false, summaryFailed: false, now: NOW };
      expect(mailStatusLine(reader({ granted: false }), sm, { ...base, test: { state: 'checking' } }).state).toBe('checking');
      expect(mailStatusLine(reader({ granted: false }), sm, { ...base, test: { state: 'failed' } }).words).toBe(
        'Address made, no letter stored yet',
      );
    });
  });

  it('reading but behind says when the mailbox was last read, in warn', () => {
    const r = reader({ lastReadAt: new Date(NOW - 180 * MIN).toISOString() });
    expect(line(r, summary())).toEqual({
      state: 'reading',
      words: 'Reading your mailbox · no letter yet · your mailbox was last read 3 h ago',
      tone: 'warn',
    });
  });

  it('a failed summary is said, never "no letter yet"', () => {
    expect(line(reader(), null, { summaryFailed: true })).toMatchObject({
      state: 'reading',
      words: 'Reading your mailbox · when the last letter came could not be read',
    });
  });

  // QA round 16, finding 4: "Not connected" is never "cannot tell".
  it('not connected only when the mailbox and the address are both known absent', () => {
    expect(line(reader({ granted: false }), summary())).toEqual({ state: 'not_connected', words: 'Not connected', tone: 'warn' });
    expect(line(reader({ granted: false }), summary({ address: { configured: false, address: null } })).words).toBe('Not connected');
  });

  it('needs attention when the last read failed, in words', () => {
    expect(line(reader({ lastError: 'invalid_grant: Token has been expired or revoked.' }), summary())).toEqual({
      state: 'needs_attention',
      words: 'Needs attention · Google no longer lets Mudavym read your mailbox. Connect it again in Connections.',
      tone: 'alarm',
    });
  });

  it('switched off is its own line', () => {
    expect(line(reader({ enabled: false }), summary()).state).toBe('switched_off');
  });

  it('checking while a read is out; could not be read when one failed', () => {
    expect(line(null, null)).toMatchObject({ state: 'checking', words: 'Checking the mail connection…' });
    expect(line(null, summary(), { readerFailed: true })).toEqual({
      state: 'unknown',
      words: 'Whether mail is connected could not be read',
      tone: 'alarm',
    });
    expect(line(reader({ granted: false }), null, { summaryFailed: true })).toMatchObject({
      state: 'unknown',
      words: "Your mailbox is not connected · whether the house's Mudavym address works could not be read",
    });
  });

  it('no line carries jargon or a raw error', () => {
    const all = [
      line(reader({ lastError: 'invalid_grant: HTTP 401 from gmail.googleapis.com' }), summary()),
      line(reader({ granted: 'unknown' }), summary()),
      line(null, null, { readerFailed: true, summaryFailed: true }),
      line(reader({ granted: false }), summary()),
    ].map((x) => x.words);
    for (const w of all) expect(w).not.toMatch(/door|inbound|invalid_grant|HTTP|googleapis|\b40[13]\b|cannot tell yet/i);
  });
});

// QA round 16, M13: which address letters leave from is never invented.
describe('the sender line', () => {
  it('names only an address the server named', () => {
    expect(senderLine({ kind: 'house_mailbox', address: 'office@house.test' }, { failed: false })).toBe(
      'Letters leave from office@house.test.',
    );
  });
  it('a failed or unknown read says it could not be read', () => {
    expect(senderLine(null, { failed: true })).toBe('Which address letters leave from could not be read.');
    expect(senderLine({ kind: 'unknown', address: null }, { failed: false })).toBe(
      'Which address letters leave from could not be read.',
    );
    expect(senderLine({ kind: 'house_mailbox', address: null }, { failed: false })).toBe(
      'Which address letters leave from could not be read.',
    );
  });
  it('no sender is said plainly; a read still out says checking', () => {
    expect(senderLine({ kind: 'none', address: null }, { failed: false })).toBe('No address is set up yet for letters to leave from.');
    expect(senderLine(null, { failed: false })).toBe('Checking which address letters leave from…');
  });
});

describe('the setup page says failures in its own words (QA round 26, #980 defect 3)', () => {
  const said = (status: number, message: string) =>
    Object.assign(new Error(`Request failed with status code ${status}`), {
      isAxiosError: true,
      response: { status, data: { message } },
    });
  const offline = Object.assign(new Error('Network Error'), { isAxiosError: true, code: 'ERR_NETWORK' });

  it('never prints what the server put in its message', () => {
    for (const act of ['read', 'choose', 'address', 'test'] as const) {
      for (const [status, raw] of [
        [500, 'Internal server error'],
        [400, 'connectionId must be a UUID'],
        [503, 'invalid_grant: Token has been expired or revoked.'],
        [418, 'PGRST116 JSON object requested, multiple (or no) rows returned'],
      ] as const) {
        const words = setupFailWords(said(status, raw), act);
        expect(words).not.toContain(raw);
        expect(words).not.toMatch(/\b\d{3}\b|status code|invalid_grant|UUID|PGRST/);
        expect(words).toMatch(/[.]$/);
      }
    }
  });

  it('says each refusal the page can meet in words of its own', () => {
    expect(setupFailWords(said(400, 'x'), 'choose')).toBe(
      'That mailbox cannot send for this house any more. Nothing was changed.',
    );
    expect(setupFailWords(said(403, 'x'), 'choose')).toBe(
      'You cannot choose that mailbox. Only an owner or a manager can change this, and only to a mailbox they connected themselves. Nothing was changed.',
    );
    expect(setupFailWords(said(503, 'x'), 'choose')).toBe('The choice could not be saved; try again.');
    expect(setupFailWords(said(409, 'x'), 'address')).toBe(
      'Mudavym cannot receive mail for houses yet, so there is no address to make. Your own connected mailbox still works.',
    );
    expect(setupFailWords(said(409, 'x'), 'test')).toBe(
      'Mudavym cannot receive mail for houses yet, so there is no address to send a test letter to. Your own connected mailbox still works.',
    );
    expect(setupFailWords(said(403, 'x'), 'address')).toBe('Only an owner or a manager of this house can make its address.');
    expect(setupFailWords(said(403, 'x'), 'test')).toBe('Only an owner or a manager of this house can send a test letter.');
    expect(setupFailWords(said(500, 'x'), 'address')).toBe("The house's Mudavym address could not be made; try again.");
    expect(setupFailWords(said(500, 'x'), 'test')).toBe('The test letter could not be started; try again.');
    expect(setupFailWords(said(503, 'x'), 'read')).toBe(
      'The mail setup could not be read. That does not mean nothing is set up.',
    );
  });

  it('no answer at all says to check the connection', () => {
    expect(setupFailWords(offline, 'choose')).toBe('No answer. Check the connection, then try again.');
    expect(setupFailWords(offline, 'read')).toBe(
      'The mail setup could not be read: no answer. Check the connection. That does not mean nothing is set up.',
    );
  });
});

describe('what "Write a reply" answers (r28 gap 3)', () => {
  const head = (subject: string | null, providerId: string | null = 'p1') => ({
    subject,
    person: providerId ? { key: `vendor:${providerId}`, kind: 'vendor' as const, providerId, name: 'Bodega' } : null,
  });
  const m = (over: Partial<MailMessage>): MailMessage => ({
    id: 'x',
    direction: 'inbound',
    channel: 'email',
    text: '',
    aiGenerated: false,
    status: 'RECEIVED',
    sentAt: null,
    receivedAt: '2026-11-01T09:00:00Z',
    createdAt: '2026-11-01T09:00:00Z',
    rawDeletedAt: null,
    door: 'house_mailbox',
    ...over,
  } as MailMessage);

  it('the newest letter that arrived or left, and Re: on the subject', () => {
    const got = answerFor(head('Standing order'), [
      m({ id: 'in-1', receivedAt: '2026-11-01T09:00:00Z' }),
      m({ id: 'out-1', direction: 'outbound', sentAt: '2026-11-02T09:00:00Z', receivedAt: null }),
      m({ id: 'in-2', receivedAt: '2026-11-03T09:00:00Z' }),
    ]);
    expect(got).toEqual(expect.objectContaining({ providerId: 'p1', answers: 'in-2', subject: 'Re: Standing order' }));
    expect(got?.context?.at).toBeTruthy();
  });

  it('a sent letter of the house is answerable when it is the newest', () => {
    const got = answerFor(head('Standing order'), [
      m({ id: 'in-1', receivedAt: '2026-11-01T09:00:00Z' }),
      m({ id: 'out-1', direction: 'outbound', sentAt: '2026-11-02T09:00:00Z', receivedAt: null }),
    ]);
    expect(got?.answers).toBe('out-1');
  });

  it('a draft or a queued letter has not left: it is passed over', () => {
    const got = answerFor(head('Standing order'), [
      m({ id: 'in-1', receivedAt: '2026-11-01T09:00:00Z' }),
      m({ id: 'draft', direction: 'outbound', sentAt: null, receivedAt: null, createdAt: '2026-11-05T09:00:00Z' }),
    ]);
    expect(got?.answers).toBe('in-1');
  });

  it('a WhatsApp letter is not mail: passed over; a letter with no channel is mail', () => {
    const got = answerFor(head('Standing order'), [
      m({ id: 'old-mail', channel: null as unknown as string, receivedAt: '2026-11-01T09:00:00Z' }),
      m({ id: 'wa', channel: 'whatsapp', receivedAt: '2026-11-04T09:00:00Z' }),
    ]);
    expect(got?.answers).toBe('old-mail');
    expect(answerFor(head('S'), [m({ id: 'wa', channel: 'whatsapp' })])).toBeNull();
  });

  it('a subject that already says Re: is kept; none stays empty', () => {
    expect(answerFor(head('RE: Prices'), [m({ id: 'a' })])?.subject).toBe('RE: Prices');
    expect(answerFor(head('re:Prices'), [m({ id: 'a' })])?.subject).toBe('re:Prices');
    expect(answerFor(head('Prices for re-order'), [m({ id: 'a' })])?.subject).toBe('Re: Prices for re-order');
    expect(answerFor(head('  '), [m({ id: 'a' })])?.subject).toBe('');
    expect(answerFor(head(null), [m({ id: 'a' })])?.subject).toBe('');
  });

  it('no vendor, or nothing to answer: nothing', () => {
    expect(answerFor(head('S', null), [m({ id: 'a' })])).toBeNull();
    expect(answerFor(null, [m({ id: 'a' })])).toBeNull();
    expect(answerFor(head('S'), [])).toBeNull();
  });
});

/**
 * r36 mail audit, gap 5: day 1 does not read as healthy. With no letter ever
 * stored by any door, the header says nothing has arrived yet rather than
 * "No one is waiting on you.", and the tab carries no reassuring zero.
 */
describe('day 1, before any letter has arrived', () => {
  const at = '2026-11-01T09:00:00Z';
  const empty = { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } };

  it('says no letter has reached Mail yet, not that no one is waiting', () => {
    expect(headerSentence(summary(), { failed: false, now: NOW, on: 'you' })).toBe('No vendor letter has reached Mail yet.');
  });

  it('the tab reads plain "Mail", with no zero', () => {
    expect(mailTabLabel(summary())).toBe('Mail');
  });

  it.each([
    ['the house mailbox', { ...empty, houseMailbox: { lastStoredAt: at } }],
    ['WhatsApp', { ...empty, whatsapp: { lastStoredAt: at } }],
    ['Mudavym mail', { ...empty, mudavymMail: { lastStoredAt: at } }],
  ])('one letter by %s is enough to say "No one is waiting on you."', (_door, doors) => {
    expect(headerSentence(summary({ doors }), { failed: false, now: NOW, on: 'you' })).toBe('No one is waiting on you.');
    expect(mailTabLabel(summary({ doors }))).toBe('Mail · 0');
  });

  it('someone waiting is said as before, whatever the doors say', () => {
    const s = summary({ waitingPeople: 2 });
    expect(headerSentence(s, { failed: false, now: NOW, on: 'you' })).toBe('2 vendors are waiting on you.');
    expect(mailTabLabel(s)).toBe('Mail · 2');
  });

  it('a summary without doors does not crash the header', () => {
    const s = { ...summary(), doors: undefined } as unknown as MailSummary;
    expect(headerSentence(s, { failed: false, now: NOW, on: 'you' })).toBe('No one is waiting on you.');
    // Unread doors never read as an empty house.
    expect(nothingArrivedYet(s)).toBe(false);
    expect(mailTabLabel(s)).toBe('Mail · 0');
  });
});

describe('lettersLast30 (r104 mail-gap g5)', () => {
  it('never reads below today', () => {
    expect(lettersLast30({ inLast30: 9000, inToday: 8997 })).toBe(9000);
    expect(lettersLast30({ inLast30: 4, inToday: 4 })).toBe(4);
  });
  it('is unknown, never today\'s count, when the 30-day count is below today\'s', () => {
    expect(lettersLast30({ inLast30: 18, inToday: 8997 })).toBeNull();
  });
  it('is unknown, never 0, when the server sent no count; and the count alone when there is no today', () => {
    expect(lettersLast30({ inToday: 5 })).toBeNull();
    expect(lettersLast30(undefined)).toBeNull();
    expect(lettersLast30({ inLast30: 7, inToday: null })).toBe(7);
    expect(lettersLast30({ inLast30: 0, inToday: 0 })).toBe(0);
  });
});

import { threadTitle } from './mail-format';

describe('threadTitle (r110 mail-r110-7)', () => {
  it('keeps a real subject, as written', () => {
    expect(threadTitle('Order 118', 'Aegean Foods')).toBe('Order 118');
  });
  it('names whose letter it is when the subject is null or blank', () => {
    expect(threadTitle(null, 'Aegean Foods')).toBe('A letter from Aegean Foods, with no subject line');
    expect(threadTitle('   ', 'Aegean Foods')).toBe('A letter from Aegean Foods, with no subject line');
    expect(threadTitle('', null)).toBe('A letter with no subject line');
  });
});
