/**
 * Mail's text-link acts keep a 24 px target (WCAG 2.5.8), 44 px on a touch screen
 * (r113 mail-gap g7). jsdom has no layout, so the spec pins the CSS rules and the
 * class on every act that draws as a text link.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MAIL_MOTION_CSS } from './mail-motion';
import { RetryRead } from './MailRetry';
import { CopyThreadLink } from './CopyThreadLink';


describe('Mail text-link targets', () => {
  it('gives .mail-act 24 px, 44 px on coarse pointers, and spares the in-sentence ones', () => {
    const css = MAIL_MOTION_CSS.replace(/\s+/g, ' ');
    expect(css).toContain('.mail-act { display: inline-flex; align-items: center; min-height: 24px }');
    expect(css).toContain(
      '@media (pointer: coarse) { .mail-act:not(.mail-act-inline) { min-height: 44px } }',
    );
    // This sheet is injected after Tailwind's, so a max-md:min-h utility on the same
    // element loses at equal specificity: a narrow window with a fine pointer needs
    // its own 44 px rule here.
    expect(css).toContain(
      '@media (max-width: 767px) { .mail-act:not(.mail-act-inline) { min-height: 44px } }',
    );
    expect(css).toContain(
      '.mail-act.mail-act-inline { display: inline; min-height: 0; padding-block: 10px; margin-block: -10px }',
    );
  });

  it('every button that wears LINK_BUTTON carries mail-act', () => {
    const src = readFileSync(join(__dirname, 'MailTab.tsx'), 'utf8');
    const uses = [...src.matchAll(/LINK_BUTTON/g)].map((m) => m.index as number);
    // The first is the definition; the rest are uses.
    expect(uses.length).toBeGreaterThanOrEqual(8);
    for (const at of uses.slice(1)) {
      const tag = src.slice(src.lastIndexOf('<button', at), at);
      expect(tag).toContain('mail-act');
    }
  });

  it('the in-sentence Read again grows its hit area without moving text', () => {
    render(<RetryRead testId="r" busy={false} onRetry={() => {}} />);
    expect(screen.getByTestId('r').className).toContain('mail-act mail-act-inline');
  });

  it('Copy link is a standalone act', () => {
    render(<CopyThreadLink threadKey="t1" />);
    expect(screen.getByTestId('thread-copy-link').className).toContain('mail-act');
  });
});
