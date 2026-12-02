/**
 * The held "Used in" chip and the real one must take the same box (r108-7a).
 * jsdom has no layout, so this pins the rule that gives them one: both are
 * block-level with a 44 px minimum height (so wrapped text at 200% size grows
 * instead of overlapping), never inline-flex on the text baseline.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const css = readFileSync(resolve(process.cwd(), 'src/pages/inventory/next/item-drawer.css'), 'utf8');

const rule = (css.replace(/\/\*[\s\S]*?\*\//g, '').match(/\.ivd-usedchip\s*\{([^}]*)\}/) ?? [])[1] ?? '';

describe('the Used in chip box', () => {
  it('is block-level, so an empty held chip and a text one stand on the same line box', () => {
    expect(rule).toMatch(/display:\s*flex;/);
    expect(rule).not.toMatch(/inline-flex/);
  });
  it('has a 44 px minimum, not a fixed height a wrapped line can overflow (WCAG 1.4.4)', () => {
    expect(rule).toMatch(/min-height:\s*44px;/);
    expect(rule).not.toMatch(/(^|[;\s])height:/);
  });
  it('the held line is no empty chip: the slot holds the 44 px minimum and the words sit in it', () => {
    // The empty held chip is gone: reading, unread and none are words in .ivd-usedslot,
    // which holds the same 44 px minimum the chip takes, so nothing moves when the chip lands.
    const tsx = readFileSync(resolve(process.cwd(), 'src/pages/inventory/next/ItemDrawer.tsx'), 'utf8');
    expect(tsx).not.toMatch(/ivd-usedchip--held/);
    expect(tsx).toMatch(/className="ivd-usedslot"[\s\S]*?className="ivd-usedchip iv-focus"[\s\S]*?className="ivd-usedsaid"/);
    const slot = (css.replace(/\/\*[\s\S]*?\*\//g, '').match(/\.ivd-usedslot\s*\{([^}]*)\}/) ?? [])[1] ?? '';
    expect(slot).toMatch(/min-height:\s*44px;/);
    expect(slot).not.toMatch(/(^|[;\s])height:/);
  });
});
