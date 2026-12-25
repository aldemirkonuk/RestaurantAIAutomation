import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

const css = readFileSync(resolve(__dirname, 'receipts.css'), 'utf8');

it('times nothing by hand', () => {
  for (const line of css.match(/(?:transition|animation):[^;]+;/g) ?? []) {
    expect(line).not.toMatch(/\d+m?s\b|cubic-bezier/);
  }
});

it('sends only a row that has words to say to a line of its own, not one with an empty live region', () => {
  expect(css).toContain('.rc-again:has(> [role]:not(.sr-only))');
});

it('stacks an answering button’s words, so a hidden one takes no room beside it', () => {
  expect(css).toMatch(/:is\(\.bk-btn, \.bk-link\)\.mdv-act \{ display: inline-grid/);
});
