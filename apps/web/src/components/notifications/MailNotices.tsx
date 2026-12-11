/**
 * A notice on this computer when a letter arrives (r114 mail-gap g6; Gmail's
 * desktop notifications). Mounted once in the app layout so it works from any
 * page. It does nothing until the person pressed "Tell me on this computer" in
 * Mail's header AND the browser granted it. Then it reads the same summary Mail
 * reads (same cache entry as useMailWaiting), also while the tab is in the
 * background, and when the number of people waiting rises it names who (the
 * newest waiting people, three at most). The summary is also read once for the
 * baseline, so the first read never notifies. A failed head read still tells
 * the person a letter is waiting, without a name. Silent while Mail is on screen.
 */
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { apiClient } from '../../services/api/client';
import {
  MAIL_NOTICE_EVENT,
  isLookingAtMail,
  mailLinkFor,
  noticeWords,
  noticesSupported,
  readMailNoticePref,
  type WaitingHead,
} from './mail-notice-pref';

const POLL_MS = 30_000;
const HEAD_LIMIT = 3;

export function MailNotices() {
  const { user, activeRestaurantId } = useAuth();
  const role = user?.role ?? null;
  const house = activeRestaurantId ?? user?.restaurantId ?? '';
  const userId = user?.userId ?? '';
  const location = useLocation();
  const navigate = useNavigate();
  const [wanted, setWanted] = useState(() => (noticesSupported() ? readMailNoticePref(userId, house) : false));
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!noticesSupported()) return;
    const again = () => {
      setWanted(readMailNoticePref(userId, house));
      setVersion((v) => v + 1);
    };
    again();
    window.addEventListener(MAIL_NOTICE_EVENT, again);
    window.addEventListener('storage', again);
    return () => {
      window.removeEventListener(MAIL_NOTICE_EVENT, again);
      window.removeEventListener('storage', again);
    };
  }, [userId, house]);

  // `version` re-reads the permission when the act changed the choice.
  const granted = noticesSupported() && window.Notification.permission === 'granted' && version >= 0;
  const on = Boolean(house && userId && wanted && granted);

  const q = useQuery<{ waitingPeople?: number | null }>({
    queryKey: ['mail-summary', house],
    queryFn: async () => (await apiClient.get<{ waitingPeople?: number | null }>('/mail/summary')).data,
    enabled: on,
    staleTime: 15_000,
    refetchInterval: on ? POLL_MS : false,
    refetchIntervalInBackground: true,
  });
  const waiting = q.data?.waitingPeople;

  const prev = useRef<number | null>(null);
  const where = useRef({ pathname: location.pathname, search: location.search });
  where.current = { pathname: location.pathname, search: location.search };
  const goTo = useRef(navigate);
  goTo.current = navigate;

  useEffect(() => {
    if (!on) prev.current = null;
  }, [on, house]);

  useEffect(() => {
    if (!on || typeof waiting !== 'number') return;
    const before = prev.current;
    prev.current = waiting;
    if (before === null || waiting <= before) return;
    const rise = waiting - before;
    const visible = document.visibilityState === 'visible';
    if (isLookingAtMail(where.current.pathname, where.current.search, visible)) return;

    const show = (person: WaitingHead | null) => {
      const n = new window.Notification('Mail', {
        body: noticeWords(person, role),
        tag: person ? `mail-${person.key}` : 'mail-waiting',
      });
      n.onclick = () => {
        window.focus();
        goTo.current(person ? mailLinkFor(person.key) : '/communications?tab=mail');
        n.close();
      };
    };

    let live = true;
    void (async () => {
      try {
        const page = (await apiClient.get<{ people?: WaitingHead[] }>('/mail/people', { params: { waiting: '1', limit: String(HEAD_LIMIT) } })).data;
        const head = (page.people ?? []).slice(0, Math.min(rise, HEAD_LIMIT));
        if (!live) return;
        if (head.length === 0) show(null);
        else head.forEach(show);
      } catch {
        // The names could not be read: still say a letter is waiting, without one.
        if (live) show(null);
      }
    })();
    return () => {
      live = false;
    };
  }, [on, waiting, role]);

  return null;
}
