/**
 * r111 drinks-r111-8 (walk r110 L5): the shared Sheet's Close was 53x26 at 375 on every sheet (Learn, Plan prep, Swap, Link).
 * jsdom has no layout, so the target is pinned in the stylesheet: 44 px on every screen.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, 'sheet.css'), 'utf8').replace(/\s+/g, ' ');

describe('Sheet Close is a thumb target', () => {
  const rule = /\.mdv-ovl__close \{([^}]*)\}/.exec(css)![1];

  it('is at least 44 x 44 on every screen, for every sheet that shows it', () => {
    expect(rule).toContain('min-height: 44px');
    expect(rule).toContain('min-width: 44px');
  });

  it('keeps the word at 12 px, so only the target grows', () => {
    expect(rule).toContain('font-size: 12px');
    expect(rule).toContain('padding: 5px 10px');
  });
});
