// The way between registers is one row from first paint at every width: it scrolls
// sideways instead of wrapping, so the registers landing never moves the page.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('the register tabs hold their row from first paint', () => {
  const css = readFileSync(resolve(__dirname, 'cellar-page.css'), 'utf8');
  const tsx = readFileSync(resolve(__dirname, 'RegisterTabs.tsx'), 'utf8');

  it('one row of 44px tabs that scrolls and never wraps', () => {
    const row = css.match(/\n\.cl-tabs \{[^}]*\}/)?.[0] ?? '';
    expect(row).toMatch(/overflow-x: auto/);
    expect(row).not.toMatch(/wrap/);
    const tab = css.match(/\n\.cl-tab \{[^}]*\}/)?.[0] ?? '';
    expect(tab).toMatch(/flex: 0 0 auto/);
    expect(tab).toMatch(/min-height: 44px/);
  });

  it('is hidden in place while the registers are read, so it keeps its height', () => {
    expect(tsx).toMatch(/visibility: waiting \? 'hidden' : undefined/);
  });

  it('stands above the page head, which has no logo of its own', () => {
    const page = readFileSync(resolve(__dirname, 'CellarNext.tsx'), 'utf8');
    expect(page).toMatch(/<RegisterTabs [\s\S]*<Registers /);
    expect(page).not.toMatch(/<Wordmark|<footer/);
  });
});
