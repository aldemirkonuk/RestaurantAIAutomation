/**
 * r111 drinks-r111-5 (walk r110 S7): three PRs append to the end of cellar-next.css and git unions them without a conflict
 * marker, which twice lost an @media closing brace (the walk had to add "walk: repair css close"). A lost brace swallows every
 * rule after it, silently. This pins that the sheet is balanced and that no rule opens inside a block left open.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const raw = readFileSync(join(__dirname, 'cellar-next.css'), 'utf8');
const css = raw.replace(/\/\*[\s\S]*?\*\//g, '');

describe('cellar-next.css', () => {
  it('opens and closes every block: braces balance', () => {
    expect(css.split('{').length - 1).toBe(css.split('}').length - 1);
  });

  it('never closes a block it did not open, and ends at depth 0', () => {
    let depth = 0;
    for (const ch of css) {
      if (ch === '{') depth += 1;
      if (ch === '}') depth -= 1;
      expect(depth).toBeGreaterThanOrEqual(0);
    }
    expect(depth).toBe(0);
  });

  it('a top-level at-rule never starts inside a block left open by a lost brace', () => {
    let depth = 0;
    for (const [i, line] of css.split('\n').entries()) {
      if (depth > 0 && /^@(media|supports|keyframes|font-face)\b/.test(line)) {
        throw new Error(`line ${i + 1} starts "${line.slice(0, 40)}" inside an open block`);
      }
      for (const ch of line) depth += ch === '{' ? 1 : ch === '}' ? -1 : 0;
    }
    expect(depth).toBe(0);
  });
});
