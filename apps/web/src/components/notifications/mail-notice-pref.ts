/**
 * "Tell me on this computer when a letter arrives" (r114 mail-gap g6): the small
 * rules, apart from the screen. The choice is kept per person and house in
 * localStorage, so it is one browser's say-so and never reaches the gateway.
 * Nothing here asks the browser for anything: the permission is asked only by the
 * press in Mail's header (MailNoticeAct).
 */

export const MAIL_NOTICE_EVENT = 'mudavym:mail-notice-pref';

export function mailNoticeKey(userId: string, house: string): string {
  return `mudavym.mailNotice.${userId}.${house}`;
}

export function noticesSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function readMailNoticePref(userId: string, house: string): boolean {
  if (!userId || !house) return false;
  try {
    return window.localStorage.getItem(mailNoticeKey(userId, house)) === 'on';
  } catch {
    return false;
  }
}

export function writeMailNoticePref(userId: string, house: string, on: boolean): void {
  try {
    if (on) window.localStorage.setItem(mailNoticeKey(userId, house), 'on');
    else window.localStorage.removeItem(mailNoticeKey(userId, house));
  } catch {
    // Storage blocked: the choice lasts only until the page closes, and the act says nothing more.
  }
  window.dispatchEvent(new Event(MAIL_NOTICE_EVENT));
}

/** True while the person is already looking at Mail in a visible tab: no notice then. */
export function isLookingAtMail(pathname: string, search: string, visible: boolean): boolean {
  if (!visible || !pathname.startsWith('/communications')) return false;
  const p = new URLSearchParams(search);
  return p.get('tab') !== 'letters' && !p.has('draft') && !p.has('reply');
}

export interface WaitingHead {
  key: string;
  kind: string;
  name: string | null;
}

/**
 * The words of one notice: who, never what. No subject and no line of the letter,
 * because a lock screen faces the floor. Staff are told vendor names only.
 */
export function noticeWords(person: WaitingHead | null, role: string | null): string {
  const named = person?.name?.trim();
  if (!person || !named) return 'A letter is waiting';
  if (role === 'staff' && person.kind !== 'vendor') return 'A letter is waiting';
  return `A letter from ${named}`;
}

export function mailLinkFor(key: string): string {
  return `/communications?tab=mail&with=${encodeURIComponent(key)}`;
}

/** The neutral words when only the waiting count moved (a house with no zone): no claim of a letter. */
export function waitingWords(): string {
  return 'Someone is waiting on the house';
}

/** The house's calendar day in its own zone; '' when the zone is unknown to this browser. */
export function houseDay(zone: string | null, at: Date = new Date()): string {
  if (!zone) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  } catch {
    return '';
  }
}
