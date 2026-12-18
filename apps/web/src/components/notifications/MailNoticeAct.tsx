/**
 * "Tell me on this computer" in Mail's header (r114 mail-gap g6). The browser is
 * asked for permission only on this press, never on load. Draws nothing in a
 * browser with no Notification API. A refusal is said, not hidden.
 */
import { useEffect, useState, type CSSProperties } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { MAIL_NOTICE_EVENT, noticesSupported, readMailNoticePref, writeMailNoticePref } from './mail-notice-pref';

const LINK: CSSProperties = {
  background: 'none',
  border: 0,
  padding: 0,
  cursor: 'pointer',
  font: 'inherit',
  fontSize: 12.5,
  fontWeight: 500,
  color: 'var(--ink-2, #4F473C)',
};

export function MailNoticeAct() {
  const { user, activeRestaurantId } = useAuth();
  const house = activeRestaurantId ?? user?.restaurantId ?? '';
  const userId = user?.userId ?? '';
  const supported = noticesSupported();
  const [on, setOn] = useState(() => (supported ? readMailNoticePref(userId, house) : false));
  const [blocked, setBlocked] = useState(() => supported && window.Notification.permission === 'denied');

  useEffect(() => {
    if (!supported) return;
    const again = () => setOn(readMailNoticePref(userId, house));
    again();
    window.addEventListener(MAIL_NOTICE_EVENT, again);
    return () => window.removeEventListener(MAIL_NOTICE_EVENT, again);
  }, [supported, userId, house]);

  if (!supported || !userId || !house) return null;

  const press = async () => {
    if (on) {
      writeMailNoticePref(userId, house, false);
      return;
    }
    let permission = window.Notification.permission;
    if (permission === 'default') {
      try {
        permission = await window.Notification.requestPermission();
      } catch {
        permission = 'denied';
      }
    }
    if (permission === 'granted') {
      setBlocked(false);
      writeMailNoticePref(userId, house, true);
    } else {
      setBlocked(true);
    }
  };

  return (
    <>
      <button
        type="button"
        data-testid="mail-notice-act"
        aria-pressed={on}
        onClick={() => void press()}
        className="mail-act max-md:min-h-[44px] [@media(pointer:coarse)]:min-h-[44px]"
        style={LINK}
      >
        {on ? 'Stop telling me on this computer' : 'Tell me on this computer'}
      </button>
      {blocked && !on && (
        <span data-testid="mail-notice-blocked" role="status" style={{ fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}>
          This browser is blocking notices. Allow them for this site in its settings.
        </span>
      )}
    </>
  );
}
