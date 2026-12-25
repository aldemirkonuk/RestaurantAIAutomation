/**
 * r115 mail-r115-5 (a): Print and "Tell me on this computer" are text-link acts
 * that measured 20 px high at 375 (r114 walk F3). Each wears `mail-act` and
 * `max-md:min-h-[44px]` as Copy link does. The class alone is not enough: the
 * .mail-act floor of 24 px must not beat the 44 px one below 768 px, so the rule
 * that lifts it is pinned too (the :not() raises its specificity above .mail-act).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MAIL_MOTION_CSS } from './mail-motion';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth.value }));

import { MailNoticeAct } from '../../../components/notifications/MailNoticeAct';

describe('Mail narrow-screen acts', () => {
  beforeEach(() => {
    auth.value = { user: { userId: 'u1', role: 'manager', restaurantId: 'r1' }, activeRestaurantId: 'r1' };
    (window as unknown as { Notification: unknown }).Notification = Object.assign(function () {}, { permission: 'default' });
  });
  afterEach(() => {
    cleanup();
    delete (window as unknown as { Notification?: unknown }).Notification;
  });

  it('"Tell me on this computer" is a 44 px act below 768 px', () => {
    render(<MailNoticeAct />);
    const cls = screen.getByTestId('mail-notice-act').className.split(/\s+/);
    expect(cls).toContain('mail-act');
    expect(cls).toContain('max-md:min-h-[44px]');
  });

  it('Print is a 44 px act below 768 px', () => {
    const src = readFileSync(join(__dirname, 'MailThreadPrint.tsx'), 'utf8');
    const at = src.indexOf('onAct={start}');
    expect(at).toBeGreaterThan(0);
    const tag = src.slice(src.lastIndexOf('<PressAct', at), src.indexOf('>', at));
    expect(tag).toContain('className="mail-act max-md:min-h-[44px]');
  });

  it('the 24 px floor is lifted below 768 px by a rule that outranks it', () => {
    const css = MAIL_MOTION_CSS.replace(/\s+/g, ' ');
    expect(css).toContain('.mail-act { display: inline-flex; align-items: center; min-height: 24px }');
    expect(css).toContain('@media (max-width: 767px) { .mail-act:not(.mail-act-inline) { min-height: 44px } }');
    // After the floor, so equal-specificity order cannot undo it either.
    expect(css.indexOf('(max-width: 767px)')).toBeGreaterThan(css.indexOf('min-height: 24px'));
  });
});
